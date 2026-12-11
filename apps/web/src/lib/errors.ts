import { ApiError } from '../api';

/**
 * API error codes -> sentences for the customer. Codes not listed here use the API's own message, which is
 * already written for customers and names the product (insufficient_stock: "Only 2 of Oak Table left in
 * stock", product_unavailable, quantity_too_large). A new code still shows something readable, never a crash.
 */
const MESSAGES: Record<string, string> = {
  customer_not_found: 'We could not find a customer with this email address.',
  coupon_not_found: 'This coupon code is not valid for your account.',
  coupon_expired: 'This coupon has expired.',
  coupon_not_applicable: 'This coupon does not apply to any item in your cart.',
  empty_order: 'Your cart is empty.',
  order_expired: 'This order expired because it was not paid within 10 minutes. Please place a new order.',
  order_not_payable: 'This order cannot be paid right now.',
  payment_closed: 'This payment request has expired or was already answered. Go back to the shop to try again.',
  order_not_refundable: 'This order cannot be refunded.',
  price_changed: 'Prices changed since you reviewed your order. Please check the updated total and place it again.',
  idempotency_key_reused: 'Something went wrong placing your order. Please review it again.',
  validation_error: 'Some details are not valid. Please check the form.',
  network_error: 'Could not reach the server. Check your connection and try again.',
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return MESSAGES[err.code] ?? err.message;
  return 'Something went wrong. Please try again.';
}

/** The API error code, if this is one ('insufficient_stock', ...). */
export function errorCode(err: unknown): string | undefined {
  return err instanceof ApiError ? err.code : undefined;
}
