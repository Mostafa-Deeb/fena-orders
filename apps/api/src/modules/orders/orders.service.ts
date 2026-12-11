/**
 * Orders use cases. Each state change is a single conditional UPDATE
 * (`... WHERE id = $1 AND payment_status = 'pending'`) so concurrent requests, the expiry job
 * and multiple API instances can never both "win" -- the DB is the source of truth.
 */
import { z } from 'zod';
import { config } from '../../config.js';
import { pool, withTransaction, type Queryable } from '../../db/pool.js';
import { DomainError, notFound } from '../../domain/errors.js';
import { quoteOrder } from '../../domain/pricing.js';
import type { Customer, OrderQuote } from '../../domain/types.js';
import { getBoss } from '../../queue/boss.js';
import { Jobs, type ExpireOrderPayload } from '../../queue/jobs.js';
import { findCustomerByEmail } from '../customers/customers.repository.js';
import { createConfirmationOutboxRow, enqueueConfirmation } from '../notifications/notifications.service.js';
import { findProducts } from '../products/products.repository.js';
import type { CreateOrderBody } from './orders.schemas.js';

async function requireCustomer(email: string): Promise<Customer> {
  const customer = await findCustomerByEmail(pool, email);
  if (!customer) throw new DomainError('customer_not_found', 'No customer exists with this email address');
  return customer;
}

/** Price preview for the review screen. Creates and locks nothing. */
export async function quote(body: CreateOrderBody): Promise<OrderQuote> {
  const customer = await requireCustomer(body.email);
  const products = await findProducts(pool, body.items.map((i) => i.productId));
  return quoteOrder({ customer, products, lines: body.items, couponCode: body.couponCode });
}

/**
 * Creates an order, reserving its stock, and schedules its expiry.
 * `created` is false when the Idempotency-Key was already used: the original order is returned instead
 * of creating a second one (e.g. the customer double-clicked, or the browser retried after a timeout).
 */
export async function createOrder(
  body: CreateOrderBody,
  idempotencyKey?: string,
): Promise<{ order: OrderDto; created: boolean }> {
  if (idempotencyKey) {
    const existing = await findByIdempotencyKey(idempotencyKey, body);
    if (existing) return { order: existing, created: false };
  }
  const customer = await requireCustomer(body.email);

  let created: { id: string; notificationId?: string };
  try {
    created = await withTransaction(async (db) => {
      // Lock the product rows: a second order for the same products waits here until we commit,
      // then sees the reduced stock. This is what stops two customers buying the last item.
      const products = await findProducts(db, body.items.map((i) => i.productId), { forUpdate: true });
      const q = quoteOrder({ customer, products, lines: body.items, couponCode: body.couponCode });
      // The customer reviewed a total; if a price changed since, don't charge them a different one.
      if (body.expectedTotalMinor !== undefined && body.expectedTotalMinor !== q.totalMinor) {
        throw new DomainError(
          'price_changed',
          'Prices changed since you reviewed your order. Please review it again before placing it.',
          409,
        );
      }

      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO orders (customer_id, customer_email, delivery_country, currency,
                             coupon_code, coupon_discount_percentage, coupon_category,
                             subtotal_minor, discount_minor, vat_rate_bps, vat_minor, total_minor,
                             idempotency_key, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now() + make_interval(secs => $14))
         RETURNING id`,
        [customer.id, customer.email, q.deliveryCountry, q.currency,
         q.coupon?.code ?? null, q.coupon?.discountPercentage ?? null, q.coupon?.category ?? null,
         q.subtotalMinor, q.discountMinor, q.vatRateBps, q.vatMinor, q.totalMinor,
         idempotencyKey ?? null, config.orderPaymentTtlSeconds],
      );
      const id = rows[0]!.id;

      for (const line of q.lines) {
        await db.query(
          `INSERT INTO order_items (order_id, product_id, product_name, product_category,
                                   quantity, unit_price_minor, discount_minor, line_total_minor)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, line.productId, line.productName, line.productCategory,
           line.quantity, line.unitPriceMinor, line.discountMinor, line.lineTotalMinor],
        );
        // Reserve stock. Back-order products may go below zero: that shows how many are owed.
        await db.query(`UPDATE products SET in_stock = in_stock - $2 WHERE id = $1`, [line.productId, line.quantity]);
      }

      // Nothing to pay (e.g. a 100% coupon): a bank payment of 0 isn't possible, so the order is confirmed
      // right away, counted as completed, and the confirmation email goes out like after a payment.
      if (q.totalMinor === 0) {
        await db.query(
          `UPDATE orders SET payment_status = 'paid', status = 'confirmed', paid_at = now(), updated_at = now()
            WHERE id = $1`,
          [id],
        );
        await db.query(`UPDATE customers SET completed_orders_count = completed_orders_count + 1 WHERE id = $1`, [customer.id]);
        return { id, notificationId: await createConfirmationOutboxRow(db, id) };
      }
      return { id };
    });
  } catch (err) {
    // Two requests with the same key raced past the check above. Either the database let only one insert
    // win (unique violation), or the second waited on the product locks and then failed for another
    // reason, e.g. the first took the last item (insufficient_stock). Either way, if the first request
    // created the order, this is a repeat of it: return that order, not the error.
    if (idempotencyKey) {
      const existing = await findByIdempotencyKey(idempotencyKey, body);
      if (existing) return { order: existing, created: false };
    }
    throw err;
  }

  // After commit, never inside the transaction. If this fails the order is still valid:
  // the sweeper expires overdue orders every minute, so expiry never depends on this job.
  const orderId = created.id;
  if (created.notificationId) {
    await enqueueConfirmation(created.notificationId).catch((err) =>
      console.error(`[orders] could not enqueue the email for ${orderId}; the sweeper will retry`, err),
    );
  } else {
    await scheduleExpiry(orderId, config.orderPaymentTtlSeconds).catch((err) =>
      console.error(`[orders] could not schedule expiry for ${orderId}; the sweeper will handle it`, err),
    );
  }
  return { order: await getOrder(orderId), created: true };
}

/**
 * The order created with this key, or undefined. A key belongs to one request: reusing it for another
 * customer, other items or another coupon is refused (409) rather than silently returning the wrong order.
 */
async function findByIdempotencyKey(key: string, body: CreateOrderBody): Promise<OrderDto | undefined> {
  const { rows } = await pool.query<{ id: string }>(`SELECT id FROM orders WHERE idempotency_key = $1`, [key]);
  if (!rows[0]) return undefined;
  const order = await getOrder(rows[0].id);
  if (!isSameRequest(order, body)) {
    throw new DomainError('idempotency_key_reused', 'This Idempotency-Key was already used for a different order', 409);
  }
  return order;
}

/** Same customer, same items (duplicate lines added up, any order) and same coupon (any letter case). */
function isSameRequest(order: OrderDto, body: CreateOrderBody): boolean {
  if (order.customerEmail.toLowerCase() !== body.email.trim().toLowerCase()) return false;
  if ((order.coupon?.code.toUpperCase() ?? null) !== (body.couponCode?.trim().toUpperCase() ?? null)) return false;
  const wanted = new Map<string, number>();
  for (const { productId, quantity } of body.items) wanted.set(productId, (wanted.get(productId) ?? 0) + quantity);
  return order.items.length === wanted.size && order.items.every((i) => wanted.get(i.productId) === i.quantity);
}

export async function scheduleExpiry(orderId: string, ttlSeconds: number) {
  const boss = await getBoss();
  // No singletonKey: this queue is 'standard', where it prevents nothing. A duplicate job is harmless,
  // because expiring an order that is no longer pending changes nothing.
  await boss.send(Jobs.ExpireOrder, { orderId } satisfies ExpireOrderPayload, { startAfter: ttlSeconds });
}

export interface OrderSummary {
  id: string;
  customerEmail: string;
  currency: string;
  totalMinor: number;
  status: string;
  paymentStatus: string;
  expiresAt: Date;
  createdAt: Date;
}

/**
 * Newest first, one page at a time. Cursor (keyset) pagination, not page numbers: new orders arrive all the
 * time, and with OFFSET each one would shift every row down, so the next page would repeat an order.
 * The cursor holds the last row's (created_at, id); the next page starts strictly after it. id breaks ties
 * between orders created in the same microsecond.
 * Always one customer's orders, by email: there is no list of everyone's orders. Without a login (out of
 * scope) the email is how the customer identifies themselves, as at checkout (see docs/decisions.md).
 */
export async function listOrders(opts: { limit: number; cursor?: string; email: string }) {
  const after = opts.cursor ? decodeCursor(opts.cursor) : null;
  const { rows } = await pool.query<OrderSummary & { cursorCreatedAt: string }>(
    `SELECT id, customer_email AS "customerEmail", currency, total_minor AS "totalMinor",
            status, payment_status AS "paymentStatus", expires_at AS "expiresAt", created_at AS "createdAt",
            created_at::text AS "cursorCreatedAt"
       FROM orders
      WHERE ($1::timestamptz IS NULL OR (created_at, id) < ($1::timestamptz, $2::uuid))
        -- By customer id (not the email column), so it uses orders_customer_idx. Unknown email: no rows.
        AND customer_id = (SELECT id FROM customers WHERE lower(email) = lower($4))
      ORDER BY created_at DESC, id DESC
      LIMIT $3`,
    // one extra row tells us a next page exists
    [after?.createdAt ?? null, after?.id ?? null, opts.limit + 1, opts.email]
  );
  const page = rows.slice(0, opts.limit);
  const last = page.at(-1);
  return {
    items: page.map(({ cursorCreatedAt: _, ...order }) => order),
    nextCursor: rows.length > opts.limit && last ? encodeCursor(last.cursorCreatedAt, last.id) : null,
  };
}

// created_at goes into the cursor as Postgres text, not a JS Date: a Date keeps only milliseconds, so the
// next page would skip or repeat orders created in the same millisecond.
function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id })).toString('base64url');
}

const cursorSchema = z.object({ createdAt: z.string().refine((s) => !Number.isNaN(Date.parse(s))), id: z.uuid() });

function decodeCursor(cursor: string): { createdAt: string; id: string } {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw new DomainError('invalid_cursor', 'The cursor is not valid; use nextCursor from the previous page', 400);
  }
}

/** pay: start a payment. continue_payment: go back to the bank for the payment already started. */
export type OrderAction = 'pay' | 'continue_payment' | 'refund';

export interface OrderDto {
  id: string;
  customerEmail: string;
  deliveryCountry: string;
  currency: string;
  coupon: { code: string; discountPercentage: number; category: string | null } | null;
  subtotalMinor: number;
  discountMinor: number;
  vatRateBps: number;
  vatMinor: number;
  totalMinor: number;
  status: string;
  paymentStatus: string;
  expiresAt: Date;
  paidAt: Date | null;
  refundedAt: Date | null;
  createdAt: Date;
  items: {
    productId: string; productName: string; productCategory: string | null;
    quantity: number; unitPriceMinor: number; discountMinor: number; lineTotalMinor: number;
  }[];
  /** approvalExpiresAt: until when the customer can approve this attempt at their bank. */
  paymentAttempts: { status: string; failureReason: string | null; createdAt: Date; approvalExpiresAt: Date }[];
  /** What the customer can do now, so the UI doesn't repeat the state rules. */
  availableActions: OrderAction[];
}

export async function getOrder(id: string, db: Queryable = pool): Promise<OrderDto> {
  const { rows } = await db.query(
    `SELECT id, customer_email AS "customerEmail", delivery_country AS "deliveryCountry", currency,
            CASE WHEN coupon_code IS NULL THEN NULL ELSE json_build_object(
              'code', coupon_code, 'discountPercentage', coupon_discount_percentage, 'category', coupon_category)
            END AS coupon,
            subtotal_minor AS "subtotalMinor", discount_minor AS "discountMinor", vat_rate_bps AS "vatRateBps",
            vat_minor AS "vatMinor", total_minor AS "totalMinor", status, payment_status AS "paymentStatus",
            expires_at AS "expiresAt", paid_at AS "paidAt", refunded_at AS "refundedAt", created_at AS "createdAt",
            (payment_status = 'pending' AND expires_at > now()) AS "canPay",
            (payment_status = 'processing' AND EXISTS (
               SELECT 1 FROM payment_attempts a
                WHERE a.order_id = orders.id AND a.status = 'processing' AND a.approval_expires_at > now()
            )) AS "canContinue"
       FROM orders WHERE id = $1`,
    [id],
  );
  const order = rows[0];
  if (!order) throw notFound('Order');

  const items = await db.query(
    `SELECT product_id AS "productId", product_name AS "productName", product_category AS "productCategory",
            quantity, unit_price_minor AS "unitPriceMinor", discount_minor AS "discountMinor",
            line_total_minor AS "lineTotalMinor"
       FROM order_items WHERE order_id = $1 ORDER BY product_name`,
    [id],
  );
  const attempts = await db.query(
    `SELECT status, failure_reason AS "failureReason", created_at AS "createdAt",
            approval_expires_at AS "approvalExpiresAt"
       FROM payment_attempts WHERE order_id = $1 ORDER BY created_at`,
    [id],
  );

  const { canPay, canContinue, ...dto } = order;
  const availableActions: OrderAction[] = [];
  if (canPay) availableActions.push('pay'); // pending and still inside its 10 minutes
  // Left the bank page without deciding: the same Pay call returns the live bank link (see startPayment).
  if (canContinue) availableActions.push('continue_payment');
  if (dto.paymentStatus === 'paid') availableActions.push('refund');
  // refund_pending: nothing to do, the UI polls until the result arrives.
  return { ...dto, items: items.rows, paymentAttempts: attempts.rows, availableActions };
}

// Payments and refunds live in modules/payments/payments.service.ts.

/** Puts an order's items back into stock. Locks the product rows in id order first (see findProducts). */
export async function restockOrderItems(db: Queryable, orderId: string): Promise<void> {
  await db.query(
    `SELECT p.id FROM products p JOIN order_items oi ON oi.product_id = p.id
      WHERE oi.order_id = $1 ORDER BY p.id FOR UPDATE OF p`,
    [orderId],
  );
  await db.query(
    `UPDATE products p SET in_stock = p.in_stock + oi.quantity
       FROM order_items oi WHERE oi.order_id = $1 AND p.id = oi.product_id`,
    [orderId],
  );
}

/**
 * Worker: expire one order if it is still unpaid. Idempotent: running it twice changes nothing the second time.
 * Only 'pending' orders expire here. An order whose payment is 'processing' is waiting for the bank; its
 * approval window ends at the same deadline, and timing the attempt out expires the order (payments.service.ts).
 * In the same transaction as the status change: stock is released and the abandoned count goes up by one,
 * so they happen exactly once, together with the expiry or not at all.
 */
export async function expireOrder(orderId: string): Promise<boolean> {
  return withTransaction((db) => expireOrderInTransaction(db, orderId));
}

/** expireOrder's work inside a transaction the caller already opened (also used by payments). */
export async function expireOrderInTransaction(db: Queryable, orderId: string): Promise<boolean> {
  const { rows } = await db.query<{ customer_id: string }>(
    `UPDATE orders SET payment_status = 'expired', status = 'cancelled', updated_at = now()
      WHERE id = $1 AND payment_status = 'pending' AND expires_at <= now()
      RETURNING customer_id`,
    [orderId],
  );
  const expired = rows[0];
  if (!expired) return false; // paid, processing, already expired, or not due yet
  await restockOrderItems(db, orderId);
  await db.query(
    `UPDATE customers SET abandoned_orders_count = abandoned_orders_count + 1 WHERE id = $1`,
    [expired.customer_id],
  );
  return true;
}

/** Worker (cron safety net): expire everything overdue, in case a delayed job was lost. */
export async function expireOverdueOrders(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM orders WHERE payment_status = 'pending' AND expires_at <= now() ORDER BY expires_at LIMIT 500`,
  );
  let count = 0;
  // One transaction per order, reusing expireOrder: its conditional UPDATE makes a race with the job harmless.
  for (const { id } of rows) if (await expireOrder(id)) count++;
  return count;
}
