/**
 * Orders use cases. Each state change is a single conditional UPDATE
 * (`... WHERE id = $1 AND payment_status = 'pending'`) so concurrent requests, the expiry job
 * and multiple API instances can never both "win" -- the DB is the source of truth.
 */
import { pool } from '../../db/pool.js';
import { notFound, notImplemented } from '../../domain/errors.js';
import { getBoss } from '../../queue/boss.js';
import { Jobs, type ExpireOrderPayload } from '../../queue/jobs.js';
import type { CreateOrderBody } from './orders.schemas.js';

/** Price preview without creating anything (for the review screen). */
export async function quote(_body: CreateOrderBody) {
  // TODO: load customer by email (lower()), products, coupons -> domain/pricing.quoteOrder()
  throw notImplemented('quote');
}

/**
 * TODO:
 *  1. Find customer by email (case-insensitive) -> 404/422 if missing (spec 7.1).
 *  2. In ONE transaction:
 *     - lock product rows (SELECT ... FOR UPDATE) to avoid overselling under concurrency
 *     - quoteOrder() for the breakdown
 *     - decide: reserve stock now (decrement) and release on expiry/refund?  (document it)
 *     - INSERT orders (expires_at = now() + ttl) + order_items snapshots
 *  3. After commit: schedule the expiry job (startAfter = ttl). If that fails the sweeper covers it.
 */
export async function createOrder(_body: CreateOrderBody, _idempotencyKey?: string) {
  throw notImplemented('createOrder');
}

export async function scheduleExpiry(orderId: string, ttlSeconds: number) {
  const boss = await getBoss();
  await boss.send(Jobs.ExpireOrder, { orderId } satisfies ExpireOrderPayload, {
    startAfter: ttlSeconds,
    singletonKey: orderId,
  });
}

export async function listOrders() {
  // TODO: pagination + optional filter by customer email
  const { rows } = await pool.query(
    `SELECT id, customer_email AS "customerEmail", currency, total_minor AS "totalMinor",
            status, payment_status AS "paymentStatus", expires_at AS "expiresAt", created_at AS "createdAt"
       FROM orders ORDER BY created_at DESC LIMIT 100`,
  );
  return rows;
}

export async function getOrder(id: string) {
  const { rows } = await pool.query(`SELECT * FROM orders WHERE id = $1`, [id]);
  if (!rows[0]) throw notFound('Order');
  const items = await pool.query(`SELECT * FROM order_items WHERE order_id = $1`, [id]);
  const attempts = await pool.query(
    `SELECT status, failure_reason, created_at FROM payment_attempts WHERE order_id = $1 ORDER BY created_at`,
    [id],
  );
  // TODO: map to camelCase DTO + compute `availableActions` for the UI:
  //   pending -> 'pay' ; processing -> none (waiting for the bank) ; paid -> 'refund'
  return { ...rows[0], items: items.rows, paymentAttempts: attempts.rows };
}

// Payments and refunds live in modules/payments/payments.service.ts.

/**
 * Worker: expire one order if it is still unpaid. Idempotent.
 * Only 'pending' orders expire: an order whose payment is 'processing' is waiting for the bank,
 * and is handled by the payment approval window instead (see payments.service.ts).
 */
export async function expireOrder(orderId: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE orders SET payment_status = 'expired', status = 'cancelled', updated_at = now()
      WHERE id = $1 AND payment_status = 'pending' AND expires_at <= now()`,
    [orderId],
  );
  // TODO (same transaction): abandoned_orders_count++, release reserved stock if you reserve it.
  return rowCount === 1;
}

/** Worker (cron safety net): expire everything overdue, in case a delayed job was lost. */
export async function expireOverdueOrders(): Promise<number> {
  const { rowCount } = await pool.query(
    `UPDATE orders SET payment_status = 'expired', status = 'cancelled', updated_at = now()
      WHERE payment_status = 'pending' AND expires_at <= now()`,
  );
  return rowCount ?? 0;
}
