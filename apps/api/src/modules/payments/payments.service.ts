/**
 * Payments and refunds. Every state change is a conditional UPDATE, so the webhook, the sweeper,
 * the expiry job and several API instances can never both "win" the same order.
 */
import { notImplemented } from '../../domain/errors.js';
import type { PaymentWebhookEvent } from './payment.provider.js';

/**
 * POST /api/orders/:id/payments -- start a payment. Does NOT charge anything.
 *
 * TODO:
 *  1. Order must be payment_status='pending' and expires_at > now(), otherwise 409.
 *  2. provider.createPayment() -> { providerPaymentId, redirectUrl }.
 *     (Call the provider BEFORE opening a transaction: never hold row locks during an external call.)
 *  3. In ONE transaction:
 *       UPDATE orders SET payment_status='processing' WHERE id=$1 AND payment_status='pending' AND expires_at > now()
 *         -- 0 rows => someone else won (expired / already processing) => 409
 *       INSERT payment_attempts (status 'processing', approval_expires_at = now() + approval window)
 *  4. Return { redirectUrl } -- the browser goes to the (simulated) bank.
 */
export async function startPayment(_orderId: string): Promise<{ redirectUrl: string }> {
  throw notImplemented('startPayment');
}

/**
 * POST /api/webhooks/payments -- the provider tells us the result. Signature already verified by the route.
 *
 * TODO, all in ONE transaction:
 *  1. INSERT INTO webhook_events (provider_event_id ...) ON CONFLICT DO NOTHING
 *       -- 0 rows => already handled this event => return (still reply 200, or the provider keeps resending)
 *  2. Find the attempt by provider_payment_id. Unknown id => log and return.
 *  3. payment.succeeded:
 *       UPDATE payment_attempts SET status='succeeded' WHERE ... AND status='processing'
 *       UPDATE orders SET payment_status='paid', status='confirmed', paid_at=now()
 *         WHERE id=$1 AND payment_status='processing'
 *       customers.completed_orders_count + 1 ; createConfirmationOutboxRow()
 *       (If the attempt had already timed out: money arrived late. Documented: production would auto-refund.)
 *  4. payment.failed:
 *       attempt -> 'failed' (+ reason) ; order back to payment_status='pending' (customer may retry until expiry)
 *  After commit: enqueueConfirmation() for the success case.
 */
export async function handlePaymentWebhook(_event: PaymentWebhookEvent): Promise<void> {
  throw notImplemented('handlePaymentWebhook');
}

/**
 * Sweeper (worker, every minute): the customer never approved at the bank.
 *
 * TODO: attempts with status='processing' AND approval_expires_at <= now()
 *   -> attempt 'timed_out', order back to 'pending' (same conditional-update pattern).
 *   If the order's 10 minutes have also passed, the expiry sweep then expires it.
 */
export async function timeOutUnapprovedPayments(): Promise<number> {
  throw notImplemented('timeOutUnapprovedPayments');
}

/**
 * POST /api/orders/:id/refund -- request a full refund. Replies immediately; the worker does the work.
 *
 * TODO, in ONE transaction:
 *   UPDATE orders SET payment_status='refund_pending' WHERE id=$1 AND payment_status='paid'  -- 0 rows => 409
 *   INSERT refunds (amount = total) -- UNIQUE(order_id) blocks a second refund
 * After commit: enqueue Jobs.ProcessRefund { refundId } with retries + backoff.
 */
export async function requestRefund(_orderId: string): Promise<void> {
  throw notImplemented('requestRefund');
}

/**
 * Worker handler for Jobs.ProcessRefund. Throwing => pg-boss retries with backoff.
 *
 * TODO:
 *  - Skip if the refund is no longer 'pending' (job ran twice).
 *  - provider.refund() OUTSIDE any transaction; on error: attempts+1, last_error, rethrow.
 *  - On success, in ONE transaction: refund 'succeeded' + provider_refund_id + completed_at;
 *    order payment_status='refunded', status='refunded', refunded_at=now(); restock items (assumption).
 *  - Retries exhausted => refund 'failed' + alert (dead letter, see docs).
 */
export async function processRefund(_refundId: string): Promise<void> {
  throw notImplemented('processRefund');
}
