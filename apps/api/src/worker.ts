/**
 * Worker process: runs background jobs, independent of API requests or the customer's browser.
 * Scale it separately from the API. Many instances are safe: pg-boss hands each job to one worker.
 */
import { pool } from './db/pool.js';
import { getBoss, stopBoss } from './queue/boss.js';
import {
  Jobs,
  type ExpireOrderPayload,
  type ProcessRefundPayload,
  type SendOrderConfirmationPayload,
} from './queue/jobs.js';
import { processRefund, timeOutUnapprovedPayments } from './modules/payments/payments.service.js';
import { expireOrder, expireOverdueOrders } from './modules/orders/orders.service.js';
import { deliverConfirmation, enqueueConfirmation } from './modules/notifications/notifications.service.js';

const boss = await getBoss();

await boss.work<ExpireOrderPayload>(Jobs.ExpireOrder, async ([job]) => {
  if (!job) return;
  const expired = await expireOrder(job.data.orderId);
  if (expired) console.log(`[worker] order ${job.data.orderId} expired`);
});

await boss.work<SendOrderConfirmationPayload>(Jobs.SendOrderConfirmation, async ([job]) => {
  if (!job) return;
  await deliverConfirmation(job.data.notificationId); // throws => retried with backoff
});

await boss.work<ProcessRefundPayload>(Jobs.ProcessRefund, async ([job]) => {
  if (!job) return;
  await processRefund(job.data.refundId); // throws => retried with backoff
});

// Safety net, every minute: covers lost delayed jobs and outbox rows that were never enqueued
// (e.g. the API crashed right after committing the payment).
await boss.schedule(Jobs.Sweep, '* * * * *');
await boss.work(Jobs.Sweep, async () => {
  const timedOut = await timeOutUnapprovedPayments();
  if (timedOut) console.log(`[sweep] ${timedOut} payments not approved in time`);
  const n = await expireOverdueOrders();
  if (n) console.log(`[sweep] expired ${n} overdue orders`);
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM email_notifications
      WHERE status = 'pending' AND attempts = 0 AND created_at < now() - interval '2 minutes' LIMIT 100`,
  );
  // TODO: dead-letter: when pg-boss exhausts retries, mark the row 'failed' + alert (see docs).
  for (const r of rows) await enqueueConfirmation(r.id);
});

console.log('Worker started');

async function shutdown() {
  await stopBoss();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
