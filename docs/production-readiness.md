# Production readiness

- **Auth**: customers sign in with a one-time code or link sent to their email (they already exist, so this
  is a sign-in, not a registration). Orders are then scoped to the signed-in customer instead of "the email
  this browser remembers", and an admin role handles order management.
- **Payments**: a real open banking provider with signed webhooks, plus:
  - **Settlement delays**: after the customer approves, some payments take time to settle (UK Faster
    Payments usually seconds but up to 2 hours; standard SEPA transfers the next business day). That clashes
    with a strict 10-minute expiry, so it is a PM decision: count an order as paid once the bank has
    authorised it and settle later, or keep expiring and refund late money as today.
  - **Reconciliation job**: if a webhook never arrives, a worker asks the provider for the payment status.
    The sweeper would also ask before timing out a payment, and the deadline would be checked against the
    bank's approval time rather than when the webhook arrives, so a customer who approved at 9:59 but whose
    webhook was delayed is paid rather than refunded. (Today late money is refunded automatically.)
  - **Cancel at the provider**: when one payment pays an order, any other one still open is cancelled in our
    database today; production also calls the provider's cancel endpoint, so the bank refuses it.
- **Email**: a real provider and templates, with the notification id as its idempotency key so a retry
  can't send the same email twice.
- **Refunds**: a support queue for refunds that failed after all retries (the money is still owed).
- **Infrastructure**: containers, managed Postgres with backups, separate API and worker deployments,
  autoscaling, a secrets manager (webhook secret, DB credentials), CI/CD with migrations as a release step.
- **Observability**: structured logs with request and order ids, metrics (orders, payment failures, queue
  depth, retries), tracing, and alerts on failed emails and refunds, webhooks for unknown payments (all
  logged today) and rejected webhook signatures.
- **Security**: input limits, CORS, Helmet, dependency scanning (rate limiting and GDPR are under Scaling).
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
