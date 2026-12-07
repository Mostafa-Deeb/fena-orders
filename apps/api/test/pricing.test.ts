/**
 * Unit tests for the pure pricing logic. No DB needed.
 * Fixtures mirror the seed data so the numbers can be checked by hand (worked examples in the comments).
 */
import { describe, expect, it } from 'vitest';
import { DomainError } from '../src/domain/errors.js';
import { findEligibleCoupon, MAX_QUANTITY_PER_PRODUCT, quoteOrder } from '../src/domain/pricing.js';
import type { Customer, Product } from '../src/domain/types.js';
import { applyBps, STANDARD_VAT_BPS } from '../src/domain/vat.js';

// --- fixtures -------------------------------------------------------------------------------

const olivia: Customer = {
  id: 'cus_001', name: 'Olivia Brown', email: 'olivia@example.com',
  deliveryCountry: 'GB', orderCurrency: 'GBP', completedOrdersCount: 3, abandonedOrdersCount: 1,
  discountCoupons: [
    { code: 'WELCOME10', expired: false, discountPercentage: 10, category: null },
    { code: 'SOFA20', expired: false, discountPercentage: 20, category: 'furniture' },
    { code: 'OLD15', expired: true, discountPercentage: 15, category: null },
  ],
};
const sean: Customer = {
  id: 'cus_002', name: 'Sean Murphy', email: 'sean@example.ie',
  deliveryCountry: 'IE', orderCurrency: 'EUR', completedOrdersCount: 0, abandonedOrdersCount: 0,
  discountCoupons: [{ code: 'TECH5', expired: false, discountPercentage: 5, category: 'electronics' }],
};
const aoife: Customer = {
  id: 'cus_003', name: 'Aoife Kelly', email: 'aoife@example.ie',
  deliveryCountry: 'IE', orderCurrency: 'GBP', completedOrdersCount: 1, abandonedOrdersCount: 2,
  discountCoupons: [],
};

const table: Product = {
  id: 'prd_001', name: 'Oak Dining Table', shortDescription: '', inStock: 4,
  allowSellingWhenOutOfStock: false, category: 'furniture', priceList: { gbpMinor: 49900, eurMinor: 57900 },
};
const headphones: Product = {
  id: 'prd_002', name: 'Noise-Cancelling Headphones', shortDescription: '', inStock: 0,
  allowSellingWhenOutOfStock: true, category: 'electronics', priceList: { gbpMinor: 19999, eurMinor: 22999 },
};
const lamp: Product = {
  id: 'prd_003', name: 'Desk Lamp', shortDescription: '', inStock: 25,
  allowSellingWhenOutOfStock: false, category: null, priceList: { gbpMinor: 2999 },
};
const monitor: Product = {
  id: 'prd_004', name: '4K Monitor', shortDescription: '', inStock: 0,
  allowSellingWhenOutOfStock: false, category: 'electronics', priceList: { gbpMinor: 32900, eurMinor: 37900 },
};
const armchair: Product = {
  id: 'prd_005', name: 'Linen Armchair', shortDescription: '', inStock: 2,
  allowSellingWhenOutOfStock: false, category: 'furniture', priceList: { eurMinor: 34900 },
};
const products = [table, headphones, lamp, monitor, armchair];

/** Runs fn and returns the DomainError code it threw (fails the test if it didn't throw one). */
function errorCode(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof DomainError) return err.code;
    throw err;
  }
  throw new Error('expected a DomainError');
}

// --- tests ----------------------------------------------------------------------------------

describe('vat', () => {
  it('uses standard rates for GB and IE', () => {
    expect(STANDARD_VAT_BPS.GB).toBe(2000);
    expect(STANDARD_VAT_BPS.IE).toBe(2300);
  });

  it('rounds half up in minor units', () => {
    expect(applyBps(1000, 2000)).toBe(200);
    expect(applyBps(2999, 2300)).toBe(690); // 689.77 -> 690
    expect(applyBps(5, 1000)).toBe(1); // 0.5 -> 1
  });
});

describe('quoteOrder: totals', () => {
  it('GB/GBP with a category coupon: discount only on matching lines, 20% VAT after discount', () => {
    // Table 499.00 x1 (furniture) + lamp 29.99 x2 = 558.98; SOFA20 -> 99.80 off the table only
    // net 459.18; VAT 20% = 91.836 -> 91.84; total 551.02
    const q = quoteOrder({
      customer: olivia, products, couponCode: 'SOFA20',
      lines: [{ productId: 'prd_001', quantity: 1 }, { productId: 'prd_003', quantity: 2 }],
    });
    expect(q.currency).toBe('GBP');
    expect(q.subtotalMinor).toBe(55898);
    expect(q.discountMinor).toBe(9980);
    expect(q.lines.find((l) => l.productId === 'prd_003')?.discountMinor).toBe(0);
    expect(q.vatRateBps).toBe(2000);
    expect(q.vatMinor).toBe(9184);
    expect(q.totalMinor).toBe(55102);
  });

  it('IE/EUR with 23% VAT, selling an out-of-stock product that allows it', () => {
    // Headphones 229.99; TECH5 = 11.4995 -> 11.50; net 218.49; VAT 23% = 50.2527 -> 50.25; total 268.74
    const q = quoteOrder({
      customer: sean, products, couponCode: 'TECH5',
      lines: [{ productId: 'prd_002', quantity: 1 }],
    });
    expect(q.currency).toBe('EUR');
    expect(q.discountMinor).toBe(1150);
    expect(q.vatMinor).toBe(5025);
    expect(q.totalMinor).toBe(26874);
  });

  it('uses the customer currency and the delivery-country VAT even when they differ (IE customer paying GBP)', () => {
    // Lamp 29.99 GBP; Irish VAT 23% = 6.8977 -> 6.90; total 36.89
    const q = quoteOrder({ customer: aoife, products, lines: [{ productId: 'prd_003', quantity: 1 }] });
    expect(q.currency).toBe('GBP');
    expect(q.vatRateBps).toBe(2300);
    expect(q.vatMinor).toBe(690);
    expect(q.totalMinor).toBe(3689);
  });

  it('applies a coupon without a category to every line', () => {
    // WELCOME10: table 49.90 off + lamp 3.00 off (2.999 -> 3.00)
    const q = quoteOrder({
      customer: olivia, products, couponCode: 'WELCOME10',
      lines: [{ productId: 'prd_001', quantity: 1 }, { productId: 'prd_003', quantity: 1 }],
    });
    expect(q.lines.map((l) => l.discountMinor)).toEqual([4990, 300]);
    expect(q.discountMinor).toBe(5290);
  });

  it('accepts coupon codes regardless of case and surrounding spaces', () => {
    const q = quoteOrder({
      customer: olivia, products, couponCode: ' sofa20 ',
      lines: [{ productId: 'prd_001', quantity: 1 }],
    });
    expect(q.coupon?.code).toBe('SOFA20');
  });

  it('merges the same product listed twice into one line', () => {
    const q = quoteOrder({
      customer: olivia, products,
      lines: [{ productId: 'prd_003', quantity: 1 }, { productId: 'prd_003', quantity: 2 }],
    });
    expect(q.lines).toHaveLength(1);
    expect(q.lines[0]?.quantity).toBe(3);
  });
});

describe('quoteOrder: rejections', () => {
  it('rejects an empty order and non-positive or fractional quantities', () => {
    expect(errorCode(() => quoteOrder({ customer: olivia, products, lines: [] }))).toBe('empty_order');
    for (const quantity of [0, -1, 1.5]) {
      expect(errorCode(() => quoteOrder({ customer: olivia, products, lines: [{ productId: 'prd_003', quantity }] })))
        .toBe('invalid_quantity');
    }
  });

  it('rejects an unknown product', () => {
    expect(errorCode(() => quoteOrder({ customer: olivia, products, lines: [{ productId: 'nope', quantity: 1 }] })))
      .toBe('product_not_found');
  });

  it('rejects a product with no price in the order currency', () => {
    // The armchair is only priced in EUR; Olivia pays in GBP.
    expect(errorCode(() => quoteOrder({ customer: olivia, products, lines: [{ productId: 'prd_005', quantity: 1 }] })))
      .toBe('product_unavailable');
  });

  it('rejects quantity above stock when selling out of stock is not allowed', () => {
    expect(errorCode(() => quoteOrder({ customer: olivia, products, lines: [{ productId: 'prd_004', quantity: 1 }] })))
      .toBe('insufficient_stock');
    expect(errorCode(() => quoteOrder({ customer: olivia, products, lines: [{ productId: 'prd_001', quantity: 5 }] })))
      .toBe('insufficient_stock');
  });

  it('rejects more than the max quantity of one product once duplicate lines are merged', () => {
    // Headphones allow back-orders, so stock isn't what stops this. 600 + 401 = 1001.
    expect(errorCode(() => quoteOrder({
      customer: olivia, products,
      lines: [{ productId: 'prd_002', quantity: 600 }, { productId: 'prd_002', quantity: 401 }],
    }))).toBe('quantity_too_large');
  });

  it('allows exactly the max quantity of one product', () => {
    const q = quoteOrder({
      customer: olivia, products,
      lines: [{ productId: 'prd_002', quantity: 600 }, { productId: 'prd_002', quantity: 400 }],
    });
    expect(q.lines[0]?.quantity).toBe(MAX_QUANTITY_PER_PRODUCT);
  });

  it('allows exactly the quantity in stock', () => {
    expect(() => quoteOrder({ customer: olivia, products, lines: [{ productId: 'prd_001', quantity: 4 }] })).not.toThrow();
  });

  it('rejects an expired coupon', () => {
    expect(errorCode(() => quoteOrder({
      customer: olivia, products, couponCode: 'OLD15', lines: [{ productId: 'prd_003', quantity: 1 }],
    }))).toBe('coupon_expired');
  });

  it("rejects another customer's coupon the same way as an unknown code", () => {
    expect(errorCode(() => quoteOrder({
      customer: olivia, products, couponCode: 'TECH5', lines: [{ productId: 'prd_003', quantity: 1 }],
    }))).toBe('coupon_not_found');
    expect(errorCode(() => quoteOrder({
      customer: olivia, products, couponCode: 'MADEUP', lines: [{ productId: 'prd_003', quantity: 1 }],
    }))).toBe('coupon_not_found');
  });

  it('rejects a category coupon that matches no product in the order', () => {
    expect(errorCode(() => quoteOrder({
      customer: olivia, products, couponCode: 'SOFA20', lines: [{ productId: 'prd_003', quantity: 1 }],
    }))).toBe('coupon_not_applicable');
  });
});

describe('findEligibleCoupon', () => {
  it('returns the coupon when the customer owns it and it is not expired', () => {
    const result = findEligibleCoupon(olivia, 'WELCOME10');
    expect(result.ok && result.coupon.discountPercentage).toBe(10);
  });
});
