import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney, type OrderSummary } from '../api';

export function OrdersPage() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // TODO: "Load more" button using page.nextCursor
    api.orders().then((page) => setOrders(page.items)).catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <p className="error">{error}</p>;

  return (
    <section>
      <h1>Orders</h1>
      {orders.length === 0 && <p className="muted">No orders yet.</p>}
      <ul className="list">
        {orders.map((o) => (
          <li key={o.id}>
            <Link to={`/orders/${o.id}`}>{o.id.slice(0, 8)}</Link>
            <span>{o.customerEmail}</span>
            <span>{formatMoney(o.totalMinor, o.currency)}</span>
            <span className={`badge ${o.paymentStatus}`}>{o.paymentStatus}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
