/**
 * pg-boss = job queue stored in Postgres (uses SELECT ... FOR UPDATE SKIP LOCKED).
 * Why: durable across restarts, safe with many worker instances, supports delayed jobs,
 * retries with backoff and cron, and needs no extra infrastructure beyond the DB we already run.
 * Production alternative if load grows: SQS / RabbitMQ / BullMQ+Redis behind the same interface.
 */
import PgBoss from 'pg-boss';
import { config } from '../config.js';
import { Jobs } from './jobs.js';

let boss: PgBoss | null = null;

export async function getBoss(): Promise<PgBoss> {
  if (boss) return boss;
  const b = new PgBoss({ connectionString: config.databaseUrl, schema: 'pgboss' });
  b.on('error', (err) => console.error('[pg-boss]', err));
  await b.start();
  for (const name of Object.values(Jobs)) await b.createQueue(name);
  boss = b;
  return b;
}

export async function stopBoss(): Promise<void> {
  await boss?.stop({ graceful: true });
  boss = null;
}
