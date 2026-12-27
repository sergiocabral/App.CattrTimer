import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';

/**
 * Delivers the files of the app and nothing else: the browser of each person talks directly to their Cattr server.
 */

const PUBLIC = new URL('../public/', import.meta.url);
const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};
const HEADERS = {
  // The browser asks every time, and gets the file again only if it changed. Without `private`, Cloudflare tells it to
  // keep the scripts for some hours, and after an update the page would have new files together with old ones.
  'cache-control': 'private, no-cache',
  'content-security-policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    'connect-src *', // The person chooses the Cattr server.
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));

/** `cattr` is the address that the sign-in form suggests. */
export function createApp({ cattr } = {}) {
  const files = new Map();
  const add = (path, body) => {
    const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`;
    files.set(path, { body, headers: { ...HEADERS, 'content-type': TYPES[extname(path)], etag } });
  };
  for (const name of readdirSync(PUBLIC, { recursive: true })) {
    const path = name.replaceAll('\\', '/');
    if (extname(path) in TYPES) add(`/${path}`, readFileSync(new URL(path, PUBLIC)));
  }
  // Cloudflare may also add a script of its own to the page, which the policy above refuses with an error.
  const page = files.get('/index.html');
  page.headers['cache-control'] += ', no-transform';
  files.set('/', page);
  add('/config.json', Buffer.from(JSON.stringify({ version, server: cattr })));

  return createServer((request, response) => {
    const file = files.get(request.url.split('?')[0]);
    if (!['GET', 'HEAD'].includes(request.method))
      return response.writeHead(405, { allow: 'GET, HEAD' }).end();
    if (!file) return response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found\n');
    // A proxy that compresses the files sends the tag back in another form.
    if (request.headers['if-none-match']?.includes(file.headers.etag))
      return response.writeHead(304, file.headers).end();
    response.writeHead(200, { ...file.headers, 'content-length': file.body.length });
    response.end(request.method === 'HEAD' ? undefined : file.body);
  });
}
