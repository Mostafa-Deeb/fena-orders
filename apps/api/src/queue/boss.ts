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

// The promise, not the instance: two callers right after boot (e.g. two orders) share one start
// instead of each starting their own PgBoss and leaking one.
let bossPromise: Promise<PgBoss> | null = null;

export function getBoss(): Promise<PgBoss> {
  if (!bossPromise) {
    const starting: Promise<PgBoss> = startBoss().catch((err) => {
      if (bossPromise === starting) bossPromise = null; // let the next call try again
      throw err;
    });
    bossPromise = starting;
  }
  return bossPromise;
}

async function startBoss(): Promise<PgBoss> {
  const b = new PgBoss({ connectionString: config.databaseUrl, schema: 'pgboss' });
  b.on('error', (err) => console.error('[pg-boss]', err));
  await b.start();
  for (const name of Object.values(Jobs)) {
    const policy = QUEUE_POLICIES[name] ?? 'standard';
    await b.createQueue(name, { name, policy });
    await b.updateQueue(name, { name, policy }); // createQueue leaves an existing queue's policy unchanged
  }
  return b;
}

export async function stopBoss(): Promise<void> {
  const pending = bossPromise;
  bossPromise = null;
  const b = await pending?.catch(() => null);
  await b?.stop({ graceful: true });
}

/**
 * How long one run of an email or refund job may take before pg-boss counts it as failed and retries it.
 * Both finish in well under a second. Without this, a worker killed mid-job leaves the job 'active' for
 * pg-boss's default 15 minutes, and the stately queue won't start the retry until then.
 */
export const JOB_TIMEOUT_SECONDS = 60;
