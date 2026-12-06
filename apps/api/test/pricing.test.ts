/**
 * Unit tests for the pure pricing logic. No DB needed.
 * The it.todo list is the planned scenario coverage -- turn each into a real test.
 */
import { describe, expect, it } from 'vitest';
import { applyBps, STANDARD_VAT_BPS } from '../src/domain/vat.js';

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

describe('quoteOrder', () => {
  it.todo('prices a GB/GBP order: subtotal, 20% VAT, total');
  it.todo('prices an IE/EUR order with 23% VAT');
  it.todo('uses the customer orderCurrency even when it differs from the delivery country (IE + GBP)');
  it.todo('rejects a product that has no price in the order currency');
  it.todo('rejects quantity above stock when allowSellingWhenOutOfStock = false');
  it.todo('allows quantity above stock when allowSellingWhenOutOfStock = true');
  it.todo('applies a category-less coupon to all lines');
  it.todo('applies a category coupon only to matching lines');
  it.todo('rejects an expired coupon');
  it.todo("rejects another customer's coupon / unknown code");
  it.todo('applies VAT after the discount');
  it.todo('rejects an empty order and non-positive quantities');
});
