import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, type OrderSummary } from '../api';
import { AlertIcon, BoxIcon } from '../components/icons';
import { StatusBadge } from '../components/StatusBadge';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { errorMessage } from '../lib/errors';
import { formatDateTime, formatMoney } from '../lib/format';
import { useCustomer } from '../state/customer';

/**
 * "My orders": only the customer's own orders, never everyone's (the API requires the email too).
 * The email is remembered on this device once one of the customer's orders has been paid (see state/customer),
 * so a refresh keeps showing them. There is no lookup by typing an email: that would show anyone's orders to
 * whoever types their address. Without a remembered email, nothing is listed.
 */
export function OrdersPage() {
  const { email, forget } = useCustomer();
  return email ? <MyOrders email={email} onForget={forget} /> : <NoCustomerYet />;
}

function NoCustomerYet() {
  return (
    <section className="empty">
      <span className="empty-icon" aria-hidden="true">
        <BoxIcon />
      </span>
      <h1>Your orders will appear here</h1>
      <p className="muted">
        After you pay for an order on this device, we remember your email and show your orders here. Until then,
        open an order from the link you were taken to after checkout.
      </p>
      <Link to="/" className="btn btn-primary">
        Start shopping
      </Link>
    </section>
  );
}

function MyOrders({ email, onForget }: { email: string; onForget: () => void }) {
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const navigate = useNavigate();

  // First page for this customer. Switching customer cancels the older request's result.
  useEffect(() => {
    let cancelled = false;
    setOrders(null);
    setError(null);
    api
      .orders({ email })
      .then((page) => {
        if (cancelled) return;
        setOrders(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [email, reload]);

  // "Load more" appends the next page from the cursor the API gave us.
  const loadMore = useAsyncAction(async (cursor: string) => {
    const page = await api.orders({ email, cursor });
    setOrders((prev) => [...(prev ?? []), ...page.items]);
    setNextCursor(page.nextCursor);
  });

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>My orders</h1>
          <p className="muted">
            Showing orders for <strong>{email}</strong> (remembered on this device).{' '}
            <button type="button" className="link-btn" onClick={onForget}>
              Not you?
            </button>
          </p>
        </div>
      </header>

      {orders === null && !error && <div className="card skeleton skeleton-tall" aria-busy="true" />}

      {orders?.length === 0 && (
        <div className="empty">
          <span className="empty-icon" aria-hidden="true">
            <BoxIcon />
          </span>
          <h2>No orders yet</h2>
          <p className="muted">Orders you place with {email} will show up here.</p>
          <Link to="/" className="btn btn-primary">
            Start shopping
          </Link>
        </div>
      )}

      {orders && orders.length > 0 && (
        <div className="card table-card">
          <table className="orders-table">
            <thead>
              <tr>
                <th>Order</th>
                <th className="hide-sm">Placed</th>
                <th className="num">Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} onClick={() => navigate(`/orders/${o.id}`)}>
                  <td>
                    <Link to={`/orders/${o.id}`} className="mono" onClick={(e) => e.stopPropagation()}>
                      #{o.id.slice(0, 8)}
                    </Link>
                    <div className="show-sm muted small">{formatDateTime(o.createdAt)}</div>
                  </td>
                  <td className="hide-sm muted">{formatDateTime(o.createdAt)}</td>
                  <td className="num">{formatMoney(o.totalMinor, o.currency)}</td>
                  <td>
                    <StatusBadge status={o.paymentStatus} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(error ?? loadMore.error) && (
        <p className="alert alert-error" role="alert">
          <AlertIcon />
          {error ?? loadMore.error}
        </p>
      )}
      <div className="center">
        {nextCursor && orders && (
          <button className="btn btn-secondary" onClick={() => void loadMore.run(nextCursor)} disabled={loadMore.pending}>
            {loadMore.pending && <span className="spinner" aria-hidden="true" />}
            {loadMore.pending ? 'Loading…' : 'Load more'}
          </button>
        )}
        {orders === null && error && (
          <button className="btn btn-secondary" onClick={() => setReload((n) => n + 1)}>
            Try again
          </button>
        )}
      </div>
    </section>
  );
}
