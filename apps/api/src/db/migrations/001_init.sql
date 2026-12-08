-- ===== Existing data (owned by the Customers / Products modules) =====
CREATE TABLE customers (
  id                      TEXT PRIMARY KEY,
  name                    TEXT NOT NULL,
  email                   TEXT NOT NULL,
  delivery_country        TEXT NOT NULL CHECK (delivery_country IN ('GB', 'IE')),
  order_currency          TEXT NOT NULL CHECK (order_currency IN ('GBP', 'EUR')),
  completed_orders_count  INTEGER NOT NULL DEFAULT 0,
  abandoned_orders_count  INTEGER NOT NULL DEFAULT 0
);
-- Email lookup is case-insensitive.
CREATE UNIQUE INDEX customers_email_lower_idx ON customers (lower(email));

CREATE TABLE discount_coupons (
  customer_id          TEXT NOT NULL REFERENCES customers(id),
  code                 TEXT NOT NULL,
  expired              BOOLEAN NOT NULL DEFAULT false,
  discount_percentage  NUMERIC(5,2) NOT NULL CHECK (discount_percentage > 0 AND discount_percentage <= 100),
  category             TEXT NULL CHECK (category IN ('furniture', 'electronics')),
  PRIMARY KEY (customer_id, code)
);

CREATE TABLE products (
  id                               TEXT PRIMARY KEY,
  name                             TEXT NOT NULL,
  short_description                TEXT NOT NULL DEFAULT '',
  in_stock                         INTEGER NOT NULL,
  allow_selling_when_out_of_stock  BOOLEAN NOT NULL DEFAULT false,
  category                         TEXT NULL CHECK (category IN ('furniture', 'electronics')),
  price_gbp_minor                  INTEGER NULL CHECK (price_gbp_minor >= 0),
  price_eur_minor                  INTEGER NULL CHECK (price_eur_minor >= 0)
);

-- ===== Orders module =====
CREATE TABLE orders (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id                 TEXT NOT NULL REFERENCES customers(id),
  -- Snapshots: the order must not change if customer/product data changes later.
  customer_email              TEXT NOT NULL,
  delivery_country            TEXT NOT NULL CHECK (delivery_country IN ('GB', 'IE')),
  currency                    TEXT NOT NULL CHECK (currency IN ('GBP', 'EUR')),
  coupon_code                 TEXT NULL,
  coupon_discount_percentage  NUMERIC(5,2) NULL,
  coupon_category             TEXT NULL,
  -- Money, all integer minor units. BIGINT: 50 lines x 1000 units x an INTEGER price can pass the INTEGER max.
  -- Still exact in JS: the largest possible total (~1e14) is far below Number.MAX_SAFE_INTEGER (~9e15).
  subtotal_minor              BIGINT  NOT NULL,   -- before discount, excl. VAT
  discount_minor              BIGINT  NOT NULL,
  vat_rate_bps                INTEGER NOT NULL,   -- basis points: 2000 = 20%
  vat_minor                   BIGINT  NOT NULL,
  total_minor                 BIGINT  NOT NULL,   -- amount payable
  -- Order status (business view) and payment status (money view). State machine:
  --   pending --start payment--> processing --webhook succeeded--> paid --refund--> refund_pending --> refunded
  --   processing --webhook failed / approval window passed--> pending (customer may retry)
  --   pending --10 min after creation--> expired   (never while processing)
  status                      TEXT NOT NULL DEFAULT 'awaiting_payment'
                              CHECK (status IN ('awaiting_payment', 'confirmed', 'cancelled', 'refunded')),
  payment_status              TEXT NOT NULL DEFAULT 'pending'
                              CHECK (payment_status IN ('pending', 'processing', 'paid', 'expired',
                                                        'refund_pending', 'refunded')),
  idempotency_key             TEXT NULL UNIQUE,  -- protects against double-submit
  expires_at                  TIMESTAMPTZ NOT NULL,
  paid_at                     TIMESTAMPTZ NULL,
  refunded_at                 TIMESTAMPTZ NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX orders_customer_idx ON orders (customer_id, created_at DESC);
-- The orders list: newest first, one page at a time from a (created_at, id) cursor.
CREATE INDEX orders_created_idx ON orders (created_at DESC, id DESC);
-- Lets the expiry sweeper find due orders cheaply.
CREATE INDEX orders_pending_expiry_idx ON orders (expires_at) WHERE payment_status = 'pending';

CREATE TABLE order_items (
  order_id          UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id        TEXT NOT NULL REFERENCES products(id),
  product_name      TEXT NOT NULL,        -- snapshot
  product_category  TEXT NULL,            -- snapshot
  quantity          INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_minor  INTEGER NOT NULL,     -- excl. VAT, in order currency
  discount_minor    BIGINT  NOT NULL DEFAULT 0,
  line_total_minor  BIGINT  NOT NULL,     -- unit * qty - discount, excl. VAT
  PRIMARY KEY (order_id, product_id)
);

-- One row per payment the customer starts. The result arrives later by webhook.
CREATE TABLE payment_attempts (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id             UUID NOT NULL REFERENCES orders(id),
  provider_payment_id  TEXT NOT NULL UNIQUE,        -- the provider's id, used to match webhooks
  status               TEXT NOT NULL DEFAULT 'processing'
                       CHECK (status IN ('processing', 'succeeded', 'failed', 'timed_out')),
  failure_reason       TEXT NULL,
  redirect_url         TEXT NOT NULL,                -- returned again if the customer clicks Pay twice
  amount_minor         BIGINT  NOT NULL,
  approval_expires_at  TIMESTAMPTZ NOT NULL,         -- customer must approve at the bank before this
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX payment_attempts_order_idx ON payment_attempts (order_id, created_at);
-- At most one payment in progress per order.
CREATE UNIQUE INDEX payment_attempts_one_processing_idx ON payment_attempts (order_id) WHERE status = 'processing';
-- Lets the sweeper find attempts whose approval window has passed.
CREATE INDEX payment_attempts_processing_idx ON payment_attempts (approval_expires_at) WHERE status = 'processing';
-- The attempt whose money paid the order. Any other money that arrives later is refunded automatically,
-- so a customer refund must return exactly this payment.
ALTER TABLE orders ADD COLUMN paid_attempt_id UUID NULL REFERENCES payment_attempts(id);

-- Providers resend webhooks. Every event id is stored once; a repeat is ignored.
CREATE TABLE webhook_events (
  provider_event_id  TEXT PRIMARY KEY,
  type               TEXT NOT NULL,
  payload            JSONB NOT NULL,
  received_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One refund per payment, processed by a worker job with retries. Two reasons:
--   customer_request: the customer refunds a paid order (full refunds only => at most one per order)
--   late_payment:     money arrived after we gave up on the payment (order expired, or already paid by a
--                     newer attempt), so it is sent back automatically; the order itself doesn't change
CREATE TABLE refunds (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID NOT NULL REFERENCES orders(id),
  payment_attempt_id  UUID NOT NULL UNIQUE REFERENCES payment_attempts(id),  -- a payment is refunded at most once
  reason              TEXT NOT NULL CHECK (reason IN ('customer_request', 'late_payment')),
  amount_minor        BIGINT  NOT NULL,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  provider_refund_id  TEXT NULL,
  attempts            INTEGER NOT NULL DEFAULT 0,
  last_error          TEXT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at        TIMESTAMPTZ NULL
);
CREATE UNIQUE INDEX refunds_one_customer_refund_idx ON refunds (order_id) WHERE reason = 'customer_request';

-- Transactional outbox for emails: the row is written in the SAME transaction as the
-- payment, so a confirmation can never be lost even if the queue/worker is down.
CREATE TABLE email_notifications (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     UUID NOT NULL REFERENCES orders(id),
  type         TEXT NOT NULL CHECK (type IN ('order_confirmation')),
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at      TIMESTAMPTZ NULL,
  UNIQUE (order_id, type)   -- idempotency: one confirmation per order
);
CREATE INDEX email_notifications_pending_idx ON email_notifications (created_at) WHERE status = 'pending';
