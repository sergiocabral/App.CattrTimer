import { createApp } from './server.js';

const port = Number(process.env.PORT || 3000);

function fail(reason) {
  console.error(reason);
  process.exitCode = 1;
}

if (Number.isInteger(port) && port >= 0 && port < 65_536) {
  const app = createApp({ cattr: process.env.CATTR_URL });
  app.on('error', ({ code, message }) =>
    fail(code === 'EADDRINUSE' ? `Port ${port} is in use. Choose another one in PORT.` : message),
  );
  app.listen(port, () => console.log(`Cattr Timer is at http://localhost:${app.address().port}`));
} else fail('PORT takes a number, such as 8080.');

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit());
