export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://fena:fena@localhost:5434/fena_orders',
  port: Number(process.env.PORT ?? 3000),
  /** Requirement 7.2: unpaid orders expire 10 minutes after creation. */
  orderPaymentTtlSeconds: Number(process.env.ORDER_PAYMENT_TTL_SECONDS ?? 600),
  /** Probability (0..1) that the simulated email provider fails, to exercise retries. */
  emailFailureRate: Number(process.env.EMAIL_FAILURE_RATE ?? 0.3),
  /**
   * How long the customer has to approve a payment at their bank before the attempt times out.
   * Never past the order's own deadline: an attempt started at 9:59 has 1 second (see startPayment).
   */
  paymentApprovalWindowSeconds: Number(process.env.PAYMENT_APPROVAL_WINDOW_SECONDS ?? 300),
  /** Shared secret used to sign and verify payment-provider webhooks (HMAC-SHA256). */
  webhookSecret: process.env.WEBHOOK_SECRET ?? 'dev-only-webhook-secret',
  /** Where the simulated provider sends webhooks, and where the simulated bank page lives. */
  publicApiUrl: process.env.PUBLIC_API_URL ?? 'http://localhost:3000',
  webUrl: process.env.WEB_URL ?? 'http://localhost:5173',
  /** How long the simulated provider takes to create a payment, like a real network call. */
  paymentProviderLatencyMs: Number(process.env.PAYMENT_PROVIDER_LATENCY_MS ?? 200),
  /** Probability (0..1) that the simulated provider fails a refund call, to exercise retries. */
  refundFailureRate: Number(process.env.REFUND_FAILURE_RATE ?? 0.3),
};
