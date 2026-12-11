/** Queue names and payloads: the contract between API (producer) and worker (consumer). */
export const Jobs = {
  /** Delayed job, scheduled at order creation to fire when the payment window closes. */
  ExpireOrder: 'expire-order',
  /** Send one confirmation email (retried with backoff by pg-boss). */
  SendOrderConfirmation: 'send-order-confirmation',
  /** Call the payment provider to refund one order (retried with backoff by pg-boss). */
  ProcessRefund: 'process-refund',
  /** Cron safety net: expires overdue orders, times out unapproved payments, re-enqueues stuck emails and refunds. */
  Sweep: 'sweep',
} as const;

export interface ExpireOrderPayload { orderId: string }
export interface SendOrderConfirmationPayload { notificationId: string }
export interface ProcessRefundPayload { refundId: string }
