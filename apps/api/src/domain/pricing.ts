/**
 * Pure pricing logic: no DB, no I/O, so it is trivially unit-testable.
 * Everything is integer minor units; rounding happens in exactly one place per step.
 */
import type { Customer, DiscountCoupon, OrderLineInput, OrderQuote, Product } from './types.js';
import { notImplemented } from './errors.js';

export interface QuoteInput {
  customer: Customer;
  products: Product[];         // products referenced by `lines`
  lines: OrderLineInput[];
  couponCode?: string;
}

/**
 * Build the full price breakdown for an order.
 *
 * TODO (implement + cover in test/pricing.test.ts):
 *  1. Reject empty orders, non-positive / non-integer quantities, duplicate product ids (or merge them).
 *  2. Currency = customer.orderCurrency; country = customer.deliveryCountry.
 *     -> Product must have a price in that currency, otherwise it is not purchasable.
 *  3. Stock: quantity <= inStock unless allowSellingWhenOutOfStock.
 *  4. Coupon (optional): must belong to this customer, not expired.
 *     category === null  -> applies to every line
 *     category === 'x'   -> applies only to lines whose product.category === 'x'
 *     (decide: reject or ignore a coupon that matches no line?)
 *  5. Discount per eligible line = round(lineSubtotal * pct / 100).
 *  6. VAT on the discounted net amount, standard rate of delivery country (vat.ts).
 *  7. total = subtotal - discount + vat.
 */
export function quoteOrder(_input: QuoteInput): OrderQuote {
  throw notImplemented('quoteOrder');
}

/** Returns the coupon if it can be used by this customer, otherwise a reason. */
export function findEligibleCoupon(
  _customer: Customer,
  _code: string,
): { ok: true; coupon: DiscountCoupon } | { ok: false; reason: string } {
  throw notImplemented('findEligibleCoupon');
}
