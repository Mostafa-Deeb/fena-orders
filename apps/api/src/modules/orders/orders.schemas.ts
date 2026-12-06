import { z } from 'zod';

export const createOrderSchema = z.object({
  email: z.email(),
  items: z
    .array(z.object({ productId: z.string().min(1), quantity: z.number().int().positive().max(1000) }))
    .min(1),
  couponCode: z.string().trim().min(1).optional(),
});
export type CreateOrderBody = z.infer<typeof createOrderSchema>;
