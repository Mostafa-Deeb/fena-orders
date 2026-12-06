# Architecture

## Production (proposed)

![Production architecture](architecture.png)

Source: [architecture.mmd](architecture.mmd) (Mermaid). The numbers on the arrows follow an order through the system.

| Component | Responsibility |
|---|---|
| React app | Browse products, checkout and review, orders list and details, order actions |
| CDN / static hosting | Serves the built React files, so website traffic never competes with the API |
| Load balancer | HTTPS, spreads requests across API instances, receives provider webhooks |
| API (stateless, N instances) | Validation, pricing, order and payment state, webhook handling. Enqueues jobs after commit |
| PostgreSQL | Source of truth. Conditional updates make every state change race-safe |
| Job queue (pg-boss) | Delayed expiry jobs, email and refund jobs with retries and backoff |
| Workers (N instances) | Order expiry, email delivery, refunds. Scaled separately from the API |
| Scheduler | Every minute: expire overdue orders, time out unapproved payments, re-enqueue stuck emails |
| Payment provider + bank | Payment approval and the result webhook. Refunds |
| Email provider | Delivers confirmation emails |

## Key flows

**Create order.** The API prices the order and saves it with `expires_at = now + 10 min` in one transaction,
locking the product rows. After commit it enqueues a delayed `expire-order` job.

**Pay.** The API asks the provider to create a payment and gets a bank redirect URL. The order becomes
`processing`. Nothing is charged at this point. The customer approves or declines at their bank, and the
provider sends a **signed webhook** with the result. The API checks the signature, ignores events it has
already seen, and in one transaction marks the order paid and writes an email outbox row. The browser
shows "Processing" and polls the order until the status changes.

**Expiry.** Only `pending` orders expire, never `processing` ones, so we don't cancel an order the customer
is paying for. A payment that isn't approved within 15 minutes times out and the order goes back to
`pending`. The expiry job and the payment use opposite conditions on the same row, so a race has exactly
one winner. The sweeper catches lost jobs, so expiry never depends on the browser.

**Confirmation email.** Written to the outbox in the same transaction as the payment, sent later by a
worker with retries. It can't delay or undo the payment, and it can't be lost.

**Refund.** The API sets `refund_pending` and enqueues a job, then replies immediately. A worker calls the
provider and retries on failure. When it succeeds the order becomes `refunded` and the items are restocked.

## Local vs production

| | Local (this repo) | Production |
|---|---|---|
| API and workers | One of each (`npm run dev:api`, `npm run dev:worker`) | Separate deployments, N instances each, autoscaled |
| Database | Postgres in Docker, data kept in a named volume | Managed Postgres (e.g. RDS) with backups |
| Queue and scheduler | pg-boss in Postgres, **implemented** | pg-boss is fine at moderate load; SQS or RabbitMQ if it grows |
| Payment provider + bank | **Simulated**: a "simulated bank" page and a fake provider that sends real signed webhooks to our endpoint | Real open banking provider |
| Email provider | **Simulated**: logs to the console, fails randomly to show retries | SES, SendGrid or Postmark |
| Load balancer, CDN | Not used (Vite dev server, single API) | Needed |
| Auth | Out of scope (email identifies the customer) | **Needed** before production |
