import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, type Order } from '../api';
import { Countdown } from '../components/Countdown';
import { AlertIcon, ArrowLeftIcon, ClockIcon } from '../components/icons';
import { OrderActions } from '../components/OrderActions';
import { OrderProgress } from '../components/OrderProgress';
import { ProductArt } from '../components/ProductArt';
import { StatusBadge } from '../components/StatusBadge';
import { Totals } from '../components/Totals';
import { errorMessage } from '../lib/errors';
import { flagOf, formatDateTime, formatMoney, humanize } from '../lib/format';

const POLL_MS = 2000;

/** Statuses whose result arrives later (bank webhook, refund worker), so the page keeps asking the API. */
const WAITING = new Set(['processing', 'refund_pending']);

export function OrderDetailsPage() {
  const { id = '' } = useParams();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setOrder(await api.order(id));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while waiting for the bank or the refund, or for the expiry job once the time to pay has passed
  // (still 'pending' for a few seconds, but no longer payable). Stops when the status settles or the page closes.
  const waiting =
    order !== null &&
    (WAITING.has(order.paymentStatus) ||
      (order.paymentStatus === 'pending' && !order.availableActions.includes('pay')));
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  if (!order) {
    return error ? (
      <p className="alert alert-error">
        <AlertIcon />
        {error}
      </p>
    ) : (
      <div className="card skeleton skeleton-tall" aria-busy="true" aria-label="Loading order" />
    );
  }

  const money = (minor: number) => formatMoney(minor, order.currency);

  return (
    <section className="order">
      <header className="page-head">
        <div>
          <Link to="/orders" className="back-link">
            <ArrowLeftIcon /> All orders
          </Link>
          <h1>
            Order <span className="mono">#{order.id.slice(0, 8)}</span>
          </h1>
          <p className="muted">Placed {formatDateTime(order.createdAt)}</p>
        </div>
        <div className="head-badges">
          {/* Order status and payment status; one badge when they say the same thing (refunded). */}
          <StatusBadge status={order.status} />
          {order.paymentStatus !== order.status && <StatusBadge status={order.paymentStatus} />}
        </div>
      </header>
      {error && (
        <p className="alert alert-error">
          <AlertIcon />
          {error}
        </p>
      )}

      <div className={`card status-card is-${order.paymentStatus}`}>
        <OrderProgress status={order.paymentStatus} />
        <StatusMessage order={order} onDeadline={load} />
        <OrderActions
          order={order}
          onPay={async () => {
            try {
              const { redirectUrl } = await api.startPayment(order.id);
              window.location.assign(redirectUrl); // to the (simulated) bank
            } catch (e) {
              void load(); // e.g. order_expired: show the order's real status next to the message
              throw e;
            }
          }}
          onRefund={async () => {
            await api.refund(order.id);
            await load(); // now refund_pending, so polling starts
          }}
        />
      </div>

      <div className="order-grid">
        <div className="card">
          <h2 className="card-title">Items</h2>
          <ul className="order-items">
            {order.items.map((item) => (
              <li key={item.productId}>
                <ProductArt product={{ name: item.productName, category: item.productCategory }} size="small" />
                <div className="order-item-info">
                  <span className="cart-line-name">{item.productName}</span>
                  <span className="muted small">
                    {item.quantity} × {money(item.unitPriceMinor)}
                    {item.discountMinor > 0 && <span className="line-discount">−{money(item.discountMinor)}</span>}
                  </span>
                </div>
                <span className="order-item-total">{money(item.lineTotalMinor)}</span>
              </li>
            ))}
          </ul>
          <Totals {...order} />
        </div>

        <div className="order-side">
          <div className="card">
            <h2 className="card-title">Details</h2>
            <dl className="details">
              <dt>Customer</dt>
              <dd>{order.customerEmail}</dd>
              <dt>Delivery</dt>
              <dd>
                <span aria-hidden="true">{flagOf(order.deliveryCountry)}</span> {order.deliveryCountry}
              </dd>
              <dt>Currency</dt>
              <dd>{order.currency}</dd>
              {order.paidAt && (
                <>
                  <dt>Paid</dt>
                  <dd>{formatDateTime(order.paidAt)}</dd>
                </>
              )}
              {order.refundedAt && (
                <>
                  <dt>Refunded</dt>
                  <dd>{formatDateTime(order.refundedAt)}</dd>
                </>
              )}
            </dl>
          </div>

          <div className="card">
            <h2 className="card-title">Payment attempts</h2>
            {order.paymentAttempts.length === 0 ? (
              <p className="muted small">No payment started yet.</p>
            ) : (
              <ol className="timeline">
                {order.paymentAttempts.map((a, i) => (
                  <li key={i} className={`timeline-item is-${a.status}`}>
                    <span className="timeline-dot" aria-hidden="true" />
                    <div>
                      <StatusBadge status={a.status} />
                      {a.failureReason && <span className="muted small"> {humanize(a.failureReason)}</span>}
                      <div className="muted small">{formatDateTime(a.createdAt)}</div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** One sentence explaining the current status. Words only: what the customer can do comes from availableActions. */
function StatusMessage({ order, onDeadline }: { order: Order; onDeadline: () => void }) {
  switch (order.paymentStatus) {
    case 'pending': {
      // After a decline or a timeout the order is back to 'pending'; say why, so it isn't missed.
      const last = order.paymentAttempts.at(-1);
      const lastFailed = last?.status === 'failed' || last?.status === 'timed_out';
      return order.availableActions.includes('pay') ? (
        <div className="status-message">
          {lastFailed && (
            <p className="alert alert-error" role="status">
              <AlertIcon />
              {last.status === 'failed'
                ? 'Your last payment was declined. You can try again.'
                : 'Your last payment was not approved in time. You can try again.'}
            </p>
          )}
          <p>
            <strong>Waiting for payment.</strong> Pay with your bank to confirm the order.
          </p>
          <p className="time-left">
            <ClockIcon /> Time left to pay:{' '}
            <Countdown until={order.expiresAt} from={order.createdAt} onElapsed={onDeadline} />
          </p>
        </div>
      ) : (
        <p className="status-message muted">The time to pay has passed. Updating…</p>
      );
    }
    case 'processing': {
      // The attempt waiting at the bank. Its window ends at the order's deadline at the latest (see payments.service).
      const atBank = [...order.paymentAttempts].reverse().find((a) => a.status === 'processing');
      return (
        <div className="status-message">
          <p>
            <strong>Payment started.</strong> Approve it at your bank; this page updates by itself.
          </p>
          {atBank && (
            <p className="time-left">
              <ClockIcon /> Time left to approve at your bank:{' '}
              <Countdown until={atBank.approvalExpiresAt} from={atBank.createdAt} onElapsed={onDeadline} />
            </p>
          )}
        </div>
      );
    }
    case 'paid':
      return (
        <p className="status-message">
          <strong>Paid {order.paidAt && formatDateTime(order.paidAt)}.</strong> A confirmation email is on its way.
        </p>
      );
    case 'expired':
      return (
        <p className="status-message">
          <strong>This order expired</strong> because it was not paid within 10 minutes. Its items were released.
        </p>
      );
    case 'refund_pending':
      return (
        <p className="status-message">
          <strong>Your refund has been requested.</strong> This page updates when it is done.
        </p>
      );
    case 'refunded':
      return (
        <p className="status-message">
          <strong>Refunded {order.refundedAt && formatDateTime(order.refundedAt)}.</strong> The money is on its way
          back to your bank.
        </p>
      );
  }
}
