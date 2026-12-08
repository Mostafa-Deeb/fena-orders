import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type Order } from '../api';
import { AlertIcon, BankIcon, CheckIcon, InfoIcon, LockIcon, XIcon } from '../components/icons';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { errorMessage } from '../lib/errors';
import { formatMoney } from '../lib/format';

/**
 * LOCAL SIMULATION ONLY: stands in for the customer's bank app (open banking redirect).
 * The decision goes to the simulated provider, which sends the signed webhook to our API about a second
 * later. The order page then shows "processing" and polls until that webhook has been handled.
 */
export function SimulatedBankPage() {
  const { providerPaymentId = '' } = useParams();
  const [params] = useSearchParams();
  const orderId = params.get('orderId');
  const navigate = useNavigate();
  const [order, setOrder] = useState<Order | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (orderId) api.order(orderId).then(setOrder).catch((e) => setLoadError(errorMessage(e)));
  }, [orderId]);

  const decide = useAsyncAction(async (decision: 'approve' | 'decline') => {
    await api.bankDecision(providerPaymentId, decision);
    navigate(`/orders/${orderId}`);
  });

  if (!orderId) return <p className="alert alert-error">This payment link is missing its order.</p>;

  return (
    <section className="bank">
      <p className="sim-label">
        <InfoIcon /> Simulation: this page plays the customer’s bank. It does not exist in production.
      </p>
      <div className="bank-card">
        <div className="bank-top">
          <span className="bank-logo" aria-hidden="true">
            <BankIcon />
          </span>
          <span>Demo Bank</span>
          <span className="bank-secure">
            <LockIcon /> Secure
          </span>
        </div>
        <div className="bank-body">
          <h1>Approve payment</h1>
          {loadError && (
            <p className="alert alert-error">
              <AlertIcon />
              {loadError}
            </p>
          )}
          {order ? (
            <>
              <p className="bank-to">to Nook · order #{order.id.slice(0, 8)}</p>
              <p className="bank-amount">Pay {formatMoney(order.totalMinor, order.currency)}</p>
            </>
          ) : (
            !loadError && <div className="skeleton skeleton-line" />
          )}
          <dl className="details">
            <dt>Reference</dt>
            <dd className="mono small">{providerPaymentId}</dd>
            <dt>From</dt>
            <dd>Current account ···· 4821</dd>
          </dl>
          <div className="bank-actions">
            <button className="btn btn-primary btn-lg" onClick={() => void decide.run('approve')} disabled={decide.pending}>
              <CheckIcon />
              Approve
            </button>
            <button className="btn btn-secondary btn-lg" onClick={() => void decide.run('decline')} disabled={decide.pending}>
              <XIcon />
              Decline
            </button>
          </div>
          {decide.error && (
            <p className="alert alert-error" role="alert">
              <AlertIcon />
              {decide.error}
            </p>
          )}
          <Link to={`/orders/${orderId}`} className="bank-cancel">
            Back to the shop without deciding
          </Link>
        </div>
      </div>
    </section>
  );
}
