# Technical decisions and assumptions

## Technical decisions

- **PostgreSQL.** Orders and money need transactions and row locks. Every state change is a conditional
  `UPDATE ... WHERE payment_status = ...`, so concurrent requests, jobs and instances can never both win.
- **pg-boss for background jobs.** Delayed jobs, retries with backoff, a scheduler and safe use by many
  workers, without adding Redis. Trade-off: extra database load at high volume (SQS or RabbitMQ later).
- **Separate API and worker processes,** scaled independently. Neither keeps state in memory.
- **Payments confirmed only by a signed webhook,** never by the browser, as in real open banking. Each event
  id is stored once, in the same transaction as the order update, because providers resend webhooks.
- **No external calls inside a transaction.** Provider calls happen before or after it, so a slow provider
  can't hold row locks.
- **Transactional outbox for emails** and **refunds in a worker** with retries: neither can delay or undo a
  payment, and neither is lost if the queue is down for a moment.
- **Expiry = delayed job + a sweep every minute + a check when paying.** Exact timing, survives lost jobs and
  restarts, and stays correct if both run late.
- **Money as integer minor units** (BIGINT totals), VAT in basis points, rounding half up. Orders keep a
  snapshot of prices, names and the coupon, so later product changes don't alter them.
- **Idempotency** everywhere a customer can repeat an action: an Idempotency-Key on order creation (reusing it
  for a different cart is refused), the same bank link for a second Pay, "accepted" for a second Refund, and our
  refund id sent to the provider.

## Business assumptions

**Pricing**
- VAT is the standard rate of the order's delivery country (GB 20%, IE 23%), applied once, after the discount.
- An order is charged in the customer's `orderCurrency`, from that product's own price; nothing is converted.
  We read `orderCurrency` as the currency of the account they pay from: open banking runs on domestic networks
  (Faster Payments in GBP, SEPA in EUR). Both price fields are optional in the data; if one is missing the API
  refuses that item rather than guess (a safety net; the real rule is a question below).
- The order is charged the total the customer reviewed: checkout sends it, and if a price changed since, the
  order is refused and the review shows the new total.
- An order with nothing to pay (e.g. a 100% coupon, which the data allows) is confirmed at once, since a bank
  payment of 0 isn't possible; refunding it completes at once and restocks the items.
- One coupon per order, belonging to the customer and not expired. A category coupon discounts only matching
  items and is refused if nothing matches; a coupon without a category applies to the whole order. Coupons
  stay reusable until marked expired, as the data has no "used" field.

**Customers and the shop**
- Visitors pick a "Deliver to" country to browse without giving an email; prices are shown with that
  country's VAT, as UK and EU consumer pricing requires. The order itself always uses the delivery country and
  currency on the customer's account, and the checkout review says when they differ.
- Browsing prices use the "Deliver to" country's VAT and usual currency, an estimate. The exact price for the
  customer's account (its own currency and delivery country) is shown at review, before anything is charged;
  for accounts where they differ (e.g. Ireland paying GBP), the review says so.
- In a real shop the customer would be signed in. Authentication is out of scope, and the brief refuses
  orders for unknown emails (7.1), so placing an order stands in for signing in: the browser remembers that
  email, and "My orders" shows that customer's orders (unpaid and expired ones included, as 7.5 and 7.2 ask).
  The API requires the email and has no list of everyone's orders.
- Products without a category are shown as "Home & décor" (display only; category coupons follow the data).
- The seed data is ours, designed to cover the README's "Scenarios to try".

**Stock, payments and expiry**
- Stock is reserved when the order is created (under a row lock) and released on expiry or refund. Products
  that allow backorders may go below zero.
- 10 minutes to start paying. Once Pay is clicked, the order doesn't expire: the bank approval has 15 minutes
  from the click. A failed or unapproved payment returns the order to `pending`, or expires it at once if its
  10 minutes are over. Both deadlines are shown as countdowns from the API's own values.
- A payment that succeeds after the order expired, or after another attempt already paid, is refunded
  automatically.
- A customer may have several unpaid orders, each with its own deadline. There's no Cancel button: the brief
  defines only paying and refunding, and an unpaid order releases its stock by itself after 10 minutes.
- `completedOrdersCount` +1 on payment, `abandonedOrdersCount` +1 on expiry, each exactly once.

**Refunds and emails**
- Refunds are full, once per paid order, and restock the items. A failed refund is retried 5 times with
  backoff, then marked failed for follow-up while the order stays `refund_pending` (the money is still owed).
- Confirmation emails are retried with backoff, then marked failed for follow-up.

## Questions I would ask the Product Manager

- Can a product be sold in only one currency or one country? If a price is missing, should it be converted,
  hidden or unavailable? (Real platforms decide availability per country or warehouse.)
- Should customers choose a delivery address per order? Today the delivery country belongs to the account, as
  in the provided data.
- Can a coupon be used more than once? Should stock be held while the customer pays, and for how long?
- Is there a time limit for refunds? How long should we wait for a slow bank to settle a payment?

## Known limitations

- **No authentication or email verification.** Anyone who places an order with a customer's email then sees
  that customer's orders on that device, and the orders API answers anyone who calls it with an email.
  The fix is a sign-in link or code sent to the email (see production-readiness.md).
- **Two countries, two currencies, no shipping.** Countries and VAT are constants and prices are one column
  per currency, mirroring the provided data. To expand, they become rows (`countries`, `product_prices`,
  `warehouses`, `warehouse_stock`, `shipping_rates`), stock is taken from a warehouse that serves the delivery
  country, and the order gets a shipping line.
- **No per-country availability or currency conversion,** for the same reason; both are PM questions above.
- **Unpaid orders reserve stock,** so many orders could hold low-stock items for 10 minutes at a time.
  Production: cap unpaid orders per customer and rate-limit order creation.
- **Personal coupons only,** as in the provided data. Shared promo codes would need a platform-wide `coupons`
  table with usage limits and a `redemptions` table.
- **Countdowns use the customer's clock.** If it is a few minutes wrong, the countdown is too; the server
  still decides when an order expires and refuses a late payment. Syncing to server time would fix it.
- **Re-seeding** an existing database resets stock and ignores stock held by open orders (development only;
  the README says to reset the database instead).
- **Simulated:** payments, the bank and email. The simulated provider sends each webhook once, and bank
  settlement and reconciliation are documented rather than built.
