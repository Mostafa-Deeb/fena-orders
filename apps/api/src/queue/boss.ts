/**
 * pg-boss = job queue stored in Postgres (uses SELECT ... FOR UPDATE SKIP LOCKED).
 * Why: durable across restarts, safe with many worker instances, supports delayed jobs,
 * retries with backoff and cron, and needs no extra infrastructure beyond the DB we already run.
 * Production alternative if load grows: SQS / RabbitMQ / BullMQ+Redis behind the same interface.
 */
import PgBoss from 'pg-boss';
import { config } from '../config.js';
import { Jobs } from './jobs.js';

/**
 * Queue policies. On pg-boss's default 'standard' policy, singletonKey prevents nothing. 'stately' enforces it:
 * per key, at most one job waiting, one waiting to retry and one running. So the same email or refund is
 * never queued twice, and never runs twice at the same moment.
 */
const QUEUE_POLICIES: Record<string, 'standard' | 'stately'> = {
  [Jobs.SendOrderConfirmation]: 'stately',
  [Jobs.ProcessRefund]: 'stately',
};

let boss: PgBoss | null = null;

export async function getBoss(): Promise<PgBoss> {
  if (boss) return boss;
  const b = new PgBoss({ connectionString: config.databaseUrl, schema: 'pgboss' });
  b.on('error', (err) => console.error('[pg-boss]', err));
  await b.start();
  for (const name of Object.values(Jobs)) {
    const policy = QUEUE_POLICIES[name] ?? 'standard';
    await b.createQueue(name, { name, policy });
    await b.updateQueue(name, { name, policy }); // createQueue leaves an existing queue's policy unchanged
  }
  boss = b;
  return b;
}

export async function stopBoss(): Promise<void> {
  await boss?.stop({ graceful: true });
  boss = null;
}
