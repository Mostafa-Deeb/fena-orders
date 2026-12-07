import { pool, type Queryable } from '../../db/pool.js';
import { getBoss } from '../../queue/boss.js';
import { Jobs, type SendOrderConfirmationPayload } from '../../queue/jobs.js';
import { getOrder, type OrderDto } from '../orders/orders.service.js';
import { sendEmail } from './email.sender.js';

/** Email retries: pg-boss retries this many times; after 1 + this many tries the email is marked failed. */
export const EMAIL_RETRY_LIMIT = 8;
const EMAIL_MAX_ATTEMPTS = EMAIL_RETRY_LIMIT + 1;

/**
 * Called INSIDE the payment transaction (outbox pattern): the email can't be lost even if the queue or the
 * worker is down, and it can't delay or undo the payment.
 * Returns the notification id so the caller can enqueue AFTER commit.
 */
export async function createConfirmationOutboxRow(db: Queryable, orderId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO email_notifications (order_id, type) VALUES ($1, 'order_confirmation')
     ON CONFLICT (order_id, type) DO UPDATE SET order_id = EXCLUDED.order_id
     RETURNING id`,
    [orderId],
  );
  return rows[0]!.id;
}

/** Enqueue delivery: 5s, 10s, 20s, ... between attempts. Safe to fail: the sweeper re-enqueues pending rows. */
export async function enqueueConfirmation(notificationId: string): Promise<void> {
  const boss = await getBoss();
  await boss.send(Jobs.SendOrderConfirmation, { notificationId } satisfies SendOrderConfirmationPayload, {
    singletonKey: notificationId,
    retryLimit: EMAIL_RETRY_LIMIT,
    retryDelay: 5,
    retryBackoff: true,
  });
}

/** Worker handler. Throwing => pg-boss schedules a retry. Never touches the order: a failed email can't undo a payment. */
export async function deliverConfirmation(notificationId: string): Promise<void> {
  const { rows } = await pool.query<{ status: string; order_id: string }>(
    `SELECT status, order_id FROM email_notifications WHERE id = $1`,
    [notificationId],
  );
  const n = rows[0];
  if (!n || n.status !== 'pending') return; // idempotent: already sent (or given up)

  try {
    const order = await getOrder(n.order_id);
    await sendEmail(renderConfirmation(order));
    await pool.query(
      `UPDATE email_notifications SET status = 'sent', sent_at = now(), attempts = attempts + 1 WHERE id = $1`,
      [notificationId],
    );
  } catch (err) {
    const { rows: updated } = await pool.query<{ attempts: number }>(
      `UPDATE email_notifications SET attempts = attempts + 1, last_error = $2 WHERE id = $1 AND status = 'pending'
       RETURNING attempts`,
      [notificationId, (err as Error).message],
    );
    if (updated[0] && updated[0].attempts >= EMAIL_MAX_ATTEMPTS) {
      await pool.query(`UPDATE email_notifications SET status = 'failed' WHERE id = $1`, [notificationId]);
      console.error(`[email] confirmation ${notificationId} failed after ${EMAIL_MAX_ATTEMPTS} attempts`); // production: alert
      return;
    }
    throw err;
  }
}

/** Sweeper: confirmations never attempted (the enqueue after commit failed) are queued again. */
export async function requeueStuckEmails(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM email_notifications
      WHERE status = 'pending' AND attempts = 0 AND created_at < now() - interval '2 minutes' LIMIT 100`,
  );
  for (const { id } of rows) await enqueueConfirmation(id);
  return rows.length;
}

const money = (minor: number, currency: string) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(minor / 100);

/** Plain-text confirmation with the full breakdown: products, quantities, discount, VAT and total. */
export function renderConfirmation(order: OrderDto) {
  const m = (minor: number) => money(minor, order.currency);
  const lines = order.items.map(
    (i) => `  ${i.quantity} x ${i.productName}  ${m(i.unitPriceMinor)} each` +
      (i.discountMinor ? `  (-${m(i.discountMinor)})` : '') + `  = ${m(i.lineTotalMinor)}`,
  );
  const text = [
    'Thank you for your order. Your payment was successful.',
    '',
    `Order: ${order.id}`,
    '',
    ...lines,
    '',
    `Subtotal: ${m(order.subtotalMinor)}`,
    ...(order.discountMinor ? [`Discount${order.coupon ? ` (${order.coupon.code})` : ''}: -${m(order.discountMinor)}`] : []),
    `VAT (${order.vatRateBps / 100}%, ${order.deliveryCountry}): ${m(order.vatMinor)}`,
    `Total paid: ${m(order.totalMinor)}`,
  ].join('\n');
  return { to: order.customerEmail, subject: `Order confirmed: ${m(order.totalMinor)}`, text };
}
