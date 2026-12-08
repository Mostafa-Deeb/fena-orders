# Orders module (Fena full-stack assessment)

Node.js + TypeScript API, React (Vite) frontend, PostgreSQL, pg-boss background jobs.

> Status: **skeleton** - infrastructure wired, business logic marked `TODO`.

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

Tests: `npm test` (needs `npm run db:up`).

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
| GET  | /api/products | Browse products |
| POST | /api/orders/quote | Price preview (review screen) |
| POST | /api/orders | Create order. Optional `Idempotency-Key` header: a repeat returns the same order |
| GET  | /api/orders | List orders, newest first: `{ items, nextCursor }`. `?limit=` 1-100 (default 20), `?cursor=` the previous page's `nextCursor` |
| GET  | /api/orders/:id | Order details, statuses, attempts |
| POST | /api/orders/:id/payments | Start a payment, returns the bank redirect URL (a repeat returns the same link) |
| POST | /api/orders/:id/refund | Request a full refund, 202 (processed by the worker; a repeat is accepted, not duplicated) |
| POST | /api/webhooks/payments | Payment result from the provider (signed) |
| POST | /api/simulated-bank/payments/:providerPaymentId/decision | Local simulation: the customer approves or declines at the bank |

## Documentation

- [Architecture](docs/architecture.md)
