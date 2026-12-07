/**
 * Integration tests: real Express app + real Postgres (fena_orders_test DB from docker compose).
 * Run `npm run db:up` first.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';

const app = createApp();

beforeAll(async () => {
  await migrate();
  await seed();
});
afterAll(async () => {
  await pool.end();
});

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

describe('orders', () => {
  it.todo('POST /api/orders -> 4xx when the email does not belong to a customer');
  it.todo('POST /api/orders -> 201 with totals; expires_at = created_at + 10 min');
  it.todo('same Idempotency-Key twice -> one order');
  it.todo('two concurrent orders for the last item in stock -> only one succeeds');
  it.todo('starting a payment -> processing + attempt row; starting a second one -> 409');
  it.todo('starting a payment after expires_at is rejected even if the expiry job has not run');
  it.todo('webhook with a bad signature -> 401, order unchanged');
  it.todo('webhook payment.succeeded -> paid/confirmed, completed count +1, one pending email row');
  it.todo('same webhook event delivered twice -> handled once');
  it.todo('webhook payment.failed -> order back to pending, customer can retry');
  it.todo('expireOrder() never expires a processing order, and is idempotent');
  it.todo('unapproved payment past its approval window -> timed out, order back to pending');
  it.todo('email provider failure does not change the paid order; notification is retried');
  it.todo('refund: only for paid orders -> refund_pending -> worker -> refunded; second refund rejected');
  it.todo('refund provider failure is retried and the order stays refund_pending until it succeeds');
});
