/** Request validation for POST /api/orders. Pure, no DB needed. */
import { describe, expect, it } from 'vitest';
import { MAX_ORDER_LINES, MAX_QUANTITY_PER_PRODUCT } from '../src/domain/pricing.js';
import { createOrderSchema } from '../src/modules/orders/orders.schemas.js';

const body = (lineCount: number, quantity = 1) => ({
  email: 'olivia@example.com',
  items: Array.from({ length: lineCount }, (_, i) => ({ productId: `prd_${i}`, quantity })),
});

describe('createOrderSchema', () => {
  it(`accepts up to ${MAX_ORDER_LINES} lines`, () => {
    expect(createOrderSchema.safeParse(body(MAX_ORDER_LINES)).success).toBe(true);
  });

  it(`rejects more than ${MAX_ORDER_LINES} lines`, () => {
    expect(createOrderSchema.safeParse(body(MAX_ORDER_LINES + 1)).success).toBe(false);
  });

  it(`rejects a line above ${MAX_QUANTITY_PER_PRODUCT} units`, () => {
    expect(createOrderSchema.safeParse(body(1, MAX_QUANTITY_PER_PRODUCT + 1)).success).toBe(false);
  });
});
