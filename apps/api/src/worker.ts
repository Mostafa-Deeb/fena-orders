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
import {
  processRefund,
  requeueStuckRefunds,
  timeOutPaymentOfOrder,
  timeOutUnapprovedPayments,
} from './modules/payments/payments.service.js';
import { expireOrder, expireOverdueOrders } from './modules/orders/orders.service.js';
import { deliverConfirmation, requeueStuckEmails } from './modules/notifications/notifications.service.js';

const boss = await getBoss();

// Up to 50 due orders per fetch: pg-boss polls every 2 seconds, so one job per fetch would expire only
// 30 orders a minute per worker. Each order is its own transaction; if one throws, the batch is retried,
// which is safe because expiring an order twice changes nothing.
await boss.work<ExpireOrderPayload>(Jobs.ExpireOrder, { batchSize: 50 }, async (jobs) => {
  for (const { data: { orderId } } of jobs) {
    // Waiting at the bank: its window ends at the deadline too, so time it out, which expires the order.
    const expired = (await timeOutPaymentOfOrder(orderId)) || (await expireOrder(orderId));
    if (expired) console.log(`[worker] order ${orderId} expired`);
  }
});

await boss.work<SendOrderConfirmationPayload>(Jobs.SendOrderConfirmation, async ([job]) => {
  if (!job) return;
  await deliverConfirmation(job.data.notificationId).catch((err) => {
    console.warn(`[email] confirmation ${job.data.notificationId} failed, will retry: ${(err as Error).message}`);
    throw err; // => retried with backoff
  });
});

await boss.work<ProcessRefundPayload>(Jobs.ProcessRefund, async ([job]) => {
  if (!job) return;
  await processRefund(job.data.refundId).catch((err) => {
    console.warn(`[refunds] refund ${job.data.refundId} failed, will retry: ${(err as Error).message}`);
    throw err; // => retried with backoff
  });
});

// Safety net, every minute: covers lost delayed jobs and outbox rows that were never enqueued
// (e.g. the API crashed right after committing the payment).
await boss.schedule(Jobs.Sweep, '* * * * *');
await boss.work(Jobs.Sweep, async () => {
  const timedOut = await timeOutUnapprovedPayments();
  if (timedOut) console.log(`[sweep] ${timedOut} payments not approved in time`);
  const n = await expireOverdueOrders();
  if (n) console.log(`[sweep] expired ${n} overdue orders`);
  const emails = await requeueStuckEmails();
  if (emails) console.log(`[sweep] re-enqueued ${emails} confirmation emails`);
  const refunds = await requeueStuckRefunds();
  if (refunds) console.log(`[sweep] re-enqueued ${refunds} refunds`);
});

console.log('Worker started');

async function shutdown() {
  await stopBoss();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
