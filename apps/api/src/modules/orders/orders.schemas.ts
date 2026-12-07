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
});
export type CreateOrderBody = z.infer<typeof createOrderSchema>;
