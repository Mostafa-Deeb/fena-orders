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

Open http://localhost:5173. Seeded customers to check out with:

| Email | Account | Coupons |
|---|---|---|
| olivia@example.com | UK delivery, pays GBP | `WELCOME10`, `SOFA20` (furniture), `OLD15` (expired) |
| sean@example.ie | Ireland delivery, pays EUR | `TECH5` (electronics) |
| aoife@example.ie | Ireland delivery, pays GBP | none |

- Pay takes you to a simulated bank page: Approve or Decline. The order page updates by itself when the
  webhook arrives.
- Refunds and confirmation emails are processed by the worker, and the simulation fails about 30% of first
  attempts on purpose (see `.env`) to show retries, so a refund can take a minute.
- **Orders** lists your orders once one of them has been paid on this device. A real shop would show them
  after you sign in; sign-in is out of scope here, so a paid order is how the shop knows it's you. Until then,
  open an order from the page checkout takes you to.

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
