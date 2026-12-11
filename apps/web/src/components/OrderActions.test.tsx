import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, type Order, type OrderAction } from '../api';
import { OrderActions } from './OrderActions';

function renderActions(
  paymentStatus: Order['paymentStatus'],
  availableActions: OrderAction[],
  handlers: { onPay?: () => Promise<unknown>; onRefund?: () => Promise<unknown> } = {},
) {
  const onPay = vi.fn(handlers.onPay ?? (() => Promise.resolve()));
  const onRefund = vi.fn(handlers.onRefund ?? (() => Promise.resolve()));
  render(<OrderActions order={{ paymentStatus, availableActions }} onPay={onPay} onRefund={onRefund} />);
  return { onPay, onRefund };
}

describe('OrderActions: buttons come from availableActions only', () => {
  it.each<[Order['paymentStatus'], OrderAction[], string[]]>([
    ['pending', ['pay'], ['Pay now']],
    ['pending', [], []], // pending but the deadline passed: the API no longer offers pay
    ['processing', ['continue_payment'], ['Continue at your bank']], // left the bank without deciding
    ['processing', [], []], // the bank window closed: waiting for the timeout
    ['paid', ['refund'], ['Request refund']],
    ['refund_pending', [], []],
    ['refunded', [], []],
    ['expired', [], []],
  ])('%s with %j shows %j', (status, actions, buttons) => {
    renderActions(status, actions);
    expect(screen.queryAllByRole('button').map((b) => b.textContent)).toEqual(buttons);
  });

  it('shows a waiting message, not a button, while the bank or the refund is in progress', () => {
    renderActions('processing', []);
    expect(screen.getByText(/waiting for your bank/i)).toBeInTheDocument();
  });
});

describe('OrderActions: requests in flight and errors', () => {
  it('disables the button while the request runs, so a double click sends one request', async () => {
    let finish!: () => void;
    const { onPay } = renderActions('pending', ['pay'], {
      onPay: () => new Promise<void>((resolve) => (finish = resolve)),
    });
    const user = userEvent.setup();

    await user.dblClick(screen.getByRole('button', { name: 'Pay now' }));
    expect(onPay).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /opening your bank/i })).toBeDisabled();

    finish();
    expect(await screen.findByRole('button', { name: 'Pay now' })).toBeEnabled();
  });

  it('shows order_expired as a message instead of crashing', async () => {
    renderActions('pending', ['pay'], {
      onPay: () => Promise.reject(new ApiError(409, 'order_expired', 'Order expired')),
    });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Pay now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/expired because it was not paid within 10 minutes/);
  });
});
