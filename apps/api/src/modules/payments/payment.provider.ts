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
  const providerPaymentId = `sim_pay_${randomUUID()}`;
  const redirectUrl = `${config.webUrl}/bank/${providerPaymentId}?orderId=${orderId}`;
  return { providerPaymentId, redirectUrl };
}

/**
 * Called by the simulated bank page when the customer clicks Approve / Decline.
 * Sends the webhook after a short delay, like a real provider, without blocking the caller.
 */
export function simulateBankDecision(providerPaymentId: string, decision: 'approve' | 'decline') {
  const event: PaymentWebhookEvent = {
    id: `sim_evt_${randomUUID()}`,
    type: decision === 'approve' ? 'payment.succeeded' : 'payment.failed',
    data: { providerPaymentId, ...(decision === 'decline' ? { reason: 'declined_by_customer' } : {}) },
  };
  setTimeout(() => void sendWebhook(event), 1000);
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

/** Refund call made by the worker. Fails randomly so the retries can be demonstrated. */
export async function refund(providerPaymentId: string, _amountMinor: number) {
  await new Promise((r) => setTimeout(r, 300));
  if (Math.random() < config.refundFailureRate) throw new Error('simulated provider timeout');
  return { providerRefundId: `sim_ref_${providerPaymentId.slice(8, 16)}_${Date.now()}` };
}
