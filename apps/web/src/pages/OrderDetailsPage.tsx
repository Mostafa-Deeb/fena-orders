import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';

/**
 * TODO:
 *  - show items, discount, VAT, total, order + payment status, payment attempts
 *  - countdown to expiresAt while pending (display only -- expiry is enforced by the server)
 *  - actions from the API's `availableActions`:
 *      "Pay" -> api.startPayment() -> window.location = redirectUrl (simulated bank)
 *      "Refund" -> api.refund() -> shows "Refund in progress" until the worker finishes
 *  - while paymentStatus is 'processing' or 'refund_pending': show a waiting state and poll
 *    every ~2s, because the result arrives by webhook / worker, not in the response
 */
export function OrderDetailsPage() {
  const { id } = useParams();
  const [order, setOrder] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (id) api.order(id).then(setOrder).catch((e: Error) => setError(e.message));
  }, [id]);

  if (error) return <p className="error">{error}</p>;
  if (!order) return <p>Loading…</p>;

  return (
    <section>
      <h1>Order {id?.slice(0, 8)}</h1>
      <pre className="card">{JSON.stringify(order, null, 2)}</pre>
    </section>
  );
}
