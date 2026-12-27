import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/server.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
const main = fileURLToPath(new URL('../src/main.js', import.meta.url));

async function serve(t, options) {
  const server = createApp(options).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const { port } = server.address();
  return { port, url: `http://127.0.0.1:${port}` };
}

/** Without the cleaning that fetch does to the path. */
function ask(port, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const asked = request({ port, host: '127.0.0.1', path, method }, (response) => {
      response.resume().on('end', () => resolve(response.statusCode));
    });
    asked.on('error', reject).end();
  });
}

test('every file that the page needs is there', async (t) => {
  const { url } = await serve(t);
  const page = await (await fetch(url)).text();
  const manifest = await (await fetch(`${url}/manifest.webmanifest`)).json();
  const linked = [...page.matchAll(/(?:src|href)="([^"#]+)"/g)].map(([, path]) => path);
  const icons = manifest.icons.map(({ src }) => src);
  const paths = new Set([...linked.filter((path) => !path.startsWith('https://')), ...icons]);
  for (const path of paths) {
    const response = await fetch(`${url}/${path}`);
    assert.equal(response.status, 200, path);
    if (!path.endsWith('.js')) continue;
    // The set grows while the loop runs, until every module that another one asks for was asked too.
    const code = await response.text();
    for (const [, name] of code.matchAll(/(?:from|Worker\()\s*'(?:\.\/)?([\w.-]+)'/g)) paths.add(name);
  }
  assert.ok(paths.size > 24, [...paths].join());
});

test('the browser runs only what comes from the app and always checks for a new version, also behind Cloudflare', async (t) => {
  const { url } = await serve(t);
  const response = await fetch(url);
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'private, no-cache, no-transform');
  const script = await fetch(`${url}/app.js`);
  assert.equal(script.headers.get('cache-control'), 'private, no-cache');
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'; script-src 'self';/);
  const etag = response.headers.get('etag');
  for (const [known, status] of [
    [etag, 304],
    [`W/${etag}`, 304],
    [`"another", ${etag}`, 304],
    ['"another"', 200],
  ]) {
    assert.equal((await fetch(url, { headers: { 'if-none-match': known } })).status, status, known);
  }
});

test('the configuration has the version and the suggested server', async (t) => {
  const plain = await serve(t);
  assert.deepEqual(await (await fetch(`${plain.url}/config.json`)).json(), { version });
  const suggested = await serve(t, { cattr: 'https://cattr.example.org' });
  assert.deepEqual(await (await fetch(`${suggested.url}/config.json`)).json(), {
    version,
    server: 'https://cattr.example.org',
  });
});

test('nothing outside the public folder is delivered', async (t) => {
  const { port } = await serve(t);
  for (const path of ['/package.json', '/../package.json', '/%2e%2e/package.json', '/icons', '/nothing']) {
    assert.equal(await ask(port, path), 404, path);
  }
  assert.equal(await ask(port, '/', 'POST'), 405);
  assert.equal(await ask(port, '/?from=pwa', 'HEAD'), 200);
});

test('it starts at the chosen port, suggests the server and says when the port is taken', async (t) => {
  const first = createApp().listen(0);
  t.after(() => first.close());
  await once(first, 'listening');
  const { port } = first.address();
  const start = (env) => {
    const app = spawn(process.execPath, [main], { env: { ...process.env, ...env } });
    app.output = '';
    for (const stream of [app.stdout, app.stderr]) stream.on('data', (data) => (app.output += data));
    t.after(() => app.kill());
    return app;
  };
  const taken = start({ PORT: String(port) });
  const [code] = await once(taken, 'close');
  assert.deepEqual([code, taken.output.trim()], [1, `Port ${port} is in use. Choose another one in PORT.`]);
  const wrong = start({ PORT: 'http' });
  assert.deepEqual(
    [(await once(wrong, 'close'))[0], wrong.output.trim()],
    [1, 'PORT takes a number, such as 8080.'],
  );

  const app = start({ PORT: '0', CATTR_URL: 'https://cattr.example.org' });
  await once(app.stdout, 'data');
  assert.match(app.output, /^Cattr Timer is at http:\/\/localhost:[1-9]\d+/);
});
