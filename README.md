# Orders module (Fena full-stack assessment)

Node.js + TypeScript API, React (Vite) frontend, PostgreSQL, pg-boss background jobs.

Customers browse products, review a priced order (coupons, VAT), place it, pay through a simulated open
banking flow (signed webhooks), get a confirmation email (simulated) and can request a refund. Unpaid orders
expire after 10 minutes, without depending on the browser.

## Run locally

Requirements: Node 22+, Docker.

```bash
npm install
cp apps/api/.env.example apps/api/.env
npm run db:up          # Postgres on localhost:5434 (+ fena_orders_test DB)
npm run db:migrate
npm run db:seed        # customers + products from apps/api/src/db/seed-data

# three terminals:
npm run dev:api        # http://localhost:3000
npm run dev:worker     # background jobs: expiry, emails, sweeper
npm run dev:web        # http://localhost:5173
```

Tests: `npm test` runs the API tests (need `npm run db:up`) and the web component tests (`npm test -w apps/web`).

## Using the app

Open http://localhost:5173. The seed data (customers and products) is made up to cover the cases below.

| Email | Delivery | Pays in | Coupons |
|---|---|---|---|
| olivia@example.com | United Kingdom (20% VAT) | GBP | `WELCOME10` (whole order), `SOFA20` (furniture), `OLD15` (expired) |
| sean@example.ie | Ireland (23% VAT) | EUR | `TECH5` (electronics) |
| aoife@example.ie | Ireland (23% VAT) | **GBP** | none |
| james@example.co.uk | United Kingdom (20% VAT) | **EUR** | `SAVE12` (12.5%, whole order) |
| niamh@example.ie | Ireland (23% VAT) | EUR | `LOYAL25` (furniture), `GADGET10` (expired) |

- Pay takes you to a simulated bank page: Approve or Decline. The order page updates by itself when the
  webhook arrives.
- Refunds and confirmation emails are processed by the worker, and the simulation fails about 30% of first
  attempts on purpose (see `.env`) to show retries, so a refund can take a minute.
- **Orders** lists the orders of the email you last placed an order with on this device, unpaid and expired
  ones included. A real shop would show them after you sign in; sign-in is out of scope here, so placing an
  order is how the shop knows it's you. Placing an order with another email switches to that customer.

### Scenarios to try

| Scenario | How | What you'll see |
|---|---|---|
| Coupon on the whole order | Olivia, any items, `WELCOME10` (any letter case) | 10% off every line |
| Category coupon | Olivia, Oak Dining Table + Desk Lamp, `SOFA20` | Only the table is discounted |
| Coupon that matches nothing | Olivia, Desk Lamp only, `SOFA20` | "This coupon does not apply to any item in your cart" |
| Expired coupon | Olivia `OLD15`, or Niamh `GADGET10` | "This coupon has expired" |
| Someone else's coupon | Olivia with Sean's `TECH5` | "Not valid for your account" (the API doesn't reveal which codes exist) |
| Fractional discount and rounding | James, Desk Lamp, `SAVE12` | €34.99 − €4.37 (12.5%, rounded half up) + 20% VAT = €36.74 |
| Currency differs from delivery country | Aoife (Ireland, pays GBP) or James (UK, pays EUR) | GBP prices with Irish VAT, or EUR prices with UK VAT; the review explains it if you browsed with another country |
| Unknown customer | Any email not in the table | "We could not find a customer with this email address" |
| Low stock / last item | Rattan Side Table (1 left): order it, then order it again with another customer | The second order is refused until the first expires (stock returns) |
| Backorder | Noise-Cancelling Headphones or Scented Candle (0 in stock) | Can still be ordered; stock goes below zero |
| Out of stock | 4K Monitor | "Sold out", can't be added; the API refuses it too |
| Double click / retry | Click Place order twice quickly | One order (same Idempotency-Key) |
| Declined payment | Pay, then Decline at the bank | Attempt shown as failed; Pay is offered again |
| Paying past the 10 minutes | Click Pay near the end of the 10 minutes and wait at the bank | The order is not expired while you're at the bank: you get 15 minutes from the click, counted down on the bank and order pages. After that the bank page refuses, the attempt times out and the order expires |
| Expiry | Place an order and don't pay (set `ORDER_PAYMENT_TTL_SECONDS=60` in `apps/api/.env` and restart the API and worker to wait 1 minute instead of 10) | Order becomes Expired by itself, even with the browser closed; stock is released |
| Refund with retries | Pay, then Request refund | "Refund in progress", then "Refunded" after the worker's retries |
| Several unpaid orders | Place two orders without paying | Both are kept, each with its own deadline |

Covered by the automated tests rather than by hand: duplicate and badly signed webhooks, a payment that
succeeds after the order expired (refunded automatically), two customers buying the last item at the same
moment, Pay racing the expiry job, refunds that time out after the provider refunded, and email retries.

## Project layout

```
apps/api
  src/domain/        pure business logic (pricing, VAT) - no I/O, unit-tested
  src/modules/       orders, products, payments (simulated), notifications (simulated email)
  src/queue/         pg-boss setup + job contracts
  src/db/            pool, SQL migrations, seed
  src/server.ts      API process (stateless, horizontally scalable)
  src/worker.ts      worker process (jobs, independent of requests/browser)
apps/web             React UI: products, checkout/review, orders list, order details + actions
docs/                architecture diagram and notes
```

## API

| Method | Path | Purpose |
|---|---|---|
| GET  | /api/countries | Delivery countries with VAT rate and display currency (storefront "Deliver to" picker) |
| GET  | /api/products | Browse products |
| POST | /api/orders/quote | Price preview (review screen) |
| POST | /api/orders | Create order. Optional `Idempotency-Key` header: a repeat returns the same order |
| GET  | /api/orders | One customer's orders, newest first: `{ items, nextCursor }`. `?email=` required (there is no list of everyone's orders), `?limit=` 1-100 (default 20), `?cursor=` the previous page's `nextCursor` |
| GET  | /api/orders/:id | Order details, statuses, attempts |
| POST | /api/orders/:id/payments | Start a payment, returns the bank redirect URL (a repeat returns the same link) |
| POST | /api/orders/:id/refund | Request a full refund, 202 (processed by the worker; a repeat is accepted, not duplicated) |
| POST | /api/webhooks/payments | Payment result from the provider (signed) |
| POST | /api/simulated-bank/payments/:providerPaymentId/decision | Local simulation: the customer approves or declines at the bank |

## Documentation

- [Architecture](docs/architecture.md)
