# AI-assisted development

## Tools

**Claude Code** (in VS Code), for analysing the brief, research, code and tests, reviews, and running the app.

## How I worked with it

I used it as a fast pair engineer that I supervised. It drafted most of the code and tests from plans I agreed
to. I made the product and design calls, questioned its suggestions, reviewed the code file by file, and tried
every flow in the browser. When it found a bug, I asked for a failing test first, so the fix is proven.

## Examples

Quoted prompts are my own messages, lightly edited for typos.

### 1. Planning the whole app before writing code

Before any code, I had Claude turn the brief into a plan I could review: what the assessment is really testing,
the missing requirements (each with an assumption for me to decide), the order state machine, and a build order
with the risky backend first. We then drew the production architecture and went through the database tables
together. I questioned parts of it, such as how coupons that apply to the whole shop should work, before
anything was built. Coding started only after that, one module at a time, and each payment function was
designed and challenged before it was written (example 3).

### 2. Payments work like open banking, not like a card charge

The first architecture had the API charging the customer directly. I pushed back: "In the real world, payments
are confirmed by webhooks from the provider. It won't charge the customer directly; you wait for a webhook. So
how will it work?" Now the API creates the payment and returns a bank redirect, the customer approves at the
bank, and a signed webhook confirms it. I also asked what happens if the bank takes days to send the money,
which became the settlement and reconciliation section in production readiness.

### 3. Design review, one payment function at a time

Before the payment code, I set what each function must handle:
- "Handle the user clicking Pay more than once, and the order expiring while they're paying." A second Pay
  returns the same bank link; a click after the deadline expires the order on the spot.
- "Handle duplicate events and late success webhooks." Each event is stored once; money arriving after the
  order expired is refunded automatically.
- "Handle refund failures with retries, and refunding twice." Claude added the case the database can't catch:
  the provider refunds, then the worker crashes before saving. Our refund id is now the provider's idempotency
  key, and the simulated provider "loses responses" so the case is tested.

### 4. Reviewing the code it wrote

Reading the pricing module, I noticed `mergeLines` looped twice: "Can't it be done in one loop?" It now is.
Claude flagged that a huge order could overflow the INTEGER money columns, so I asked it to cap order lines,
check quantities after merging duplicates, and move totals to BIGINT, with tests. It also flagged NUMERIC
coupon percentages arriving as strings; we checked, the parser already handled it, so we added tests instead of
changing working code.

### 5. Bugs the AI found, including in its own code

- Claude noticed its own earlier code could queue duplicate jobs: pg-boss's `singletonKey` does nothing on the
  default queue policy. The test showed three jobs, then one after switching to the `stately` policy.
- "Find race conditions between payment and expiry." None could lose money, thanks to conditional updates. I
  asked for a deterministic test of Pay racing the expiry job: it holds a row lock to force both orderings, and
  removing either protection makes it fail.
- "Before commit, study any edge cases or race conditions." Four found and fixed with tests: malformed JSON
  gave a server error; a reused Idempotency-Key with a different cart returned the first order; a price change
  after review went unnoticed; and a 100% coupon created an order that could never be paid.

### 6. Product decisions it couldn't make for me

- **Prices before we know the customer.** Claude suggested showing both currencies or asking for the email
  first. I wanted visitors to browse freely, so the shop has a "Deliver to" country with VAT-inclusive prices,
  like UK and EU shops. When I noticed an account's country and currency can differ, I kept browsing prices as
  an estimate rather than overcomplicate it; the review shows the exact amount.
- **Where "unavailable" comes from.** Claude assumed a product could be unavailable in a currency. I asked:
  "Who said a product won't be available in euros or pounds?" Real shops decide availability by the warehouse
  serving a country; research confirmed Shopify, BigCommerce and WooCommerce work per country. I kept the code
  to the brief and made it a question for the Product Manager.
- **Who sees which orders.** "In 7.1, an order can't be created for an unknown email, so the customer already
  exists, almost like being signed in." The API requires the email, and the browser remembers it when an order
  is placed, not paid, so expired orders stay visible.

### 7. Questioning an edge case the AI called acceptable

While checking the final changes, Claude reported an edge case it considered acceptable: an older payment
approved late could pay the order while a newer one was still open at the bank, so the customer could be
charged twice and then refunded. I asked it to walk me through it step by step, then decided to close it: when
one payment pays the order, any other open payment is now cancelled and the bank refuses it. The test was
checked by removing the fix and watching it fail.

### 8. A fresh session to review the work

The session that built the app knew every decision behind it, so it wasn't a neutral reviewer of its own work.
On the last day I opened a new session with no history and asked it to review the app against the brief: "Read
the assignment, then review the orders app against it: see if something is missing, if we are overcomplicating
something, if there is a race condition or an edge case we don't handle. Divide it into sub-agents to make it
faster." With fresh context, it found two real bugs, each reproduced with a test before the fix: a repeated
request for the last item got "out of stock" instead of its own order, and the bank's "answer once" rule was
enforced only by the page's buttons. It also questioned one of my decisions instead of taking it as given: 7.2
says unpaid orders *must* expire at 10 minutes, while I let an order at the bank stay open longer. The brief's
wording wins, so the bank window now ends at the order's deadline. I then had the original session check the
new session's fixes the same way: it confirmed them, and caught a wrong sentence in the docs and a build file
about to be committed.

## How I verified the AI's work

- Tests on a real Postgres database, not mocks, for every order and payment flow, plus UI component tests.
- For the key tests, the protection was removed on purpose to check the test fails.
- I walked through every README scenario in a browser, on desktop and phone. That caught a blank page in
  newer Chrome, a cart drawer left open after navigating, and phone layout bugs.
- I ran the deadlines live with short timers, which showed the customer couldn't see the bank's deadline;
  both pages now count it down.

## Suggestions I rejected

- An access token for the orders API: custom authentication the brief puts out of scope.
- Remembering order ids per device: too complex once several customers share a browser.
- Hiding Pay in the last 30 seconds: the bank owns the approval window, and a last-second payment is already
  refunded automatically.
