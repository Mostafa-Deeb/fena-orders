# Production readiness

- **Customer verification**: today placing an order is what makes the browser remember a customer's email
  and show "My orders". In production, verify the email itself before showing orders or pre-filling
  checkout: send a one-time code or a sign-in link to the customer's address (the brief requires the customer
  to exist already, so this is a sign-in, not a registration).
- **Auth**: customer authentication, orders scoped to the signed-in customer, an admin role for order management.
- **Payments**: a real open banking provider with signed webhooks, plus:
  - **Settlement delays**: after the customer approves, some payments take time to settle (UK Faster
    Payments usually seconds but up to 2 hours; standard SEPA transfers the next business day). The order
    would stay `processing` until settled, with a maximum wait (e.g. 3 days) before cancelling.
  - **Reconciliation job**: if a webhook never arrives, a worker asks the provider for the payment status.
    The sweeper would also ask before timing out a payment, so a customer who approved at 14:59 but whose
    webhook was delayed is paid rather than refunded. (Late money is already refunded automatically.)
- **Email**: a real provider, templates, and alerts for notifications that failed after all retries.
- **Refunds**: an alert and a support queue for refunds that failed after all retries.
- **Infrastructure**: containers, managed Postgres with backups, separate API and worker deployments,
  autoscaling, a secrets manager (webhook secret, DB credentials), CI/CD with migrations as a release step.
- **Observability**: structured logs with request and order ids, metrics (orders, payment failures, queue
  depth, retries), tracing, alerts.
- **Security**: rate limiting, input limits, CORS, Helmet, dependency scanning, GDPR handling of customer emails.
- **Scaling**, added as load requires (dashed boxes in the [architecture diagram](architecture.md)):
  - **Traffic**: browsing is most of it, and the product and country lists are the same for everyone, so
    they go behind a CDN or HTTP cache with a short lifetime (e.g. 60 seconds). Rate limiting and a WAF at
    the edge stop bots from creating orders that hold stock.
  - **Database connections**: a pooler (PgBouncer), since every API and worker instance opens connections
    and Postgres has a hard limit.
  - **Read replica** for read-only queries: product browsing, order details and order history. Writes and
    locks stay on the primary: creating orders (stock is locked there), payments, webhooks, refunds and the
    workers. A replica runs slightly behind, so browsing may show stock a moment old; that's safe, because
    the order transaction checks stock on the primary. Right after placing or paying, the order page reads
    from the primary so the customer sees their new status.
  - **Background work**: a dedicated queue (SQS or RabbitMQ) instead of pg-boss, so job traffic doesn't
    compete with checkout for the database; a separate queue and workers per job type, so a slow email
    provider can't delay refunds or expiry; dead-letter queues with alerts.
  - **Data**: partition the tables that only grow (orders, payment attempts, webhook events, emails) by
    month; keep webhook events only as long as providers resend them; archive old orders; delete personal
    data on request (GDPR). Product listing and search move to the server (paging, then Postgres full-text
    search or a search engine), since today the shop filters the whole catalogue in the browser. Reports
    run on a separate copy of the data. Point-in-time backups and a standby in another zone.
  - **A very popular product**: in a flash sale every order locks the same product row, so orders queue
    behind each other. Locks are already short (no provider calls inside the transaction); beyond that,
    accept orders into a queue and confirm them in order, or split that product's stock into several
    counters.
- **Testing**: E2E tests (Playwright), a load test for concurrent orders of low-stock items, and indexes
  reviewed under real load.
