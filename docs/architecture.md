# Architecture

## Production (proposed)

![Production architecture](architecture.png)

Source: [architecture.mmd](architecture.mmd) (Mermaid). The numbers on the arrows follow an order through the system.
Dashed boxes are added only when load requires them (see [production-readiness.md](production-readiness.md)).

| Component | Responsibility |
|---|---|
| React app | Browse products, checkout and review, orders list and details, order actions |
| CDN / static hosting | Serves the built React files, so website traffic never competes with the API |
| Load balancer | HTTPS, spreads requests across API instances, receives provider webhooks. WAF and rate limiting |
| API (stateless, N instances) | Validation, pricing, order and payment state, webhook handling. Enqueues jobs after commit |
| PostgreSQL | Source of truth. Conditional updates make every state change race-safe |
| Job queue (pg-boss) | Delayed expiry jobs, email and refund jobs with retries and backoff |
| Workers (N instances) | Order expiry, email delivery, refunds. Scaled separately from the API |
| Scheduler | Every minute: expire overdue orders, time out unapproved payments, re-enqueue stuck emails and refunds |
| *HTTP cache* | Product and country lists, the same for every customer, cached for a short time |
| *Connection pooler* | PgBouncer, keeps database connections under Postgres's limit as instances grow |
| *Read replica* | Browsing and order history. Orders, payments and locks stay on the primary |
| *Dedicated queue* | SQS or RabbitMQ per job type, with dead-letter queues, when jobs would load the database |
| Payment provider + bank | Payment approval and the result webhook. Refunds |
| Email provider | Delivers confirmation emails |

## Data model

Full schema: [migrations](../apps/api/src/db/migrations/). Only the key columns are shown.
`customers`, `discount_coupons` and `products` are the provided data. The rest belongs to the Orders module.

```mermaid
erDiagram
  customers ||--o{ discount_coupons : owns
  customers ||--o{ orders : places
  orders ||--|{ order_items : contains
  products ||--o{ order_items : "sold as"
  orders ||--o{ payment_attempts : "paid through"
  orders ||--o{ refunds : "refunded by"
  payment_attempts ||--o| refunds : "returned by"
  orders ||--o| email_notifications : "confirmed by"

  customers {
    text id PK
    text email UK "case-insensitive"
    text delivery_country "GB or IE, sets VAT"
    text order_currency "GBP or EUR"
    int completed_orders_count
    int abandoned_orders_count
  }
  discount_coupons {
    text customer_id PK,FK
    text code PK
    bool expired
    numeric discount_percentage
    text category "null = all products"
  }
  products {
    text id PK
    int in_stock
    bool allow_selling_when_out_of_stock
    int price_gbp_minor "null = not sold in GBP"
    int price_eur_minor "null = not sold in EUR"
  }
  orders {
    uuid id PK
    text customer_id FK
    text currency
    bigint subtotal_minor
    bigint discount_minor
    int vat_rate_bps
    bigint vat_minor
    bigint total_minor
    text status "awaiting_payment, confirmed, cancelled, refunded"
    text payment_status
    text idempotency_key UK
    timestamptz expires_at
  }
  order_items {
    uuid order_id PK,FK
    text product_id PK,FK
    text product_name "snapshot"
    int quantity
    int unit_price_minor "snapshot"
    bigint discount_minor
  }
  payment_attempts {
    uuid id PK
    uuid order_id FK
    text provider_payment_id UK
    text status "processing, succeeded, failed, timed_out, cancelled"
    text redirect_url "returned again on a second click"
    timestamptz approval_expires_at
  }
  webhook_events {
    text provider_event_id PK "duplicates ignored"
  }
  refunds {
    uuid id PK
    uuid order_id FK
    uuid payment_attempt_id FK,UK "one per payment"
    text reason "customer_request or late_payment"
    text status
    int attempts
  }
  email_notifications {
    uuid id PK
    uuid order_id FK
    text status "outbox"
    int attempts
  }
```

Money is stored as integers in minor units (pennies/cents), VAT as basis points (2000 = 20%). Orders copy the
names, prices and coupon they were created with, so later catalogue changes don't alter them.

**Payment status:**

```mermaid
stateDiagram-v2
  [*] --> pending: order created
  [*] --> paid: total is 0 (100% coupon)
  pending --> processing: start payment
  processing --> paid: webhook succeeded
  processing --> pending: failed or timed out
  processing --> expired: failed, timed out or succeeded after the 10 min (refunded)
  pending --> expired: 10 min passed
  paid --> refund_pending: refund requested
  refund_pending --> refunded: provider refund succeeded
```

The order's own `status` follows the payment status: `awaiting_payment` (pending, processing), `confirmed`
(paid, refund_pending), `cancelled` (expired) and `refunded`.

## Key flows

**Create order.** The API prices the order and saves it with `expires_at = now + 10 min` in one transaction,
locking the product rows. After commit it enqueues a delayed `expire-order` job.

**Pay.** The API asks the provider to create a payment and gets a bank redirect URL. The order becomes
`processing`. Nothing is charged at this point. The customer approves or declines at their bank, and the
provider sends a **signed webhook** with the result. The API checks the signature, ignores events it has
already seen, and in one transaction marks the order paid and writes an email outbox row. The browser
shows "Processing" and polls the order until the status changes.

**Expiry.** An unpaid order expires at its 10-minute deadline. The bank approval window (5 minutes) never
runs past that deadline, so at the deadline the expiry job times out a payment still open at the bank and
expires the order in the same transaction. A payment that fails or times out earlier returns the order to
`pending`. The expiry job and Pay use opposite conditions on the same row, so a race has exactly one winner.
The sweeper catches lost jobs, so expiry never depends on the browser.

**Confirmation email.** Written to the outbox in the same transaction as the payment, sent later by a
worker with retries. It can't delay or undo the payment, and it isn't lost: after all retries it is marked
failed for follow-up. Delivery is at-least-once.

**Refund.** The API sets `refund_pending` and enqueues a job, then replies immediately. A worker calls the
provider and retries on failure. When it succeeds the order becomes `refunded` and the items are restocked.

**Late payment.** A success pays the order only if it arrives before the 10-minute deadline, even for an
attempt we had already timed out (the order is back in `pending`). After the deadline, the order expires
(if the expiry job hasn't done it yet) and the money is refunded automatically through the same refund
worker. When a payment pays the order, any other payment still open at the bank is cancelled, so the
customer can't pay twice; money that still arrives for it is refunded the same way.

## Local vs production

| | Local (this repo) | Production |
|---|---|---|
| API and workers | **Implemented**: one of each (`npm run dev:api`, `npm run dev:worker`), stateless | Separate deployments, N instances each, autoscaled |
| Database | **Implemented**: Postgres in Docker, data kept in a named volume | Managed Postgres (e.g. RDS) with backups, PgBouncer, a read replica if needed |
| Queue and scheduler | **Implemented**: pg-boss in Postgres | pg-boss is fine at moderate load; SQS or RabbitMQ if it grows |
| Payment provider + bank | **Simulated**: a "simulated bank" page and a fake provider that sends real signed webhooks to our endpoint | Real open banking provider |
| Email provider | **Simulated**: logs to the worker's console, fails randomly to show retries | SES, SendGrid or Postmark |
| Load balancer, CDN | **Not built** (Vite dev server, single API) | Needed |
| Auth | **Not built**, out of scope (email identifies the customer) | Needed before production |
| Logs, metrics, alerts, rate limiting, secrets | **Not built** (console logs, `.env`) | Needed: structured logs, metrics and alerts on failed emails/refunds, WAF and rate limits, a secrets manager |
