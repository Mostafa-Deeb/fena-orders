/**
 * Simulated payment provider (stands in for an open banking provider).
 *
 * Real flow, mirrored here:
 *   1. createPayment() -> provider returns an id and a redirect URL to the customer's bank.
 *   2. The customer approves or declines at the bank (here: the React "simulated bank" page).
 *   3. The provider sends the result to our webhook, signed with a shared secret.
 * The browser never tells us whether a payment succeeded; only a signed webhook does.
 */
import { randomUUID } from 'node:crypto';
import { config } from '../../config.js';
import { signWebhook } from './webhook-signature.js';

export interface PaymentWebhookEvent {
  id: string; // provider event id, used to ignore repeats
  type: 'payment.succeeded' | 'payment.failed';
  data: { providerPaymentId: string; reason?: string };
}

export async function createPayment(orderId: string, _amountMinor: number) {
  await new Promise((r) => setTimeout(r, config.paymentProviderLatencyMs)); // network call to the provider
  const providerPaymentId = `sim_pay_${randomUUID()}`;
  const redirectUrl = `${config.webUrl}/bank/${providerPaymentId}?orderId=${orderId}`;
  return { providerPaymentId, redirectUrl };
}

// Payment requests the bank has already answered. The webhook takes a second to arrive, so the database
// still says 'processing' in that second; this stops a second click (another tab) from also being sent.
// In memory, like the rest of this simulation: a real bank keeps this on its side.
const decided = new Set<string>();

/**
 * Called by the simulated bank page when the customer clicks Approve / Decline.
 * Sends the webhook after a short delay, like a real provider, without blocking the caller.
 * Returns false if this payment request was already answered.
 */
export function simulateBankDecision(providerPaymentId: string, decision: 'approve' | 'decline'): boolean {
  if (decided.has(providerPaymentId)) return false;
  decided.add(providerPaymentId);
  const event: PaymentWebhookEvent = {
    id: `sim_evt_${randomUUID()}`,
    type: decision === 'approve' ? 'payment.succeeded' : 'payment.failed',
    data: { providerPaymentId, ...(decision === 'decline' ? { reason: 'declined_by_customer' } : {}) },
  };
  setTimeout(() => void sendWebhook(event), 1000);
  return true;
}

async function sendWebhook(event: PaymentWebhookEvent) {
  const body = JSON.stringify(event);
  try {
    const res = await fetch(`${config.publicApiUrl}/api/webhooks/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Signature': signWebhook(body, config.webhookSecret) },
      body,
    });
    console.log(`[sim-provider] webhook ${event.type} -> ${res.status}`);
  } catch (err) {
    // A real provider retries for hours. Kept simple here; see docs/production-readiness.md.
    console.error('[sim-provider] webhook delivery failed', err);
  }
}

// Refunds already made, by idempotency key. A real provider stores these durably; here they live in the
// worker's memory, so a worker restart forgets them (simulation only).
const refundsByKey = new Map<string, { providerRefundId: string; providerPaymentId: string }>();

/**
 * Refund call made by the worker. `idempotencyKey` (our refund id) makes retries safe: the same key returns
 * the refund already made instead of sending the money again, like real providers.
 * It fails randomly in two ways, so retries can be demonstrated:
 *  - before refunding (nothing happened, a retry is simply needed)
 *  - AFTER refunding, with the response lost (a timeout). This is the dangerous case: without the
 *    idempotency key, the retry would refund the customer a second time.
 */
export async function refund(providerPaymentId: string, _amountMinor: number, idempotencyKey: string) {
  await new Promise((r) => setTimeout(r, 300));
  const existing = refundsByKey.get(idempotencyKey);
  if (existing) return { providerRefundId: existing.providerRefundId };

  if (Math.random() < config.refundFailureRate / 2) throw new Error('simulated provider error (nothing refunded)');
  const made = { providerRefundId: `sim_ref_${randomUUID()}`, providerPaymentId };
  refundsByKey.set(idempotencyKey, made);
  if (Math.random() < config.refundFailureRate / 2) throw new Error('simulated timeout (refund made, response lost)');
  return { providerRefundId: made.providerRefundId };
}

/** Test helper: how many refunds the simulated provider has made for one payment. */
export function simulatedRefundCount(providerPaymentId: string): number {
  return [...refundsByKey.values()].filter((r) => r.providerPaymentId === providerPaymentId).length;
}
