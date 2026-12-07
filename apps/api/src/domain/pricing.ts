/**
 * Pure pricing logic: no DB, no I/O, so it is easy to unit test.
 * All amounts are integer minor units (pennies / cents). Rounding is half up, once per step:
 * once per discounted line, and once for the VAT on the whole order.
 */
import { DomainError } from './errors.js';
import type { Currency, Customer, DiscountCoupon, OrderLineInput, OrderQuote, PricedLine, Product } from './types.js';
import { applyBps, STANDARD_VAT_BPS } from './vat.js';

/** Most distinct lines one request may send (checked by the request schema). */
export const MAX_ORDER_LINES = 50;
/** Most units of one product per order, checked per request line and again after merging duplicates. */
export const MAX_QUANTITY_PER_PRODUCT = 1000;

export interface QuoteInput {
  customer: Customer;
  products: Product[]; // the products referenced by `lines` (unknown ids are rejected)
  lines: OrderLineInput[];
  couponCode?: string;
}

/** The product's price (excl. VAT) in the given currency, or undefined if it isn't sold in it. */
export function priceIn(product: Product, currency: Currency): number | undefined {
  return currency === 'GBP' ? product.priceList.gbpMinor : product.priceList.eurMinor;
}

/**
 * Finds a coupon this customer can use. Unknown codes and other customers' codes get the same
 * answer, so the API doesn't reveal which codes exist.
 */
export function findEligibleCoupon(
  customer: Customer,
  code: string,
): { ok: true; coupon: DiscountCoupon } | { ok: false; error: DomainError } {
  const wanted = code.trim().toUpperCase();
  const coupon = customer.discountCoupons.find((c) => c.code.toUpperCase() === wanted);
  if (!coupon) return { ok: false, error: new DomainError('coupon_not_found', `Coupon ${code} is not valid`) };
  if (coupon.expired) return { ok: false, error: new DomainError('coupon_expired', `Coupon ${code} has expired`) };
  return { ok: true, coupon };
}

/** Same product listed twice -> one line with the quantities added up. */
function mergeLines(lines: OrderLineInput[]): OrderLineInput[] {
  const byProduct = new Map<string, OrderLineInput>();
  for (const { productId, quantity } of lines) {
    const existing = byProduct.get(productId);
    if (existing) existing.quantity += quantity;
    else byProduct.set(productId, { productId, quantity }); // a new object, so the caller's input isn't changed
  }
  return [...byProduct.values()];
}

/** Builds the full price breakdown for an order, or throws a DomainError explaining why it can't be created. */
export function quoteOrder({ customer, products, lines, couponCode }: QuoteInput): OrderQuote {
  if (lines.length === 0) throw new DomainError('empty_order', 'An order needs at least one product');
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new DomainError('invalid_quantity', 'Quantities must be whole numbers greater than zero');
    }
  }

  // Currency comes from the customer, VAT from the delivery country. They can differ (IE customer paying GBP).
  const currency = customer.orderCurrency;
  const deliveryCountry = customer.deliveryCountry;
  const productById = new Map(products.map((p) => [p.id, p]));

  let coupon: DiscountCoupon | null = null;
  if (couponCode) {
    const result = findEligibleCoupon(customer, couponCode);
    if (!result.ok) throw result.error;
    coupon = result.coupon;
  }
  // Percentage -> basis points, so 12.5% becomes 1250 and the maths stays in integers.
  const couponBps = coupon ? Math.round(coupon.discountPercentage * 100) : 0;

  let couponMatchedALine = false;
  const pricedLines: PricedLine[] = mergeLines(lines).map(({ productId, quantity }) => {
    const product = productById.get(productId);
    if (!product) throw new DomainError('product_not_found', `Product ${productId} does not exist`);
    // After merging: 2 lines of 600 are within the per-line limit but add up to 1200.
    if (quantity > MAX_QUANTITY_PER_PRODUCT) {
      throw new DomainError(
        'quantity_too_large',
        `You can order at most ${MAX_QUANTITY_PER_PRODUCT} of ${product.name}`,
      );
    }

    const unitPriceMinor = priceIn(product, currency);
    if (unitPriceMinor === undefined) {
      throw new DomainError('product_unavailable', `${product.name} is not available in ${currency}`);
    }
    if (!product.allowSellingWhenOutOfStock && quantity > product.inStock) {
      throw new DomainError(
        'insufficient_stock',
        `Only ${Math.max(product.inStock, 0)} of ${product.name} left in stock`,
        409,
      );
    }

    const subtotal = unitPriceMinor * quantity;
    // A coupon without a category applies to everything; otherwise only to matching products.
    const eligible = coupon !== null && (coupon.category === null || coupon.category === product.category);
    if (eligible) couponMatchedALine = true;
    const discountMinor = eligible ? applyBps(subtotal, couponBps) : 0;

    return {
      productId,
      productName: product.name,
      productCategory: product.category,
      quantity,
      unitPriceMinor,
      discountMinor,
      lineTotalMinor: subtotal - discountMinor,
    };
  });

  // Checked by category match, not by amount: a tiny discount can round to 0 but still applies.
  if (coupon && !couponMatchedALine) {
    throw new DomainError('coupon_not_applicable', `Coupon ${coupon.code} does not apply to any product in this order`);
  }

  const subtotalMinor = pricedLines.reduce((sum, l) => sum + l.unitPriceMinor * l.quantity, 0);
  const discountMinor = pricedLines.reduce((sum, l) => sum + l.discountMinor, 0);
  const netMinor = subtotalMinor - discountMinor;
  const vatRateBps = STANDARD_VAT_BPS[deliveryCountry];
  // VAT once on the order's net amount (after discount), not per line, so pennies don't drift.
  const vatMinor = applyBps(netMinor, vatRateBps);

  return {
    currency,
    deliveryCountry,
    lines: pricedLines,
    subtotalMinor,
    discountMinor,
    vatRateBps,
    vatMinor,
    totalMinor: netMinor + vatMinor,
    coupon,
  };
}
