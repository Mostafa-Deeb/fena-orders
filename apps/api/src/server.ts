/** API process: stateless, can run N instances behind a load balancer. */
import { config } from './config.js';
import { createApp } from './app.js';
import { pool } from './db/pool.js';
import { stopBoss } from './queue/boss.js';

const server = createApp().listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
});

async function shutdown() {
  // Stop taking requests and let in-flight ones (e.g. a webhook transaction) finish before closing the pool.
  await new Promise((resolve) => server.close(resolve));
  await stopBoss();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
