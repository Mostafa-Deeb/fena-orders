import type { Order } from '../api';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { AlertIcon, LockIcon, RefundIcon } from './icons';

interface Props {
  order: Pick<Order, 'availableActions' | 'paymentStatus'>;
  onPay: () => Promise<unknown>;
  onRefund: () => Promise<unknown>;
}

/**
 * Buttons come only from `availableActions`: the API owns the rules (e.g. Pay needs 'pending' AND time left),
 * so the UI can't show Pay on an order the server would refuse. While a request runs both buttons are
 * disabled, and an API error (order_expired, ...) is shown as a message.
 */
export function OrderActions({ order, onPay, onRefund }: Props) {
  const pay = useAsyncAction(onPay);
  const refund = useAsyncAction(onRefund);
  const busy = pay.pending || refund.pending;
  const error = pay.error ?? refund.error;

  return (
    <div className="actions">
      {order.availableActions.includes('pay') && (
        <button className="btn btn-primary btn-lg" onClick={() => void pay.run()} disabled={busy}>
          {pay.pending ? <span className="spinner" aria-hidden="true" /> : <LockIcon />}
          {pay.pending ? 'Opening your bank…' : 'Pay now'}
        </button>
      )}
      {order.availableActions.includes('continue_payment') && (
        // Left the bank page without deciding: the same Pay call returns the live bank link.
        <button className="btn btn-primary" onClick={() => void pay.run()} disabled={busy}>
          {pay.pending ? <span className="spinner" aria-hidden="true" /> : <LockIcon />}
          {pay.pending ? 'Opening your bank…' : 'Continue at your bank'}
        </button>
      )}
      {order.availableActions.includes('refund') && (
        <button className="btn btn-secondary" onClick={() => void refund.run()} disabled={busy}>
          {refund.pending ? <span className="spinner" aria-hidden="true" /> : <RefundIcon />}
          {refund.pending ? 'Requesting refund…' : 'Request refund'}
        </button>
      )}
      {order.paymentStatus === 'processing' && (
        <p className="waiting">
          <span className="spinner" aria-hidden="true" />
          Waiting for your bank to confirm the payment…
        </p>
      )}
      {order.paymentStatus === 'refund_pending' && (
        <p className="waiting">
          <span className="spinner" aria-hidden="true" />
          Refund in progress…
        </p>
      )}
      {error && (
        <p className="alert alert-error" role="alert">
          <AlertIcon />
          {error}
        </p>
      )}
    </div>
  );
}
