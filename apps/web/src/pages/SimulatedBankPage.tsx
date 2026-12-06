import { useParams, useSearchParams } from 'react-router-dom';

/**
 * LOCAL SIMULATION ONLY: stands in for the customer's bank app (open banking redirect).
 *
 * TODO:
 *  - show "Approve payment" / "Decline" buttons
 *  - on click: api.bankDecision(providerPaymentId, 'approve' | 'decline')
 *  - then navigate back to /orders/:orderId (from the ?orderId= query param), where the order page
 *    shows "Processing..." and polls until the webhook updates the status
 *  - label it clearly as a simulation
 */
export function SimulatedBankPage() {
  const { providerPaymentId } = useParams();
  const [params] = useSearchParams();
  return (
    <section className="card">
      <h1>Simulated bank</h1>
      <p className="muted">
        Payment {providerPaymentId} for order {params.get('orderId')?.slice(0, 8)}. TODO: approve / decline.
      </p>
    </section>
  );
}
