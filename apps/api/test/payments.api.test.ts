/**
 * Integration tests for payments, webhooks, emails and refunds: real Express app + real Postgres.
 * Each test follows one decision from the design review (see docs/architecture.md, "Key flows").
 */
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { pool } from '../src/db/pool.js';
import type { AddressInfo } from 'node:net';
import { deliverConfirmation, requeueStuckEmails } from '../src/modules/notifications/notifications.service.js';
import { expireOrder, expireOverdueOrders } from '../src/modules/orders/orders.service.js';
import { simulatedRefundCount, type PaymentWebhookEvent } from '../src/modules/payments/payment.provider.js';
import {
  enqueueRefund, processRefund, REFUND_RETRY_LIMIT, requeueStuckRefunds, timeOutPaymentOfOrder,
  timeOutUnapprovedPayments,
} from '../src/modules/payments/payments.service.js';
import { signWebhook } from '../src/modules/payments/webhook-signature.js';
import { app, makeOverdue, oliviaOrder, stockOf, useTestDatabase } from './helpers.js';

useTestDatabase();

// The simulated providers fail randomly by default; tests turn that on only where they need it.
const defaults = {
  emailFailureRate: config.emailFailureRate,
  refundFailureRate: config.refundFailureRate,
  paymentProviderLatencyMs: config.paymentProviderLatencyMs,
};
beforeEach(() => {
  config.emailFailureRate = 0;
  config.refundFailureRate = 0;
  config.paymentProviderLatencyMs = 0;
});
afterEach(() => {
  Object.assign(config, defaults);
  vi.restoreAllMocks();
});

// --- helpers --------------------------------------------------------------------------------

async function createOrder(): Promise<string> {
  const res = await request(app).post('/api/orders').send(oliviaOrder);
  expect(res.status).toBe(201);
  return res.body.id;
}

const pay = (orderId: string) => request(app).post(`/api/orders/${orderId}/payments`);
const getOrder = async (orderId: string) => (await request(app).get(`/api/orders/${orderId}`)).body;

/** The provider payment id of the order's latest attempt. */
async function latestPaymentId(orderId: string): Promise<string> {
  const { rows } = await pool.query<{ provider_payment_id: string }>(
    `SELECT provider_payment_id FROM payment_attempts WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [orderId],
  );
  return rows[0]!.provider_payment_id;
}

let eventCounter = 0;
/** Sends a webhook exactly like the provider: JSON body signed with the shared secret. */
function sendWebhook(event: PaymentWebhookEvent, signature = signWebhook(JSON.stringify(event), config.webhookSecret)) {
  return request(app).post('/api/webhooks/payments')
    .set('Content-Type', 'application/json').set('X-Signature', signature)
    .send(JSON.stringify(event));
}
const succeeded = (providerPaymentId: string, id = `evt_${++eventCounter}`): PaymentWebhookEvent =>
  ({ id, type: 'payment.succeeded', data: { providerPaymentId } });
const failed = (providerPaymentId: string): PaymentWebhookEvent =>
  ({ id: `evt_${++eventCounter}`, type: 'payment.failed', data: { providerPaymentId, reason: 'declined_by_customer' } });

/** Creates an order and pays it successfully. */
async function paidOrder(): Promise<string> {
  const id = await createOrder();
  await pay(id);
  expect((await sendWebhook(succeeded(await latestPaymentId(id)))).status).toBe(200);
  return id;
}

/** Moves the live attempt's approval window into the past, as if the customer never answered at the bank. */
async function passApprovalWindow(orderId: string) {
  await pool.query(
    `UPDATE payment_attempts SET approval_expires_at = now() - interval '1 second'
      WHERE order_id = $1 AND status = 'processing'`,
    [orderId],
  );
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(sql, params);
  return rows[0]!.n;
}
const completedCount = () => count(`SELECT completed_orders_count AS n FROM customers WHERE id = 'cus_001'`);
const refundsOf = async (orderId: string) =>
  (await pool.query(`SELECT id, reason, status, attempts FROM refunds WHERE order_id = $1 ORDER BY created_at`, [orderId])).rows;

// --- start payment --------------------------------------------------------------------------

describe('starting a payment', () => {
  it('returns a bank link, marks the order processing and records the attempt', async () => {
    const id = await createOrder();
    const res = await pay(id);
    expect(res.status).toBe(201);
    expect(res.body.redirectUrl).toContain('/bank/sim_pay_');
    // Pay is no longer offered, but the customer can go back to the bank if they left without deciding.
    expect(await getOrder(id)).toMatchObject({ paymentStatus: 'processing', availableActions: ['continue_payment'] });
    expect(await count(`SELECT count(*) AS n FROM payment_attempts WHERE order_id = $1`, [id])).toBe(1);
  });

  it('tells the customer until when they can approve at the bank (the approval window from the click)', async () => {
    const id = await createOrder();
    const before = Date.now();
    await pay(id);
    const [attempt] = (await getOrder(id)).paymentAttempts;
    const windowMs = new Date(attempt.approvalExpiresAt).getTime() - new Date(attempt.createdAt).getTime();
    expect(windowMs).toBe(config.paymentApprovalWindowSeconds * 1000);
    expect(new Date(attempt.createdAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it('the approval window never runs past the order deadline (Pay clicked near the end of the 10 minutes)', async () => {
    const id = await createOrder();
    await pool.query(`UPDATE orders SET expires_at = now() + interval '30 seconds' WHERE id = $1`, [id]);
    await pay(id);
    const order = await getOrder(id);
    expect(order.paymentAttempts[0].approvalExpiresAt).toBe(order.expiresAt);
  });

  it('a second Pay returns the same bank link and creates nothing', async () => {
    const id = await createOrder();
    const first = await pay(id);
    const second = await pay(id);
    expect(second.status).toBe(200);
    expect(second.body.redirectUrl).toBe(first.body.redirectUrl);
    expect(await count(`SELECT count(*) AS n FROM payment_attempts WHERE order_id = $1`, [id])).toBe(1);
  });

  it('two Pay clicks at the same time create one payment and get the same link', async () => {
    const id = await createOrder();
    const [a, b] = await Promise.all([pay(id), pay(id)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.redirectUrl).toBe(b.body.redirectUrl);
    expect(await count(`SELECT count(*) AS n FROM payment_attempts WHERE order_id = $1`, [id])).toBe(1);
  });

  it('a Pay after the deadline is refused and expires the order on the spot (expiry job not run yet)', async () => {
    const id = await createOrder();
    await makeOverdue(id);
    const res = await pay(id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('order_expired');
    expect((await getOrder(id)).paymentStatus).toBe('expired');
    expect(await stockOf('prd_001')).toBe(4); // released at once
  });

  it('a paid order cannot be paid again', async () => {
    const id = await paidOrder();
    const res = await pay(id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('order_not_payable');
  });
});

// --- Pay vs expiry at the deadline ---------------------------------------------------------

describe('Pay and expiry racing at the deadline', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const abandonedCount = () => count(`SELECT abandoned_orders_count AS n FROM customers WHERE id = 'cus_001'`);
  const attemptsOf = (id: string) => count(`SELECT count(*) AS n FROM payment_attempts WHERE order_id = $1`, [id]);
  const setDeadlineIn = (id: string, ms: number) =>
    pool.query(`UPDATE orders SET expires_at = now() + make_interval(secs => $2) WHERE id = $1`, [id, ms / 1000]);

  it('Pay reaches the order first (just before the deadline): Pay wins, expiry changes nothing', async () => {
    const id = await createOrder();
    const abandonedBefore = await abandonedCount();
    await setDeadlineIn(id, 500);

    // Hold the order's row lock so both sides queue on it, then let go.
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    await blocker.query(`SELECT 1 FROM orders WHERE id = $1 FOR UPDATE`, [id]);
    const payRes = pay(id).then((r) => r); // before the deadline: passes its check, then waits on the lock
    await sleep(800); // the deadline passes while Pay waits
    const expired = expireOrder(id); // the expiry job fires just after the deadline, and waits too
    await sleep(100);
    await blocker.query('COMMIT');
    blocker.release();

    const [res, didExpire] = await Promise.all([payRes, expired]);
    expect(res.status).toBe(201);
    expect(didExpire).toBe(false);
    expect((await getOrder(id)).paymentStatus).toBe('processing');
    expect(await attemptsOf(id)).toBe(1);
    expect(await stockOf('prd_001')).toBe(3); // still reserved for the paying customer
    expect(await abandonedCount()).toBe(abandonedBefore);
  });

  it('expiry commits while Pay waits on the provider: expiry wins, Pay gets 409 and saves no payment', async () => {
    const id = await createOrder();
    const abandonedBefore = await abandonedCount();
    await setDeadlineIn(id, 300);
    config.paymentProviderLatencyMs = 1200; // a slow provider call

    const payRes = pay(id).then((r) => r); // passes its check before the deadline, then calls the provider
    await sleep(600); // the deadline passes during the provider call
    expect(await expireOrder(id)).toBe(true); // the expiry job fires and commits

    const res = await payRes; // Pay's update now finds the order expired
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('order_expired');
    expect((await getOrder(id)).paymentStatus).toBe('expired');
    expect(await attemptsOf(id)).toBe(0);
    expect(await stockOf('prd_001')).toBe(4); // released once
    expect(await abandonedCount()).toBe(abandonedBefore + 1);
  });
});

// --- webhook --------------------------------------------------------------------------------

describe('payment webhook', () => {
  it('rejects a bad signature and changes nothing', async () => {
    const id = await createOrder();
    await pay(id);
    const res = await sendWebhook(succeeded(await latestPaymentId(id)), 'not-a-valid-signature');
    expect(res.status).toBe(401);
    expect((await getOrder(id)).paymentStatus).toBe('processing');
  });

  it('success: order paid and confirmed, completed count +1, one confirmation email queued', async () => {
    const before = await completedCount();
    const id = await paidOrder();
    expect(await getOrder(id)).toMatchObject({
      paymentStatus: 'paid', status: 'confirmed', availableActions: ['refund'],
    });
    expect(await completedCount()).toBe(before + 1);
    expect(await count(`SELECT count(*) AS n FROM email_notifications WHERE order_id = $1 AND status = 'pending'`, [id]))
      .toBe(1);
  });

  it('the same event delivered twice is handled once', async () => {
    const id = await createOrder();
    await pay(id);
    const event = succeeded(await latestPaymentId(id));
    const before = await completedCount();
    expect((await sendWebhook(event)).status).toBe(200);
    expect((await sendWebhook(event)).status).toBe(200); // still 200, or the provider would keep resending
    expect(await completedCount()).toBe(before + 1);
    expect(await count(`SELECT count(*) AS n FROM email_notifications WHERE order_id = $1`, [id])).toBe(1);
  });

  it('failure: the order goes back to pending and the customer can pay again with a new link', async () => {
    const id = await createOrder();
    const first = await pay(id);
    await sendWebhook(failed(await latestPaymentId(id)));
    expect(await getOrder(id)).toMatchObject({ paymentStatus: 'pending', availableActions: ['pay'] });
    const retry = await pay(id);
    expect(retry.status).toBe(201);
    expect(retry.body.redirectUrl).not.toBe(first.body.redirectUrl);
  });
});

// --- approval window and late payments ------------------------------------------------------

describe('approval window and late payments', () => {
  it('at the deadline, the expiry job times out a payment still waiting at the bank and expires the order', async () => {
    const id = await createOrder();
    await pay(id);
    await makeOverdue(id);
    await passApprovalWindow(id); // capped at the deadline, so both pass together
    expect(await timeOutPaymentOfOrder(id)).toBe(true);
    expect(await getOrder(id)).toMatchObject({ paymentStatus: 'expired', status: 'cancelled', availableActions: [] });
    expect(await stockOf('prd_001')).toBe(4);
    expect(await timeOutPaymentOfOrder(id)).toBe(false); // a second run (job retried) changes nothing
  });

  it('an order being paid is never expired; if the payment then times out past the deadline, it expires at once', async () => {
    const id = await createOrder();
    await pay(id);
    await makeOverdue(id); // the 10 minutes passed while the customer was at the bank
    expect(await expireOverdueOrders()).toBe(0); // still processing: not touched

    await passApprovalWindow(id); // ...and the bank window closed without an answer
    expect(await timeOutUnapprovedPayments()).toBe(1);
    expect((await getOrder(id)).paymentStatus).toBe('expired'); // in the same step, no separate expiry needed
    expect(await stockOf('prd_001')).toBe(4);
  });

  it('a payment that fails after the deadline expires the order at once, not back to pending', async () => {
    const before = await count(`SELECT abandoned_orders_count AS n FROM customers WHERE id = 'cus_001'`);
    const id = await createOrder();
    await pay(id);
    await makeOverdue(id); // the 10 minutes passed while the customer was at the bank
    await sendWebhook(failed(await latestPaymentId(id)));
    expect(await getOrder(id)).toMatchObject({ paymentStatus: 'expired', status: 'cancelled' });
    expect(await stockOf('prd_001')).toBe(4); // released now, not at the next sweep
    expect(await count(`SELECT abandoned_orders_count AS n FROM customers WHERE id = 'cus_001'`)).toBe(before + 1);
  });

  it('late success while the order is still pending: accepted as paid', async () => {
    const id = await createOrder();
    await pay(id);
    await passApprovalWindow(id);
    await timeOutUnapprovedPayments(); // attempt timed out, order back to pending (deadline not passed)
    await sendWebhook(succeeded(await latestPaymentId(id)));
    expect((await getOrder(id)).paymentStatus).toBe('paid');
    expect(await refundsOf(id)).toEqual([]);
  });

  it('success arriving after the deadline, before the expiry job ran: the order expires and the money is refunded', async () => {
    const before = await completedCount();
    const id = await createOrder();
    await pay(id);
    await makeOverdue(id); // 10 minutes passed; the order is still 'processing' (no job or sweep yet)
    await sendWebhook(succeeded(await latestPaymentId(id)));

    expect(await getOrder(id)).toMatchObject({ paymentStatus: 'expired', status: 'cancelled' });
    expect(await refundsOf(id)).toMatchObject([{ reason: 'late_payment', status: 'pending' }]);
    expect(await stockOf('prd_001')).toBe(4);
    expect(await completedCount()).toBe(before); // never counted as completed
  });

  it('success after the deadline on an order back in pending (timed-out attempt): expired, refunded', async () => {
    const id = await createOrder();
    await pay(id);
    await passApprovalWindow(id);
    await timeOutUnapprovedPayments(); // back to pending
    await makeOverdue(id);
    await sendWebhook(succeeded(await latestPaymentId(id)));
    expect((await getOrder(id)).paymentStatus).toBe('expired');
    expect(await refundsOf(id)).toMatchObject([{ reason: 'late_payment' }]);
  });

  it('late success after the order expired: refunded automatically, the order stays expired', async () => {
    const id = await createOrder();
    await pay(id);
    await makeOverdue(id);
    await passApprovalWindow(id);
    await timeOutUnapprovedPayments();
    await expireOverdueOrders();

    await sendWebhook(succeeded(await latestPaymentId(id)));
    const [refund] = await refundsOf(id);
    expect(refund).toMatchObject({ reason: 'late_payment', status: 'pending' });
    await processRefund(refund.id);
    expect((await refundsOf(id))[0].status).toBe('succeeded');
    expect((await getOrder(id)).paymentStatus).toBe('expired');
    expect(await stockOf('prd_001')).toBe(4); // released once by the expiry, not again by the refund
  });

  it('a timed-out attempt that succeeds while a newer one is at the bank pays the order; no "continue" is offered', async () => {
    const id = await createOrder();
    await pay(id);
    const firstPayment = await latestPaymentId(id);
    await passApprovalWindow(id);
    await timeOutUnapprovedPayments();
    await pay(id); // a second attempt is now waiting at the bank
    const secondPayment = await latestPaymentId(id);
    await sendWebhook(succeeded(firstPayment)); // the first one's approval arrives late, before the deadline
    expect(await getOrder(id)).toMatchObject({ paymentStatus: 'paid', availableActions: ['refund'] });

    // The second one is closed, so the bank refuses it and the customer can't pay twice.
    const second = await pool.query(`SELECT status, failure_reason FROM payment_attempts WHERE provider_payment_id = $1`,
      [secondPayment]);
    expect(second.rows[0]).toMatchObject({ status: 'cancelled', failure_reason: 'order_already_paid' });
    const decision = await request(app).post(`/api/simulated-bank/payments/${secondPayment}/decision`)
      .send({ decision: 'approve' });
    expect(decision.status).toBe(409);
  });

  it('money for a cancelled attempt (the cancel reached the bank too late) is refunded; the order stays paid', async () => {
    const id = await createOrder();
    await pay(id);
    const firstPayment = await latestPaymentId(id);
    await passApprovalWindow(id);
    await timeOutUnapprovedPayments();
    await pay(id);
    const secondPayment = await latestPaymentId(id);
    await sendWebhook(succeeded(firstPayment)); // pays the order, cancels the second
    await sendWebhook(succeeded(secondPayment)); // the bank took it anyway

    expect(await getOrder(id)).toMatchObject({ paymentStatus: 'paid', availableActions: ['refund'] });
    const refunds = await refundsOf(id);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ reason: 'late_payment' });
  });

  it('late success after a newer attempt paid: the late money is refunded, the order stays paid', async () => {
    const id = await createOrder();
    await pay(id);
    const firstPayment = await latestPaymentId(id);
    await passApprovalWindow(id);
    await timeOutUnapprovedPayments();
    await pay(id); // the customer tries again...
    await sendWebhook(succeeded(await latestPaymentId(id))); // ...and pays
    await sendWebhook(succeeded(firstPayment)); // then the first payment goes through too: paid twice

    expect(await getOrder(id)).toMatchObject({ paymentStatus: 'paid', availableActions: ['refund'] });
    const refunds = await refundsOf(id);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ reason: 'late_payment' });

    // The customer can still refund the order itself, and it returns the payment that paid it.
    expect((await request(app).post(`/api/orders/${id}/refund`)).status).toBe(202);
    const { rows } = await pool.query(
      `SELECT a.provider_payment_id FROM refunds r JOIN payment_attempts a ON a.id = r.payment_attempt_id
        WHERE r.order_id = $1 AND r.reason = 'customer_request'`,
      [id],
    );
    expect(rows[0].provider_payment_id).not.toBe(firstPayment);
  });
});

// --- confirmation email ---------------------------------------------------------------------

describe('confirmation email', () => {
  async function notificationOf(orderId: string) {
    const { rows } = await pool.query(`SELECT id, status, attempts FROM email_notifications WHERE order_id = $1`, [orderId]);
    return rows[0];
  }

  it('sends the full breakdown', async () => {
    const send = vi.spyOn(console, 'log').mockImplementation(() => {});
    const id = await paidOrder();
    await deliverConfirmation((await notificationOf(id)).id);
    const text = send.mock.calls.map((c) => String(c[0])).join('\n');
    expect(text).toContain('Oak Dining Table');
    expect(text).toContain('Discount (SOFA20): -£99.80');
    expect(text).toContain('VAT (20%, GB): £91.84');
    expect(text).toContain('Total paid: £551.02');
    expect((await notificationOf(id)).status).toBe('sent');
  });

  it('a failing email provider never changes the paid order, and the email is retried', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const id = await paidOrder();
    const n = await notificationOf(id);

    config.emailFailureRate = 1;
    await expect(deliverConfirmation(n.id)).rejects.toThrow(); // throwing => pg-boss retries
    expect(await notificationOf(id)).toMatchObject({ status: 'pending', attempts: 1 });
    expect((await getOrder(id)).paymentStatus).toBe('paid');

    config.emailFailureRate = 0;
    await deliverConfirmation(n.id); // the retry
    expect(await notificationOf(id)).toMatchObject({ status: 'sent', attempts: 2 });
  });

  it('the sweeper re-queues an email that was tried but whose job is gone (e.g. the worker died mid-send)', async () => {
    const id = await paidOrder();
    const n = await notificationOf(id);
    await pool.query(`DELETE FROM pgboss.job WHERE name = 'send-order-confirmation' AND data->>'notificationId' = $1`, [n.id]);
    await pool.query(`UPDATE email_notifications SET attempts = 2, created_at = now() - interval '61 minutes' WHERE id = $1`, [n.id]);

    expect(await requeueStuckEmails()).toBe(1);
    expect(await requeueStuckEmails()).toBe(0); // the job is queued now: nothing new, nothing counted
  });

  it('after the last retry the email is marked failed for follow-up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = await paidOrder();
    const n = await notificationOf(id);
    await pool.query(`UPDATE email_notifications SET attempts = 8 WHERE id = $1`, [n.id]);
    config.emailFailureRate = 1;
    await deliverConfirmation(n.id); // 9th attempt fails: gives up instead of throwing
    expect((await notificationOf(id)).status).toBe('failed');
  });
});

// --- simulated bank --------------------------------------------------------------------------

describe('simulated bank: its rules are checked on the server, not only by the page', () => {
  // A real HTTP server, so the simulated provider's webhook really reaches the app a second later.
  let server: ReturnType<typeof app.listen>;
  const originalUrl = config.publicApiUrl;
  beforeAll(async () => {
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    config.publicApiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    config.publicApiUrl = originalUrl;
    await new Promise((resolve) => server.close(resolve));
  });

  const decide = (providerPaymentId: string, decision: 'approve' | 'decline') =>
    request(app).post(`/api/simulated-bank/payments/${providerPaymentId}/decision`).send({ decision });

  it('answers a payment request once: Decline then Approve (e.g. a second tab) is refused', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const id = await createOrder();
    await pay(id);
    const paymentId = await latestPaymentId(id);

    expect((await decide(paymentId, 'decline')).status).toBe(202);
    const second = await decide(paymentId, 'approve'); // within the second before the webhook arrives
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('payment_closed');

    await new Promise((r) => setTimeout(r, 1500)); // the decline webhook arrives
    expect((await getOrder(id)).paymentStatus).toBe('pending');
    expect((await decide(paymentId, 'approve')).status).toBe(409); // still refused afterwards
  });

  it('refuses a decision after the approval window closed', async () => {
    const id = await createOrder();
    await pay(id);
    await passApprovalWindow(id);
    expect((await decide(await latestPaymentId(id), 'approve')).status).toBe(409);
  });

  it('refuses an unknown payment', async () => {
    expect((await decide('sim_pay_unknown', 'approve')).status).toBe(404);
  });
});

// --- refunds --------------------------------------------------------------------------------

describe('refunds', () => {
  const refund = (orderId: string) => request(app).post(`/api/orders/${orderId}/refund`);

  it('only paid orders can be refunded', async () => {
    const id = await createOrder();
    const res = await refund(id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('order_not_refundable');
  });

  it('paid -> refund_pending -> worker -> refunded and restocked; a second click changes nothing', async () => {
    const id = await paidOrder();
    expect(await stockOf('prd_001')).toBe(3);
    expect((await refund(id)).status).toBe(202);
    expect((await getOrder(id)).paymentStatus).toBe('refund_pending');
    expect((await refund(id)).status).toBe(202); // "already requested"

    const refunds = await refundsOf(id);
    expect(refunds).toHaveLength(1);
    await processRefund(refunds[0].id);
    expect(await getOrder(id)).toMatchObject({ paymentStatus: 'refunded', status: 'refunded', availableActions: [] });
    expect(await stockOf('prd_001')).toBe(4);
    expect((await refund(id)).status).toBe(202); // still "already requested", still one refund
    expect(await refundsOf(id)).toHaveLength(1);
  });

  it('a provider failure is retried, and the order stays refund_pending until it succeeds', async () => {
    const id = await paidOrder();
    await refund(id);
    const [{ id: refundId }] = await refundsOf(id);

    config.refundFailureRate = 1;
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.1); // fails before refunding
    await expect(processRefund(refundId)).rejects.toThrow('nothing refunded');
    expect((await refundsOf(id))[0]).toMatchObject({ status: 'pending', attempts: 1 });
    expect((await getOrder(id)).paymentStatus).toBe('refund_pending');

    config.refundFailureRate = 0;
    await processRefund(refundId);
    expect((await getOrder(id)).paymentStatus).toBe('refunded');
  });

  it('provider refunded but the response was lost: the retry does not refund twice', async () => {
    const id = await paidOrder();
    await refund(id);
    const [{ id: refundId }] = await refundsOf(id);
    const providerPaymentId = await latestPaymentId(id);

    config.refundFailureRate = 1;
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.9).mockReturnValueOnce(0.1); // refund made, then "timeout"
    await expect(processRefund(refundId)).rejects.toThrow('response lost');
    expect(simulatedRefundCount(providerPaymentId)).toBe(1);

    config.refundFailureRate = 0;
    await processRefund(refundId); // the retry sends the same idempotency key
    expect(simulatedRefundCount(providerPaymentId)).toBe(1); // still one refund at the provider
    expect((await getOrder(id)).paymentStatus).toBe('refunded');
  });

  it('still failing after the last retry: refund failed, order stays refund_pending', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = await paidOrder();
    await refund(id);
    const [{ id: refundId }] = await refundsOf(id);
    await pool.query(`UPDATE refunds SET attempts = $2 WHERE id = $1`, [refundId, REFUND_RETRY_LIMIT]);

    config.refundFailureRate = 1;
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.1);
    await processRefund(refundId); // the last attempt fails: gives up instead of throwing
    expect((await refundsOf(id))[0].status).toBe('failed');
    expect((await getOrder(id)).paymentStatus).toBe('refund_pending'); // the customer is still owed the money
  });

  it('enqueuing the same refund twice creates one job', async () => {
    const id = await paidOrder();
    await refund(id); // enqueues the job once
    const [{ id: refundId }] = await refundsOf(id);
    await enqueueRefund(refundId); // e.g. the sweeper and a retry both try to queue it
    await enqueueRefund(refundId);
    expect(await count(`SELECT count(*) AS n FROM pgboss.job WHERE name = 'process-refund' AND data->>'refundId' = $1`,
      [refundId])).toBe(1);
  });

  it('the sweeper re-enqueues a pending refund whose job went missing', async () => {
    const id = await paidOrder();
    await refund(id);
    const [{ id: refundId }] = await refundsOf(id);
    await pool.query(`DELETE FROM pgboss.job WHERE name = 'process-refund' AND data->>'refundId' = $1`, [refundId]);
    await pool.query(`UPDATE refunds SET created_at = now() - interval '3 minutes' WHERE id = $1`, [refundId]);

    expect(await requeueStuckRefunds()).toBe(1);
    expect(await count(`SELECT count(*) AS n FROM pgboss.job WHERE name = 'process-refund' AND data->>'refundId' = $1`,
      [refundId])).toBe(1);
  });
});
