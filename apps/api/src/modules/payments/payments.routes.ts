import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { DomainError } from '../../domain/errors.js';
import { simulateBankDecision, type PaymentWebhookEvent } from './payment.provider.js';
import { assertBankCanDecide, handlePaymentWebhook } from './payments.service.js';
import { verifyWebhook } from './webhook-signature.js';

const webhookEventSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['payment.succeeded', 'payment.failed']),
  data: z.object({ providerPaymentId: z.string().min(1), reason: z.string().optional() }),
});

/** Incoming webhooks from the payment provider. */
export const webhooksRouter = Router();

webhooksRouter.post('/payments', async (req, res) => {
  const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;
  if (!rawBody || !verifyWebhook(rawBody, req.header('X-Signature'), config.webhookSecret)) {
    throw new DomainError('invalid_signature', 'Webhook signature is invalid', 401);
  }
  await handlePaymentWebhook(webhookEventSchema.parse(req.body) as PaymentWebhookEvent);
  res.json({ received: true });
});

/** LOCAL ONLY: the "bank" part of the simulated provider. Would not exist in production. */
export const simulatedBankRouter = Router();

const decisionSchema = z.object({ decision: z.enum(['approve', 'decline']) });

simulatedBankRouter.post('/payments/:providerPaymentId/decision', async (req, res) => {
  const { decision } = decisionSchema.parse(req.body);
  const { providerPaymentId } = req.params;
  await assertBankCanDecide(providerPaymentId); // 404 unknown, 409 expired or already answered
  if (!simulateBankDecision(providerPaymentId, decision)) {
    throw new DomainError('payment_closed', 'This payment request has expired or was already answered', 409);
  }
  res.status(202).json({ accepted: true }); // result arrives later, by webhook
});
