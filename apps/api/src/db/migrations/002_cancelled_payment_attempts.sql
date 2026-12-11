-- A payment still open at the bank is cancelled when another payment pays the order first,
-- so the customer can't be charged twice for one order.
ALTER TABLE payment_attempts DROP CONSTRAINT payment_attempts_status_check;
ALTER TABLE payment_attempts ADD CONSTRAINT payment_attempts_status_check
  CHECK (status IN ('processing', 'succeeded', 'failed', 'timed_out', 'cancelled'));
