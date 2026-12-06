import type pg from 'pg';
import { pool } from '../../db/pool.js';
import { getBoss } from '../../queue/boss.js';
import { Jobs, type SendOrderConfirmationPayload } from '../../queue/jobs.js';
import { sendEmail } from './email.sender.js';

/**
 * Called INSIDE the payment transaction (outbox pattern).
 * Returns the notification id so the caller can enqueue AFTER commit.
 */
export async function createConfirmationOutboxRow(db: pg.PoolClient, orderId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO email_notifications (order_id, type) VALUES ($1, 'order_confirmation')
     ON CONFLICT (order_id, type) DO UPDATE SET order_id = EXCLUDED.order_id
     RETURNING id`,
    [orderId],
  );
  return rows[0]!.id;
}

/** Enqueue delivery. Safe to fail: the sweeper re-enqueues pending rows. */
export async function enqueueConfirmation(notificationId: string): Promise<void> {
  const boss = await getBoss();
  await boss.send(Jobs.SendOrderConfirmation, { notificationId } satisfies SendOrderConfirmationPayload, {
    singletonKey: notificationId, // don't queue the same email twice
    retryLimit: 8,
    retryDelay: 5,
    retryBackoff: true, // 5s, 10s, 20s, ... between attempts
  });
}

/** Worker handler. Throwing => pg-boss schedules a retry. */
export async function deliverConfirmation(notificationId: string): Promise<void> {
  const { rows } = await pool.query(
    `SELECT n.status, o.id AS order_id, o.customer_email, o.currency, o.total_minor
       FROM email_notifications n JOIN orders o ON o.id = n.order_id
      WHERE n.id = $1`,
    [notificationId],
  );
  const n = rows[0];
  if (!n || n.status === 'sent') return; // idempotent: already delivered

  try {
    // TODO: render full order details (items, discount, VAT, total) per spec 7.3.
    await sendEmail({
      to: n.customer_email,
      subject: `Order ${n.order_id} confirmed`,
      text: `Total paid: ${(n.total_minor / 100).toFixed(2)} ${n.currency}`,
    });
    await pool.query(
      `UPDATE email_notifications SET status = 'sent', sent_at = now(), attempts = attempts + 1 WHERE id = $1`,
      [notificationId],
    );
  } catch (err) {
    await pool.query(
      `UPDATE email_notifications SET attempts = attempts + 1, last_error = $2 WHERE id = $1`,
      [notificationId, (err as Error).message],
    );
    throw err;
  }
}
