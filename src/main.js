import { createApp } from './server.js';

const port = Number(process.env.PORT || 3000);

createApp({ cattr: process.env.CATTR_URL })
  .on('error', (error) => {
    const reason =
      error.code === 'EADDRINUSE' ? `Port ${port} is in use. Choose another one in PORT.` : error.message;
    console.error(reason);
    process.exitCode = 1;
  })
  .listen(port, () => console.log(`Cattr Timer is at http://localhost:${port}`));

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit());
