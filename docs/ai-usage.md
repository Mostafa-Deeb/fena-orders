# AI-assisted development

## Tools

**Claude Code** (in VS Code) for requirements analysis, research, implementation, review and testing.

## How I used it

I used AI as a pair engineer, not an autopilot. I made the business and design decisions, reviewed every
change before keeping it, and checked the results with tests and by running the app in a browser.

| Stage | How AI helped | What stayed with me |
|---|---|---|
| Requirements | Listed missing or unclear rules with options | Choosing the assumptions ([decisions.md](decisions.md)) |
| Research | Open banking behaviour, how e-commerce platforms handle currencies and availability | Deciding what to build and what to document |
| Implementation | Drafted modules, tests and the UI from my plans | Reviewing, challenging and refining each part |
| Review | Looked for race conditions, edge cases and its own mistakes | Deciding which findings mattered and how to fix them |

## Examples

Quoted prompts are my own messages, lightly edited for typos and grammar.

### 1. Requirements: finding the gaps, and correcting an assumption

I asked Claude Code to analyse the brief before writing any code. It listed the gaps, each with a suggested
assumption: VAT before or after the discount, coupon reuse, when stock is reserved, refunds, email retries.

One suggestion I changed: it read *"existing customers and products are provided as initial data"* as a
missing attachment and drafted a message asking for the file. I asked: "Are you sure they meant they will
send us a file? Couldn't 'initial data' mean seed data that we create ourselves?" Section 8.2 asks for setup
instructions "including any required dependencies and initial data", which points to the data being mine
to provide. I built seed data designed around the edge cases, and the README turns them into
"Scenarios to try" for the reviewer.

### 2. Payment design: webhooks, not direct charges

The first architecture draft had the API charging the customer directly.

**My prompt:** "In the real world, payments are confirmed through webhooks from the provider. It won't charge
the customer directly; you wait for a webhook. So how will it work?"

**Result:** Payments now follow open banking: the API only creates the payment and returns a bank redirect,
the customer approves at the bank, and a signed webhook confirms the result. Starting a payment stays in the
API (the customer is waiting for the link); refunds moved to a worker with retries. The local simulation
follows the same flow: a simulated bank page and a provider that sends real signed webhooks.

### 3. Design review before writing the payment code

I went through the planned payment functions one by one and challenged each.

- **"Handle the user clicking Pay more than once, and the order expiring while they're paying."** The order
  itself became the idempotency key: a second Pay returns the same bank link, and a click after the
  deadline expires the order on the spot.
- **"Handle duplicate events and late success webhooks."** Duplicates were covered; I decided to build late
  successes: money arriving after the order expired, or after another attempt paid, is refunded automatically.
- **"Handle refund failures, with retries, and refunding twice."** The AI found the one case our database
  can't catch: the provider refunds, then the worker crashes before saving. Our refund id is now sent as an
  idempotency key, and the simulated provider "loses responses" so the case is tested.

### 4. Implementation review: pricing and money columns

Reviewing the pricing module and the schema, we found that a very large order could overflow the INTEGER
money columns, and that `mergeLines` looped twice.

**My prompts:** "Cap the number of order lines in the request schema, and check the max quantity per product
after merging duplicates, so a huge order gets a clear 422 instead of a database overflow. Add a test."
Then: "Change the money columns on orders and order_items to BIGINT." And: "mergeLines loops to group by
product and then maps again to build the objects. Can't it be done in one loop?"

**Result:** Order lines and quantities are capped (checked after merging, so two lines of 600 can't pass a
limit of 1000), totals are BIGINT (still exact in JavaScript, with a test for a total in the trillions), and
`mergeLines` is a single loop. The AI had also flagged NUMERIC coupon percentages as a coming bug (Postgres
returns them as strings); checking the code showed the parser already handled it, so we added tests to keep
it that way rather than "fixing" working code.

### 5. Review: race conditions, and a bug in the AI's own code

**My prompt:** "Find race conditions between payment and expiry."

**Result:** No race could lose money: both sides change the order only through conditional updates, and locks
are always taken in the same order. Two smaller findings: an order could show "pending" for a minute after a
late failed payment (now expired in the same transaction), and the Pay-versus-expiry race had no test. I
asked for a deterministic one: it forces both orderings with a held row lock or a slowed provider, and
removing either side's protection makes it fail.

While building refunds, the AI also flagged a bug in its own earlier code: pg-boss's `singletonKey` does
nothing on the default queue policy, so duplicate jobs were possible. My prompt: "Switch the email and refund
queues to a policy that enforces it, and add a test that enqueuing the same refund twice creates one job."
The test failed first (three jobs), then passed with the `stately` policy.

### 6. Product decisions in the UI

- **Prices before we know the customer.** Currency belongs to the customer, who is only known at checkout.
  The AI suggested showing both prices or asking for the email first. I wanted visitors to browse without an
  email, and settled on a "Deliver to" country with prices including that country's VAT, as real UK and EU
  shops show them.
- **Where does "unavailable" come from?** I asked who said a product could be unavailable in a currency:
  nobody had; the brief only marks prices optional. I pointed out that real shops decide availability by the
  warehouse serving a country, and asked for research. Shopify, BigCommerce and WooCommerce all decide it per
  country and convert missing prices. I kept the code simple and made it a question for the Product Manager.
- **Who sees which orders.** "In 7.1, an order can't be created for an unknown email, so the customer must
  already exist, almost like being logged in." No one should see other people's orders: the API requires the
  email, and the browser remembers it when an order is placed, so unpaid and expired orders stay visible.
  Real verification (a sign-in link) is documented for production.

## How I verified the AI's work

- Automated tests on a real Postgres database, not mocks, for every order and payment flow, plus web
  component tests.
- For the most important tests, I had the protection removed on purpose to confirm the test fails without it.
- Ran every README scenario against the running API, and walked through the app in a browser on desktop and
  phone widths. These runs caught real issues: a blank page in newer Chrome, a cart drawer left open after
  navigating, and layout problems on phones.
- Ran the payment deadlines live with shortened timers, to confirm the 10-minute and 15-minute rules end to
  end.
- Rejected suggestions when they added more than they were worth: a payment-based access token for the orders
  API (custom authentication the brief puts out of scope), and remembering order ids per device (too complex
  once several customers share a browser).
