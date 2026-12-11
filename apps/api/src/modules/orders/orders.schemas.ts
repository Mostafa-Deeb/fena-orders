import { z } from 'zod';
import { MAX_ORDER_LINES, MAX_QUANTITY_PER_PRODUCT } from '../../domain/pricing.js';

export const createOrderSchema = z.object({
  email: z.string().trim().pipe(z.email()), // trims spaces from a pasted email before validating
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().int().positive().max(MAX_QUANTITY_PER_PRODUCT),
      }),
    )
    .min(1)
    .max(MAX_ORDER_LINES),
  couponCode: z.string().trim().min(1).optional(),
  /** The total the customer saw on the review screen. If prices changed since, the order is refused. */
  expectedTotalMinor: z.number().int().nonnegative().optional(),
});
export type CreateOrderBody = z.infer<typeof createOrderSchema>;

export const MAX_PAGE_SIZE = 100;

/** GET /api/orders?limit=20&cursor=...&email=... (query values arrive as strings, hence coerce). */
export const listOrdersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
  cursor: z.string().min(1).optional(),
  /** Required: a customer only ever lists their own orders (case-insensitive). There is no "all orders" list. */
  email: z.string().trim().pipe(z.email()),
});
