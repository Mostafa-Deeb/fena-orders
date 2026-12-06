/**
 * Simulated email provider. Fails randomly (EMAIL_FAILURE_RATE) so retries can be demonstrated.
 * Production: swap for SES / SendGrid / Postmark behind the same function signature.
 */
import { config } from '../../config.js';

export interface Email { to: string; subject: string; text: string }

export async function sendEmail(email: Email): Promise<void> {
  await new Promise((r) => setTimeout(r, 200)); // network latency
  if (Math.random() < config.emailFailureRate) {
    throw new Error('Simulated temporary email provider failure (503)');
  }
  console.log(`[email] -> ${email.to}: ${email.subject}\n${email.text}`);
}
