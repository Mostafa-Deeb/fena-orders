/** Shared setup for the integration tests (real Express app + real Postgres test database). */
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';
import { stopBoss } from '../src/queue/boss.js';

export const app = createApp();

/** Registers the hooks: migrate once, reset to the seed data before every test, close connections at the end. */
export function useTestDatabase() {
  beforeAll(async () => {
    await migrate();
  });
  // Every test starts from the seed data: no orders, original stock and counters.
  beforeEach(async () => {
    await pool.query(`TRUNCATE customers, discount_coupons, products, orders, order_items, payment_attempts,
                               webhook_events, refunds, email_notifications CASCADE`);
    await seed();
  });
  afterAll(async () => {
    await stopBoss();
    await pool.end();
  });
}

export const oliviaOrder = {
  email: 'olivia@example.com',
  couponCode: 'SOFA20',
  items: [{ productId: 'prd_001', quantity: 1 }, { productId: 'prd_003', quantity: 2 }],
};

export async function stockOf(productId: string): Promise<number> {
  const { rows } = await pool.query<{ in_stock: number }>(`SELECT in_stock FROM products WHERE id = $1`, [productId]);
  return rows[0]!.in_stock;
}

export async function countOrders(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*) AS n FROM orders`);
  return rows[0]!.n;
}

/** Moves an order's deadline into the past, as if its 10 minutes had passed. */
export async function makeOverdue(orderId: string): Promise<void> {
  await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [orderId]);
}
