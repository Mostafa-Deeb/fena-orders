/**
 * Payments and refunds. Every state change is a conditional UPDATE, so the webhook, the sweeper,
 * the expiry job and several API instances can never both "win" the same order.
 *
 * Lock order, to avoid deadlocks: payment attempt -> order -> products. Every function that locks more
 * than one of these locks them in that order.
 */
import { config } from '../../config.js';
import { pool, withTransaction, type Queryable } from '../../db/pool.js';
import { DomainError, notFound } from '../../domain/errors.js';
import type { PaymentAttemptStatus, PaymentStatus, RefundReason } from '../../domain/types.js';
import { getBoss, JOB_TIMEOUT_SECONDS } from '../../queue/boss.js';
import { Jobs, type ProcessRefundPayload } from '../../queue/jobs.js';
import { createConfirmationOutboxRow, enqueueConfirmation } from '../notifications/notifications.service.js';
import { expireOrder, expireOrderInTransaction, restockOrderItems } from '../orders/orders.service.js';
import * as provider from './payment.provider.js';
import type { PaymentWebhookEvent } from './payment.provider.js';

/** Refund retries: pg-boss retries this many times; we stop calling the provider after 1 + this many tries. */
export const REFUND_RETRY_LIMIT = 5;
const REFUND_MAX_ATTEMPTS = REFUND_RETRY_LIMIT + 1;

const orderExpired = () => new DomainError('order_expired', 'This order has expired. Please place a new order.', 409);

// --- start a payment ------------------------------------------------------------------------

/**
 * POST /api/orders/:id/payments -- start a payment. Does NOT charge anything.
 *
 * Safe to call more than once: the order is the idempotency key. An order has at most one live payment, so
 * "pay order X" again (double-click, or a retry after a lost response) returns the SAME bank link
 * (`created: false`) instead of 409. Otherwise a lost response would leave the customer stuck in
 * 'processing' with no link.
 */
export async function startPayment(orderId: string): Promise<{ redirectUrl: string; created: boolean }> {
  const order = await loadPaymentState(pool, orderId);
  if (order.paymentStatus !== 'pending' || order.overdue) return answerExistingState(orderId, order);

  // Call the provider BEFORE opening a transaction: never hold row locks during an external call.
  const payment = await provider.createPayment(orderId, order.totalMinor);

  const won = await withTransaction(async (db) => {
    // Only from 'pending' and only before the deadline. The expiry job uses the opposite conditions on the
    // same row, so if both run at the same instant exactly one wins.
    const { rowCount } = await db.query(
      `UPDATE orders SET payment_status = 'processing', updated_at = now()
        WHERE id = $1 AND payment_status = 'pending' AND expires_at > now()`,
      [orderId],
    );
    if (rowCount === 0) return false;
    // The bank approval window ends at the order's deadline at the latest, so an unpaid order is never
    // still open after its 10 minutes (brief 7.2), whether or not Pay was clicked.
    await db.query(
      `INSERT INTO payment_attempts (order_id, provider_payment_id, redirect_url, amount_minor, approval_expires_at)
       SELECT $1, $2, $3, $4, LEAST(now() + make_interval(secs => $5), o.expires_at)
         FROM orders o WHERE o.id = $1`,
      [orderId, payment.providerPaymentId, payment.redirectUrl, order.totalMinor, config.paymentApprovalWindowSeconds],
    );
    return true;
  });
  if (won) return { redirectUrl: payment.redirectUrl, created: true };

  // Another click won in the meantime (or the deadline just passed). Our provider payment is never shown to
  // anyone and lapses at the provider; a real provider would also get a cancel call here.
  return answerExistingState(orderId, await loadPaymentState(pool, orderId));
}

interface PaymentState {
  paymentStatus: PaymentStatus;
  overdue: boolean;
  totalMinor: number;
  liveRedirectUrl: string | null;
}

async function loadPaymentState(db: Queryable, orderId: string): Promise<PaymentState> {
  const { rows } = await db.query<PaymentState>(
    `SELECT o.payment_status AS "paymentStatus", o.expires_at <= now() AS overdue, o.total_minor AS "totalMinor",
            (SELECT a.redirect_url FROM payment_attempts a
              WHERE a.order_id = o.id AND a.status = 'processing') AS "liveRedirectUrl"
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  if (!rows[0]) throw notFound('Order');
  return rows[0];
}

/** What a Pay click gets when we can't (or don't need to) start a new payment. Creates nothing. */
async function answerExistingState(orderId: string, order: PaymentState) {
  if (order.paymentStatus === 'processing' && order.liveRedirectUrl) {
    return { redirectUrl: order.liveRedirectUrl, created: false };
  }
  if (order.paymentStatus === 'pending' && order.overdue) {
    // The expiry job hasn't run yet. Expire now, so the customer sees it and the stock is released at once.
    await expireOrder(orderId);
    throw orderExpired();
  }
  if (order.paymentStatus === 'expired') throw orderExpired();
  throw new DomainError('order_not_payable', `This order can't be paid (it is ${order.paymentStatus})`, 409);
}

// --- webhook --------------------------------------------------------------------------------

/**
 * POST /api/webhooks/payments -- the provider tells us the result. Signature already verified by the route.
 *
 * Everything happens in ONE transaction, so recording the event and applying it succeed or fail together:
 * if we crash halfway, both roll back, we don't reply 200, and the provider resends.
 *
 * Success rule: the first money to arrive BEFORE the order's 10-minute deadline pays the order. Any other
 * money (it arrived after the deadline, or the order was already paid by another attempt) is refunded
 * automatically, and an order past its deadline expires right here if the expiry job hasn't run yet.
 */
export async function handlePaymentWebhook(event: PaymentWebhookEvent): Promise<void> {
  const after = await withTransaction(async (db): Promise<{ notificationId?: string; refundId?: string }> => {
    // Duplicates: each event id is stored once. Two copies at the same instant: the second waits on the
    // first's key, then inserts nothing.
    const { rowCount } = await db.query(
      `INSERT INTO webhook_events (provider_event_id, type, payload) VALUES ($1, $2, $3)
       ON CONFLICT (provider_event_id) DO NOTHING`,
      [event.id, event.type, JSON.stringify(event)],
    );
    if (rowCount === 0) return {}; // already handled; the route still replies 200

    // Lock the order's attempts first (see the lock order at the top), all of them and always in id order:
    // the sweeper can't time this one out meanwhile, and paying the order can cancel another one below
    // without two webhooks for the same order deadlocking.
    const { rows } = await db.query<{ id: string; order_id: string; status: PaymentAttemptStatus; provider_payment_id: string }>(
      `SELECT id, order_id, status, provider_payment_id FROM payment_attempts
        WHERE order_id = (SELECT order_id FROM payment_attempts WHERE provider_payment_id = $1)
        ORDER BY id FOR UPDATE`,
      [event.data.providerPaymentId],
    );
    const attempt = rows.find((a) => a.provider_payment_id === event.data.providerPaymentId);
    if (!attempt) {
      console.error(`[payments] webhook for unknown payment ${event.data.providerPaymentId}`); // production: alert
      return {};
    }

    if (event.type === 'payment.failed') {
      // A failure after we already timed the attempt out changes nothing.
      const failed = await db.query(
        `UPDATE payment_attempts SET status = 'failed', failure_reason = $2, updated_at = now()
          WHERE id = $1 AND status = 'processing'`,
        [attempt.id, event.data.reason ?? 'unknown'],
      );
      if (failed.rowCount === 1) await endUnsuccessfulPayment(db, attempt.order_id);
      return {};
    }

    // payment.succeeded
    // Money can still arrive for an attempt we timed out or cancelled (the provider's cancel came too late):
    // it is handled like any other success below, so it is refunded if it can't pay the order.
    if (attempt.status === 'succeeded' || attempt.status === 'failed') {
      console.warn(`[payments] success for attempt ${attempt.id} that is already ${attempt.status}; ignored`);
      return {};
    }
    await db.query(`UPDATE payment_attempts SET status = 'succeeded', updated_at = now() WHERE id = $1`, [attempt.id]);

    // Brief 7.2: an order unpaid 10 minutes after creation must be expired. So money that arrives after the
    // deadline never pays the order, even if the expiry job hasn't run yet.
    const paid = await db.query<{ customer_id: string }>(
      `UPDATE orders SET payment_status = 'paid', status = 'confirmed', paid_at = now(), paid_attempt_id = $2,
                         updated_at = now()
        WHERE id = $1 AND payment_status IN ('pending', 'processing') AND expires_at > now()
        RETURNING customer_id`,
      [attempt.order_id, attempt.id],
    );
    if (paid.rows[0]) {
      // Another payment may still be open at the bank (e.g. this one was timed out, then approved late, after
      // the customer clicked Pay again). Close it, so the bank refuses it and the customer can't pay twice.
      // Production: also cancel it at the provider after commit.
      await db.query(
        `UPDATE payment_attempts SET status = 'cancelled', failure_reason = 'order_already_paid', updated_at = now()
          WHERE order_id = $1 AND status = 'processing' AND id <> $2`,
        [attempt.order_id, attempt.id],
      );
      // Counted exactly once: in the same transaction as the status change, and only if it happened.
      await db.query(
        `UPDATE customers SET completed_orders_count = completed_orders_count + 1 WHERE id = $1`,
        [paid.rows[0].customer_id],
      );
      return { notificationId: await createConfirmationOutboxRow(db, attempt.order_id) };
    }

    // Too late, or already paid: this money can't be used, so it goes back automatically. If the order is
    // past its deadline and not expired yet, it expires now (stock released, abandoned +1), in this transaction.
    await endUnsuccessfulPayment(db, attempt.order_id);
    await expireOrderInTransaction(db, attempt.order_id);
    return { refundId: await createRefund(db, attempt.order_id, attempt.id, 'late_payment') };
  });

  // After commit, never inside the transaction. If these fail, the sweeper re-enqueues the rows.
  if (after.notificationId) await enqueueConfirmation(after.notificationId).catch(logEnqueueError);
  if (after.refundId) await enqueueRefund(after.refundId).catch(logEnqueueError);
}

// --- approval timeout -----------------------------------------------------------------------

/**
 * A payment attempt failed or timed out. Call inside the transaction that ended the attempt.
 * The order goes back to 'pending' so the customer can try again, or, if its 10 minutes have already
 * passed, it expires right here (stock released, abandoned +1) instead of showing 'pending' until the
 * next sweep. Both updates are in the caller's transaction, so nobody ever sees the in-between 'pending'.
 */
async function endUnsuccessfulPayment(db: Queryable, orderId: string): Promise<void> {
  const { rowCount } = await db.query(
    `UPDATE orders SET payment_status = 'pending', updated_at = now() WHERE id = $1 AND payment_status = 'processing'`,
    [orderId],
  );
  if (rowCount === 1) await expireOrderInTransaction(db, orderId); // only expires it if overdue
}

/**
 * Sweeper (worker, every minute): the customer never approved at the bank within the window.
 * The attempt times out and the order goes back to 'pending', or expires at once if its 10 minutes have
 * also passed. The window never runs past the order's deadline (see startPayment), and the expiry job
 * calls timeOutPaymentOfOrder at the deadline, so an order being paid still expires on time.
 *
 * Production: before timing out, ask the provider for the payment's status (GET payment). A customer who
 * approved at 9:59 but whose webhook was delayed would then be paid, not refunded. Here the simulated
 * provider sends webhooks instantly, and a late success is refunded automatically, so no money is lost.
 */
export async function timeOutUnapprovedPayments(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM payment_attempts WHERE status = 'processing' AND approval_expires_at <= now()
      ORDER BY approval_expires_at LIMIT 500`,
  );
  let count = 0;
  for (const { id } of rows) if (await timeOutAttempt(id)) count++;
  return count;
}

/**
 * Expiry job, at the order's deadline: if the order is waiting at the bank and the approval window has
 * closed, time the attempt out now (which expires the order) instead of waiting for the next sweep.
 */
export async function timeOutPaymentOfOrder(orderId: string): Promise<boolean> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM payment_attempts WHERE order_id = $1 AND status = 'processing' AND approval_expires_at <= now()`,
    [orderId],
  );
  return rows[0] ? timeOutAttempt(rows[0].id) : false;
}

/**
 * One transaction per attempt: attempt, order (and stock, if it expires) change together.
 * Locks the attempt, then the order, then products (the lock order above).
 */
function timeOutAttempt(attemptId: string): Promise<boolean> {
  return withTransaction(async (db) => {
    const { rows: ended } = await db.query<{ order_id: string }>(
      `UPDATE payment_attempts SET status = 'timed_out', updated_at = now()
        WHERE id = $1 AND status = 'processing' AND approval_expires_at <= now()
        RETURNING order_id`,
      [attemptId],
    );
    if (!ended[0]) return false; // the webhook got there first
    await endUnsuccessfulPayment(db, ended[0].order_id);
    return true;
  });
}

/**
 * LOCAL SIMULATION: the bank's own rules, checked on the server (not only by the bank page's buttons).
 * A bank only answers a payment request that is still open: not answered yet and inside its window.
 * The webhook arrives about a second after the decision, so a second click in that second is caught by
 * the simulated provider itself (see simulateBankDecision).
 */
export async function assertBankCanDecide(providerPaymentId: string): Promise<void> {
  const { rows } = await pool.query<{ open: boolean }>(
    `SELECT status = 'processing' AND approval_expires_at > now() AS open
       FROM payment_attempts WHERE provider_payment_id = $1`,
    [providerPaymentId],
  );
  if (!rows[0]) throw notFound('Payment');
  if (!rows[0].open) {
    throw new DomainError('payment_closed', 'This payment request has expired or was already answered', 409);
  }
}

// --- refunds --------------------------------------------------------------------------------

/**
 * POST /api/orders/:id/refund -- request a full refund. The route replies 202 immediately; the worker does
 * the work. Safe to call more than once, like startPayment: an order that is already 'refund_pending' or
 * 'refunded' also gets 202 ("already requested") and nothing new is created.
 */
export async function requestRefund(orderId: string): Promise<void> {
  const refundId = await withTransaction(async (db) => {
    const { rows } = await db.query<{ paid_attempt_id: string | null }>(
      `UPDATE orders SET payment_status = 'refund_pending', updated_at = now()
        WHERE id = $1 AND payment_status = 'paid'
        RETURNING paid_attempt_id`,
      [orderId],
    );
    if (!rows[0]) {
      const { paymentStatus } = await loadPaymentState(db, orderId); // 404 if the order doesn't exist
      if (paymentStatus === 'refund_pending' || paymentStatus === 'refunded') return null; // already requested
      throw new DomainError('order_not_refundable', 'Only paid orders can be refunded', 409);
    }
    if (rows[0].paid_attempt_id === null) {
      // A free order (nothing was paid): no money to send back, so it is refunded and restocked at once.
      await db.query(
        `UPDATE orders SET payment_status = 'refunded', status = 'refunded', refunded_at = now(), updated_at = now()
          WHERE id = $1`,
        [orderId],
      );
      await restockOrderItems(db, orderId);
      return null;
    }
    // A unique index allows one customer refund per order: the database's last line of defence.
    return createRefund(db, orderId, rows[0].paid_attempt_id, 'customer_request');
  });
  if (refundId) await enqueueRefund(refundId).catch(logEnqueueError);
}

async function createRefund(db: Queryable, orderId: string, attemptId: string, reason: RefundReason): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO refunds (order_id, payment_attempt_id, reason, amount_minor)
     SELECT $1, id, $3, amount_minor FROM payment_attempts WHERE id = $2
     RETURNING id`,
    [orderId, attemptId, reason],
  );
  return rows[0]!.id;
}

/** Queues the refund job: about 10s, 20s, 40s, 80s, 160s between retries (~5 minutes in total). */
export async function enqueueRefund(refundId: string): Promise<boolean> {
  const boss = await getBoss();
  const jobId = await boss.send(Jobs.ProcessRefund, { refundId } satisfies ProcessRefundPayload, {
    singletonKey: refundId,
    retryLimit: REFUND_RETRY_LIMIT,
    retryDelay: 10,
    retryBackoff: true,
    expireInSeconds: JOB_TIMEOUT_SECONDS,
  });
  return jobId !== null;
}

/**
 * Worker handler for Jobs.ProcessRefund. Throwing => pg-boss retries with backoff.
 *
 * Never refunds twice, in three layers:
 *  - the job ran twice (pg-boss delivers at least once): skip if the refund is no longer 'pending'
 *  - the customer clicked twice: requestRefund only creates one refund
 *  - the worker crashed AFTER the provider refunded but BEFORE we saved it: the retry still sees 'pending'
 *    and calls the provider again. Only the provider can catch this, so every call sends the refund id as
 *    its idempotency key: the same key returns the refund already made instead of sending money again.
 */
export async function processRefund(refundId: string): Promise<void> {
  const { rows } = await pool.query<{
    status: string; reason: RefundReason; order_id: string; amount_minor: number; provider_payment_id: string;
  }>(
    `SELECT r.status, r.reason, r.order_id, r.amount_minor, a.provider_payment_id
       FROM refunds r JOIN payment_attempts a ON a.id = r.payment_attempt_id
      WHERE r.id = $1`,
    [refundId],
  );
  const refund = rows[0];
  if (!refund || refund.status !== 'pending') return;

  let providerRefundId: string;
  try {
    // OUTSIDE any transaction: never hold row locks during an external call.
    ({ providerRefundId } = await provider.refund(refund.provider_payment_id, refund.amount_minor, refundId));
  } catch (err) {
    const { rows: updated } = await pool.query<{ attempts: number }>(
      `UPDATE refunds SET attempts = attempts + 1, last_error = $2 WHERE id = $1 AND status = 'pending'
       RETURNING attempts`,
      [refundId, (err as Error).message],
    );
    if (updated[0] && updated[0].attempts >= REFUND_MAX_ATTEMPTS) {
      // Give up. A customer refund leaves the order 'refund_pending': the customer is still owed the money,
      // so it must not look finished.
      await pool.query(`UPDATE refunds SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [refundId]);
      console.error(`[refunds] refund ${refundId} failed after ${REFUND_MAX_ATTEMPTS} attempts`); // production: alert
      return;
    }
    throw err; // pg-boss retries with backoff
  }

  await withTransaction(async (db) => {
    const done = await db.query(
      `UPDATE refunds SET status = 'succeeded', provider_refund_id = $2, attempts = attempts + 1,
                          completed_at = now()
        WHERE id = $1 AND status = 'pending'`,
      [refundId, providerRefundId],
    );
    if (done.rowCount === 0 || refund.reason !== 'customer_request') return;
    // A late-payment refund only returns that money; the order keeps its status and stock.
    const order = await db.query(
      `UPDATE orders SET payment_status = 'refunded', status = 'refunded', refunded_at = now(), updated_at = now()
        WHERE id = $1 AND payment_status = 'refund_pending'`,
      [refund.order_id],
    );
    if (order.rowCount === 1) await restockOrderItems(db, refund.order_id);
  });
}

/**
 * Sweeper: refunds still 'pending' with no job are queued again, in the same two cases as emails
 * (see requeueStuckEmails): never attempted after 2 minutes, or still pending after 30 minutes, longer
 * than all retries (5 to 10 minutes with jitter). Returns how many jobs were actually queued.
 */
export async function requeueStuckRefunds(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM refunds
      WHERE status = 'pending'
        AND (   (attempts = 0 AND created_at < now() - interval '2 minutes')
             OR created_at < now() - interval '30 minutes')
      LIMIT 100`,
  );
  let queued = 0;
  for (const { id } of rows) if (await enqueueRefund(id)) queued++;
  return queued;
}

function logEnqueueError(err: unknown) {
  console.error('[payments] enqueue failed; the sweeper will retry it', err);
}
