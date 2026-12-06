/** HMAC-SHA256 webhook signatures: proves a webhook really came from the provider. */
import { createHmac, timingSafeEqual } from 'node:crypto';

export function signWebhook(rawBody: string | Buffer, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function verifyWebhook(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const expected = Buffer.from(signWebhook(rawBody, secret), 'hex');
  const given = Buffer.from(signature, 'hex');
  // Constant-time compare, so the signature can't be guessed byte by byte from response timings.
  return expected.length === given.length && timingSafeEqual(expected, given);
}
