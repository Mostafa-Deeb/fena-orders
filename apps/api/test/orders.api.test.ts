/**
 * Integration tests: real Express app + real Postgres (fena_orders_test DB from docker compose).
 * Run `npm run db:up` first.
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import { expireOrder, expireOverdueOrders } from '../src/modules/orders/orders.service.js';
import { app, countOrders, makeOverdue, oliviaOrder, stockOf, useTestDatabase } from './helpers.js';

useTestDatabase();

describe('API smoke', () => {
  it('GET /health', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });

  it('GET /api/countries returns the delivery countries with their VAT rates', async () => {
    const res = await request(app).get('/api/countries');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { code: 'GB', name: 'United Kingdom', currency: 'GBP', vatRateBps: 2000 },
      { code: 'IE', name: 'Ireland', currency: 'EUR', vatRateBps: 2300 },
    ]);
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

  it('same Idempotency-Key for the last item in stock: the repeat gets the order, not "out of stock"', async () => {
    await pool.query(`UPDATE products SET in_stock = 1 WHERE id = 'prd_001'`);
    const send = () => request(app).post('/api/orders').set('Idempotency-Key', 'key-last')
      .send({ email: 'olivia@example.com', items: [{ productId: 'prd_001', quantity: 1 }] });

    // Both requests pass the key check, then wait on the product lock. The first takes the last item;
    // the second then sees 0 in stock, but it is a repeat of the first, so it must get the same order.
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    await blocker.query(`SELECT 1 FROM products WHERE id = 'prd_001' FOR UPDATE`);
    const both = Promise.all([send(), send()]);
    await new Promise((r) => setTimeout(r, 300));
    await blocker.query('COMMIT');
    blocker.release();

    const [a, b] = await both;
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await stockOf('prd_001')).toBe(0);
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

describe('GET /api/orders (pagination)', () => {
  const OLIVIA = 'olivia@example.com';

  /** Inserts bare orders with exact creation times, so ties and sub-millisecond gaps are certain. */
  async function insertOrdersAt(
    createdAts: string[],
    customer: { id: string; email: string } = { id: 'cus_001', email: 'olivia@example.com' },
  ): Promise<void> {
    for (const createdAt of createdAts) {
      await pool.query(
        `INSERT INTO orders (customer_id, customer_email, delivery_country, currency, subtotal_minor, discount_minor,
                             vat_rate_bps, vat_minor, total_minor, expires_at, created_at)
         VALUES ($2, $3, 'GB', 'GBP', 1000, 0, 2000, 200, 1200, now(), $1)`,
        [createdAt, customer.id, customer.email],
      );
    }
  }

  /** Follows nextCursor until the last page; returns every page's ids. */
  async function allPages(limit: number): Promise<string[][]> {
    const pages: string[][] = [];
    let cursor: string | null = null;
    do {
      const res = await request(app).get('/api/orders').query({ email: OLIVIA, limit, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      pages.push(res.body.items.map((o: { id: string }) => o.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    return pages;
  }

  it('pages through every order newest first, with no repeats or gaps', async () => {
    await insertOrdersAt([
      '2026-12-01 10:00:01+00',
      '2026-12-01 10:00:00.000300+00', // these two in the same microsecond: id decides the order
      '2026-12-01 10:00:00.000300+00',
      '2026-12-01 10:00:00.000200+00', // same millisecond as the two above, different microsecond
      '2026-12-01 10:00:00.000100+00',
    ]);
    const { rows } = await pool.query<{ id: string }>(`SELECT id FROM orders ORDER BY created_at DESC, id DESC`);

    const pages = await allPages(2);
    expect(pages.map((p) => p.length)).toEqual([2, 2, 1]);
    expect(pages.flat()).toEqual(rows.map((r) => r.id));
  });

  it('does not repeat an order on the next page when a new order arrives in between', async () => {
    await insertOrdersAt(['2026-12-01 10:00:03+00', '2026-12-01 10:00:02+00', '2026-12-01 10:00:01+00']);
    const first = await request(app).get('/api/orders').query({ email: OLIVIA, limit: 2 });

    await request(app).post('/api/orders').send(oliviaOrder).expect(201); // newer than everything listed

    const second = await request(app).get('/api/orders').query({ email: OLIVIA, limit: 2, cursor: first.body.nextCursor });
    const firstIds: string[] = first.body.items.map((o: { id: string }) => o.id);
    const secondIds: string[] = second.body.items.map((o: { id: string }) => o.id);
    expect(secondIds).toHaveLength(1);
    expect(firstIds).not.toContain(secondIds[0]);
    expect(second.body.nextCursor).toBeNull();
  });

  it('returns 20 per page by default, with no cursor on the last page', async () => {
    await insertOrdersAt(Array.from({ length: 21 }, (_, i) => `2026-12-01 10:00:${String(i).padStart(2, '0')}+00`));
    const res = await request(app).get('/api/orders').query({ email: OLIVIA });
    expect(res.body.items).toHaveLength(20);
    expect(res.body.items[0]).toMatchObject({ customerEmail: 'olivia@example.com', totalMinor: 1200, currency: 'GBP' });
    const last = await request(app).get('/api/orders').query({ email: OLIVIA, cursor: res.body.nextCursor });
    expect(last.body.items).toHaveLength(1);
    expect(last.body.nextCursor).toBeNull();
  });

  describe('filtered by email', () => {
    const aoife = { id: 'cus_003', email: 'aoife@example.ie' };
    const emailsIn = (res: request.Response) => [...new Set(res.body.items.map((o: { customerEmail: string }) => o.customerEmail))];

    it("returns only that customer's orders, ignoring case and spaces, and requires an email", async () => {
      await insertOrdersAt(['2026-12-01 10:00:01+00', '2026-12-01 10:00:03+00']);
      await insertOrdersAt(['2026-12-01 10:00:02+00'], aoife);

      const res = await request(app).get('/api/orders').query({ email: '  OLIVIA@Example.com ' });
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(2);
      expect(emailsIn(res)).toEqual(['olivia@example.com']);

      const noEmail = await request(app).get('/api/orders');
      expect(noEmail.status).toBe(400); // there is no list of everyone's orders
      expect(noEmail.body.error).toBe('validation_error');
    });

    it('pages through one customer without other customers leaking in', async () => {
      await insertOrdersAt(['2026-12-01 10:00:01+00', '2026-12-01 10:00:03+00', '2026-12-01 10:00:05+00']);
      await insertOrdersAt(['2026-12-01 10:00:02+00', '2026-12-01 10:00:04+00'], aoife);

      const first = await request(app).get('/api/orders').query({ email: aoife.email, limit: 1 });
      const second = await request(app).get('/api/orders').query({ email: aoife.email, limit: 1, cursor: first.body.nextCursor });
      expect([...emailsIn(first), ...emailsIn(second)]).toEqual([aoife.email, aoife.email]);
      expect(first.body.items[0].id).not.toBe(second.body.items[0].id);
      expect(second.body.nextCursor).toBeNull();
    });

    it('returns an empty list for an email with no customer, and 400 for something that is not an email', async () => {
      await insertOrdersAt(['2026-12-01 10:00:01+00']);
      const unknown = await request(app).get('/api/orders').query({ email: 'nobody@example.com' });
      expect(unknown.status).toBe(200);
      expect(unknown.body).toEqual({ items: [], nextCursor: null });

      const invalid = await request(app).get('/api/orders').query({ email: 'not-an-email' });
      expect(invalid.status).toBe(400);
      expect(invalid.body.error).toBe('validation_error');
    });
  });

  it('rejects a page size outside 1-100 and a cursor it did not issue', async () => {
    for (const limit of [0, 101, 'abc']) {
      const res = await request(app).get('/api/orders').query({ email: OLIVIA, limit });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('validation_error');
    }
    for (const cursor of ['garbage', Buffer.from('{"createdAt":"x","id":"y"}').toString('base64url')]) {
      const res = await request(app).get('/api/orders').query({ email: OLIVIA, cursor });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_cursor');
    }
  });
});

describe('edge cases found in review', () => {
  it('a malformed JSON body is a 400, not a server error', async () => {
    const res = await request(app).post('/api/orders').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_json');
  });

  it('an Idempotency-Key reused for a different cart is refused, not answered with the first order', async () => {
    const first = await request(app).post('/api/orders').set('Idempotency-Key', 'key-cart').send(oliviaOrder);
    expect(first.status).toBe(201);
    const other = await request(app).post('/api/orders').set('Idempotency-Key', 'key-cart')
      .send({ ...oliviaOrder, items: [{ productId: 'prd_008', quantity: 1 }] });
    expect(other.status).toBe(409);
    expect(other.body.error).toBe('idempotency_key_reused');
    expect(await countOrders()).toBe(1);
  });

  it('the same request with the key replays, even with lines split or reordered and the coupon in lower case', async () => {
    const first = await request(app).post('/api/orders').set('Idempotency-Key', 'key-same').send(oliviaOrder);
    const replay = await request(app).post('/api/orders').set('Idempotency-Key', 'key-same').send({
      email: ' OLIVIA@example.com ',
      couponCode: 'sofa20',
      items: [{ productId: 'prd_003', quantity: 1 }, { productId: 'prd_001', quantity: 1 }, { productId: 'prd_003', quantity: 1 }],
    });
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);
  });

  it('refuses the order if the total changed since the customer reviewed it', async () => {
    const quote = await request(app).post('/api/orders/quote').send(oliviaOrder);
    await pool.query(`UPDATE products SET price_gbp_minor = price_gbp_minor + 100 WHERE id = 'prd_003'`); // price rise
    const stale = await request(app).post('/api/orders').send({ ...oliviaOrder, expectedTotalMinor: quote.body.totalMinor });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('price_changed');
    expect(await countOrders()).toBe(0);
    expect(await stockOf('prd_003')).toBe(25); // nothing reserved

    const fresh = await request(app).post('/api/orders/quote').send(oliviaOrder);
    const ok = await request(app).post('/api/orders').send({ ...oliviaOrder, expectedTotalMinor: fresh.body.totalMinor });
    expect(ok.status).toBe(201);
    expect(ok.body.totalMinor).toBe(fresh.body.totalMinor);
  });

  describe('an order with nothing to pay (100% coupon)', () => {
    async function freeOrder() {
      await pool.query(
        `INSERT INTO discount_coupons (customer_id, code, expired, discount_percentage, category)
         VALUES ('cus_001', 'FREE100', false, 100, NULL)`,
      );
      return request(app).post('/api/orders').send({ email: 'olivia@example.com', couponCode: 'FREE100', items: [{ productId: 'prd_003', quantity: 2 }] });
    }

    it('is confirmed at once without a bank payment, counted, and gets its confirmation email', async () => {
      const before = await pool.query<{ n: number }>(`SELECT completed_orders_count AS n FROM customers WHERE id = 'cus_001'`);
      const res = await freeOrder();
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ totalMinor: 0, paymentStatus: 'paid', status: 'confirmed', availableActions: ['refund'] });
      expect(res.body.paymentAttempts).toEqual([]);
      const after = await pool.query<{ n: number }>(`SELECT completed_orders_count AS n FROM customers WHERE id = 'cus_001'`);
      expect(after.rows[0]!.n).toBe(before.rows[0]!.n + 1);
      const emails = await pool.query(`SELECT 1 FROM email_notifications WHERE order_id = $1`, [res.body.id]);
      expect(emails.rowCount).toBe(1);
      expect(await expireOrder(res.body.id)).toBe(false); // a paid order never expires
    });

    it('a refund completes at once and restocks, since there is no money to send back', async () => {
      const { body: order } = await freeOrder();
      expect(await stockOf('prd_003')).toBe(23);
      const res = await request(app).post(`/api/orders/${order.id}/refund`);
      expect(res.status).toBe(202);
      const after = await request(app).get(`/api/orders/${order.id}`);
      expect(after.body).toMatchObject({ paymentStatus: 'refunded', status: 'refunded' });
      expect(await stockOf('prd_003')).toBe(25);
      const refunds = await pool.query(`SELECT 1 FROM refunds WHERE order_id = $1`, [order.id]);
      expect(refunds.rowCount).toBe(0);
    });
  });
});
