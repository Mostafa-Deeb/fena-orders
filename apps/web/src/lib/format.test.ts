import { describe, expect, it } from 'vitest';
import { flagOf, formatMoney, formatVatRate, priceIn, withVat } from './format';
import { errorMessage } from './errors';
import { ApiError, type Product } from '../api';

describe('formatMoney (minor units -> display)', () => {
  it('formats pence and cents with two decimals and thousands separators', () => {
    expect(formatMoney(123456, 'GBP')).toBe('£1,234.56');
    expect(formatMoney(123456, 'EUR')).toBe('€1,234.56');
  });

  it('keeps small and zero amounts exact', () => {
    expect(formatMoney(5, 'GBP')).toBe('£0.05');
    expect(formatMoney(0, 'EUR')).toBe('€0.00');
  });

  it('handles totals beyond the INTEGER range (BIGINT columns)', () => {
    expect(formatMoney(132090000000000, 'GBP')).toBe('£1,320,900,000,000.00');
  });
});

describe('formatVatRate', () => {
  it('turns basis points into a percentage', () => {
    expect(formatVatRate(2000)).toBe('20%');
    expect(formatVatRate(2300)).toBe('23%');
    expect(formatVatRate(1350)).toBe('13.5%');
  });
});

describe('withVat (browsing prices)', () => {
  it('adds the country VAT in integer minor units, rounding half up', () => {
    expect(withVat(49900, 2000)).toBe(59880); // £499.00 + 20%
    expect(withVat(2999, 2300)).toBe(3689); // 3688.77 -> 3689
    expect(withVat(25, 2000)).toBe(30);
    expect(withVat(2, 2500)).toBe(3); // exactly 2.5 -> 3 (half up)
  });
});

describe('flagOf', () => {
  it('builds the flag emoji from the country code', () => {
    expect(flagOf('GB')).toBe('🇬🇧');
    expect(flagOf('ie')).toBe('🇮🇪');
  });
});

describe('priceIn', () => {
  const lamp = { priceList: { gbpMinor: 4999 } } as Product;
  it('returns undefined when the product is not sold in that currency', () => {
    expect(priceIn(lamp, 'GBP')).toBe(4999);
    expect(priceIn(lamp, 'EUR')).toBeUndefined();
  });
});

describe('errorMessage', () => {
  it('maps known API codes to customer sentences', () => {
    expect(errorMessage(new ApiError(409, 'order_expired', 'raw'))).toMatch(/not paid within 10 minutes/);
  });

  it("uses the API's own message for codes it doesn't map (they name the product)", () => {
    expect(errorMessage(new ApiError(409, 'insufficient_stock', 'Only 2 of Oak Table left in stock'))).toBe(
      'Only 2 of Oak Table left in stock',
    );
  });

  it('never shows a raw exception', () => {
    expect(errorMessage(new TypeError('x is undefined'))).toBe('Something went wrong. Please try again.');
  });
});
