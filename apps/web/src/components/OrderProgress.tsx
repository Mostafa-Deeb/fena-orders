import type { PaymentStatus } from '../api';
import { CheckIcon, XIcon } from './icons';

type StepState = 'done' | 'current' | 'todo' | 'failed';

/**
 * Where the order is, as steps: Placed → Payment → Paid, plus Refund once one is requested.
 * Display only, derived from the API's paymentStatus; it doesn't decide anything.
 */
function stepsFor(status: PaymentStatus): { label: string; state: StepState }[] {
  switch (status) {
    case 'pending':
      return [{ label: 'Placed', state: 'done' }, { label: 'Payment', state: 'current' }, { label: 'Paid', state: 'todo' }];
    case 'processing':
      return [{ label: 'Placed', state: 'done' }, { label: 'At your bank', state: 'current' }, { label: 'Paid', state: 'todo' }];
    case 'paid':
      return [{ label: 'Placed', state: 'done' }, { label: 'Payment', state: 'done' }, { label: 'Paid', state: 'done' }];
    case 'expired':
      return [{ label: 'Placed', state: 'done' }, { label: 'Expired', state: 'failed' }, { label: 'Paid', state: 'todo' }];
    case 'refund_pending':
      return [
        { label: 'Placed', state: 'done' }, { label: 'Paid', state: 'done' }, { label: 'Refunding', state: 'current' },
      ];
    case 'refunded':
      return [{ label: 'Placed', state: 'done' }, { label: 'Paid', state: 'done' }, { label: 'Refunded', state: 'done' }];
  }
}

export function OrderProgress({ status }: { status: PaymentStatus }) {
  return (
    <ol className="progress" aria-label="Order progress">
      {stepsFor(status).map((step, i) => (
        <li key={i} className={`progress-step is-${step.state}`} aria-current={step.state === 'current' ? 'step' : undefined}>
          <span className="progress-dot" aria-hidden="true">
            {step.state === 'done' ? <CheckIcon /> : step.state === 'failed' ? <XIcon /> : i + 1}
          </span>
          <span className="progress-label">{step.label}</span>
        </li>
      ))}
    </ol>
  );
}
