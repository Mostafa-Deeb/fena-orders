/**
 * Integration tests: real Express app + real Postgres (fena_orders_test DB from docker compose).
 * Run `npm run db:up` first.
 */
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';
import { expireOrder, expireOverdueOrders } from '../src/modules/orders/orders.service.js';
import { stopBoss } from '../src/queue/boss.js';

const app = createApp();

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

// --- helpers --------------------------------------------------------------------------------

const oliviaOrder = {
  email: 'olivia@example.com',
  couponCode: 'SOFA20',
  items: [{ productId: 'prd_001', quantity: 1 }, { productId: 'prd_003', quantity: 2 }],
};

async function stockOf(productId: string): Promise<number> {
  const { rows } = await pool.query<{ in_stock: number }>(`SELECT in_stock FROM products WHERE id = $1`, [productId]);
  return rows[0]!.in_stock;
}

async function countOrders(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*) AS n FROM orders`);
  return rows[0]!.n;
}

/** Moves an order's deadline into the past, as if its 10 minutes had passed. */
async function makeOverdue(orderId: string): Promise<void> {
  await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [orderId]);
}

describe('API smoke', () => {
  it('GET /health', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });

  it('GET /api/products returns seeded products', async () => {
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
  });
});

describe('db types', () => {
  // node-postgres returns NUMERIC and BIGINT as strings by default ("20.00"). pool.ts registers
  // parsers so they come back as numbers; this fails if that setup is ever removed.
  it('returns NUMERIC coupon percentages as numbers, not strings', async () => {
    const { rows } = await pool.query<{ discount_percentage: unknown }>(
      `SELECT discount_percentage FROM discount_coupons WHERE code = 'SOFA20'`,
    );
    expect(rows[0]?.discount_percentage).toBe(20);
  });

  it('returns fractional NUMERIC and BIGINT (count) as numbers', async () => {
    const { rows } = await pool.query<{ pct: unknown; n: unknown }>(
      `SELECT 12.5::numeric(5,2) AS pct, count(*) AS n FROM products`,
    );
    expect(rows[0]?.pct).toBe(12.5);
    expect(typeof rows[0]?.n).toBe('number');
  });

  it('returns a BIGINT above the INTEGER max as an exact number (money columns are BIGINT)', async () => {
    // ~1.3e14 is the largest possible order total: 50 lines x 1000 units x max INTEGER price, plus 23% VAT.
    const { rows } = await pool.query<{ big: unknown }>(`SELECT 132090000000000::bigint AS big`);
    expect(rows[0]?.big).toBe(132_090_000_000_000);
  });
});

describe('POST /api/orders/quote', () => {
  it('returns the breakdown without creating an order or touching stock', async () => {
    const res = await request(app).post('/api/orders/quote').send(oliviaOrder);
    expect(res.status).toBe(200);
    expect(res.body.totalMinor).toBe(55102); // same worked example as the pricing unit test
    expect(await countOrders()).toBe(0);
    expect(await stockOf('prd_001')).toBe(4);
  });
});

describe('POST /api/orders', () => {
  it('rejects an email that does not belong to a customer', async () => {
    const res = await request(app).post('/api/orders').send({ ...oliviaOrder, email: 'nobody@example.com' });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('customer_not_found');
  });

  it('creates the order with totals, snapshots and a 10 minute deadline, and reserves stock', async () => {
    const res = await request(app).post('/api/orders').send({ ...oliviaOrder, email: ' OLIVIA@Example.com ' });
    expect(res.status).toBe(201);
    const order = res.body;
    expect(order).toMatchObject({
      customerEmail: 'olivia@example.com', // stored as the customer's email, not as typed
      currency: 'GBP', status: 'awaiting_payment', paymentStatus: 'pending',
      subtotalMinor: 55898, discountMinor: 9980, vatRateBps: 2000, vatMinor: 9184, totalMinor: 55102,
      coupon: { code: 'SOFA20', discountPercentage: 20, category: 'furniture' },
      availableActions: ['pay'],
    });
    expect(order.items).toHaveLength(2);
    const ttlMs = new Date(order.expiresAt).getTime() - new Date(order.createdAt).getTime();
    expect(Math.round(ttlMs / 1000)).toBe(600);
    expect(await stockOf('prd_001')).toBe(3); // 4 - 1
    expect(await stockOf('prd_003')).toBe(23); // 25 - 2
  });

  it('returns the same order for a repeated Idempotency-Key and reserves stock once', async () => {
    const first = await request(app).post('/api/orders').set('Idempotency-Key', 'key-1').send(oliviaOrder);
    const second = await request(app).post('/api/orders').set('Idempotency-Key', 'key-1').send(oliviaOrder);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(await countOrders()).toBe(1);
    expect(await stockOf('prd_001')).toBe(3);
  });

  it('creates one order when two requests with the same Idempotency-Key arrive at the same time', async () => {
    const send = () => request(app).post('/api/orders').set('Idempotency-Key', 'key-race').send(oliviaOrder);
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await countOrders()).toBe(1);
  });

  it('rejects an Idempotency-Key that another customer already used', async () => {
    await request(app).post('/api/orders').set('Idempotency-Key', 'key-2').send(oliviaOrder);
    const res = await request(app).post('/api/orders').set('Idempotency-Key', 'key-2')
      .send({ email: 'aoife@example.ie', items: [{ productId: 'prd_003', quantity: 1 }] });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('idempotency_key_reused');
  });

  it('sells the last item only once when two customers order it at the same time', async () => {
    await pool.query(`UPDATE products SET in_stock = 1 WHERE id = 'prd_001'`);
    const order = (email: string) =>
      request(app).post('/api/orders').send({ email, items: [{ productId: 'prd_001', quantity: 1 }] });

    // Make the race certain instead of lucky: hold the table's row lock, start both orders so both are
    // mid-transaction, then let go. Without FOR UPDATE both would read "1 in stock" and both would succeed.
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    await blocker.query(`SELECT 1 FROM products WHERE id = 'prd_001' FOR UPDATE`);
    // Both are GBP customers, so both could buy the table if stock allowed.
    const both = Promise.all([order('olivia@example.com'), order('aoife@example.ie')]);
    await new Promise((r) => setTimeout(r, 300)); // both requests are now waiting on the lock
    await blocker.query('COMMIT');
    blocker.release();
    const [a, b] = await both;
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a.body.error, b.body.error]).toContain('insufficient_stock');
    expect(await stockOf('prd_001')).toBe(0);
    expect(await countOrders()).toBe(1);
  });

  it('lets a back-order product go below zero stock', async () => {
    const res = await request(app).post('/api/orders')
      .send({ email: 'olivia@example.com', items: [{ productId: 'prd_002', quantity: 2 }] });
    expect(res.status).toBe(201);
    expect(await stockOf('prd_002')).toBe(-2);
  });
});

describe('order expiry', () => {
  async function createOrder(): Promise<string> {
    const res = await request(app).post('/api/orders').send(oliviaOrder);
    return res.body.id;
  }
  async function abandonedCount(): Promise<number> {
    const { rows } = await pool.query<{ n: number }>(
      `SELECT abandoned_orders_count AS n FROM customers WHERE id = 'cus_001'`,
    );
    return rows[0]!.n;
  }

  it('does not expire an order before its deadline', async () => {
    const id = await createOrder();
    expect(await expireOrder(id)).toBe(false);
  });

  it('expires an overdue order once: releases stock and counts one abandoned order', async () => {
    const id = await createOrder();
    const before = await abandonedCount();
    await makeOverdue(id);

    expect(await expireOrder(id)).toBe(true);
    expect(await expireOrder(id)).toBe(false); // second run changes nothing
    const order = (await request(app).get(`/api/orders/${id}`)).body;
    expect(order).toMatchObject({ paymentStatus: 'expired', status: 'cancelled', availableActions: [] });
    expect(await stockOf('prd_001')).toBe(4);
    expect(await stockOf('prd_003')).toBe(25);
    expect(await abandonedCount()).toBe(before + 1);
  });

  it('never expires an order whose payment is processing', async () => {
    const id = await createOrder();
    await pool.query(`UPDATE orders SET payment_status = 'processing' WHERE id = $1`, [id]);
    await makeOverdue(id);
    expect(await expireOrder(id)).toBe(false);
    expect(await stockOf('prd_001')).toBe(3); // still reserved
  });

  it('the sweeper expires overdue orders even if their delayed job never ran', async () => {
    const [a, b] = [await createOrder(), await createOrder()];
    await makeOverdue(a);
    expect(await expireOverdueOrders()).toBe(1);
    const statuses = await pool.query(`SELECT id, payment_status FROM orders WHERE id = ANY($1)`, [[a, b]]);
    expect(Object.fromEntries(statuses.rows.map((r) => [r.id, r.payment_status]))).toEqual({ [a]: 'expired', [b]: 'pending' });
  });
});

describe('payments and refunds', () => {
  it.todo('starting a payment -> processing + attempt row; starting a second one -> 409');
  it.todo('starting a payment after expires_at is rejected even if the expiry job has not run');
  it.todo('webhook with a bad signature -> 401, order unchanged');
  it.todo('webhook payment.succeeded -> paid/confirmed, completed count +1, one pending email row');
  it.todo('same webhook event delivered twice -> handled once');
  it.todo('webhook payment.failed -> order back to pending, customer can retry');
  it.todo('unapproved payment past its approval window -> timed out, order back to pending');
  it.todo('email provider failure does not change the paid order; notification is retried');
  it.todo('refund: only for paid orders -> refund_pending -> worker -> refunded; second refund rejected');
  it.todo('refund provider failure is retried and the order stays refund_pending until it succeeds');
});
