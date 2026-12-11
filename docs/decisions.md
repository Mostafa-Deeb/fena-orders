# Technical decisions and assumptions

## Technical decisions

- **PostgreSQL.** Orders and money need transactions and row locks. Every state change is a conditional
  `UPDATE ... WHERE payment_status = ...`, so two requests, jobs or instances can never both win.
- **pg-boss for background jobs:** delayed jobs, retries with backoff and a scheduler, without adding Redis.
  Trade-off: extra database load at high volume (SQS or RabbitMQ later).
- **Separate API and worker processes,** scaled independently; neither keeps state in memory.
- **Payments confirmed only by a signed webhook,** never by the browser, as in open banking. Each event id is
  stored once, in the same transaction as the order update, because providers resend webhooks.
- **No external calls inside a transaction,** so a slow provider can't hold row locks.
- **Email outbox and refund worker,** both with retries: neither can delay or undo a payment, or be lost.
- **Expiry = delayed job + a sweep every minute + a check when paying:** on time, and survives lost jobs and
  restarts.
- **Money in integer minor units** (BIGINT totals), VAT in basis points, rounding half up. Orders keep a
  snapshot of prices, names and the coupon.
- **Idempotency** wherever a customer can repeat an action: an Idempotency-Key on order creation (refused if
  reused for a different cart), the same bank link for a second Pay, and our refund id sent to the provider.

## Business assumptions

**Pricing**
- VAT is the standard rate of the delivery country (GB 20%, IE 23%), applied after the discount.
- Orders are charged in the customer's `orderCurrency`, from that product's own price, with no conversion:
  open banking pays from a domestic account (Faster Payments in GBP, SEPA in EUR). A product with no price in
  that currency is refused (the seed has one, the Heritage Wall Clock); the real rule is a PM question.
- The order is charged the total the customer reviewed: if a price changed since, it is refused and the
  review shows the new total.
- An order with nothing to pay (a 100% coupon) is confirmed at once, since a bank payment of 0 isn't possible.
- One coupon per order, the customer's own and not expired. A category coupon discounts only matching items
  and is refused if nothing matches; one without a category applies to the whole order. Coupons stay reusable
  until marked expired, as the data has no "used" field.

**Customers and the shop**
- Visitors browse with a "Deliver to" country, without giving an email. Browsing prices include that
  country's VAT and are an estimate; the order uses the account's delivery country and currency, and the
  review shows the exact amounts and says when the account differs (e.g. Ireland paying GBP).
- A real shop would have the customer signed in. Authentication is out of scope, and orders need a known
  email (7.1), so placing an order stands in for signing in: the browser remembers that email, and "My orders"
  shows that customer's orders, unpaid and expired ones included. The API has no list of everyone's orders.
- Products without a category are shown as "Home & décor" (display only).

**Stock, payments and expiry**
- Stock is reserved when the order is created, under a row lock, and released on expiry or refund.
  Backorderable products may go below zero.
- An unpaid order expires 10 minutes after creation, even while the customer is at the bank (7.2 says
  "must"). The bank gives up to 5 minutes to approve, never past that deadline. A failed or unapproved
  payment returns the order to `pending`, or expires it if its time is up.
- The simulated bank answers each payment once, inside its window, enforced by the API. Money that arrives
  after the 10-minute deadline never pays the order: the order expires (if it hasn't already) and the money
  is refunded automatically, as is money for an order another attempt already paid. When a payment pays the
  order, any other payment still open at the bank is cancelled, so the customer can't pay twice.
- A customer may have several unpaid orders. There's no Cancel: the brief defines only paying and refunding,
  and an unpaid order releases its stock by itself.
- `completedOrdersCount` +1 on payment, `abandonedOrdersCount` +1 on expiry, each exactly once.

**Refunds and emails**
- A customer refund is full, once per order, and restocks the items. Refunds are retried 5 times and emails 8 times
  with backoff, then marked failed for follow-up (the order stays `refund_pending`: the money is still owed).
- Emails are at-least-once: a worker crash right after sending can send one twice.
- An email or refund job that hangs or whose worker dies is retried after 60 seconds, and the sweeper
  re-queues refunds still pending after 30 minutes and emails after 60 (longer than all their retries).

## Questions I would ask the Product Manager

- Can a product be sold in only one currency or country? If a price is missing, should it be converted,
  hidden or unavailable?
- Should customers choose a delivery address per order? Today the country belongs to the account.
- Can a coupon be used more than once? Should stock be held while the customer pays, and for how long?
- Is there a time limit for refunds? How long should we wait for a slow bank to settle?

## Known limitations

- **No authentication.** Anyone who orders with a customer's email then sees their orders on that device,
  and the orders API answers anyone who sends an email. Fix: a sign-in link or code (production-readiness.md).
- **Two countries, two currencies, no shipping,** as in the provided data. To expand, countries, prices and
  stock become rows (`countries`, `product_prices`, `warehouses`, `warehouse_stock`, `shipping_rates`), stock
  comes from a warehouse serving the delivery country, and the order gets a shipping line.
- **Unpaid orders reserve stock** for up to 10 minutes. Production: cap unpaid orders per customer and
  rate-limit order creation.
- **Personal coupons only.** Shared promo codes would need a `coupons` table with usage limits and a
  `redemptions` table.
- **Countdowns use the customer's clock;** the server still decides expiry.
- **Simulated:** payments, the bank and email. Bank settlement and reconciliation are documented, not built.
