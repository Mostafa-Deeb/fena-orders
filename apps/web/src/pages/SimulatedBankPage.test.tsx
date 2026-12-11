import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type Order } from '../api';
import { CustomerProvider } from '../state/customer';
import { OrderDetailsPage } from './OrderDetailsPage';
import { SimulatedBankPage } from './SimulatedBankPage';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { ...actual.api, order: vi.fn() } };
});

/**
 * An order waiting at the bank, whose approval deadline is `secondsLeft` away (negative: already passed).
 * As in the API, the bank window lasts up to 5 minutes and never runs past the order's own deadline, which
 * here is one minute after it.
 */
function orderAtBank(secondsLeft: number): Order {
  const now = Date.now();
  const bankDeadline = now + secondsLeft * 1000;
  const orderDeadline = bankDeadline + 60_000;
  return {
    id: 'aaaaaaaa-0000-0000-0000-000000000001', customerEmail: 'olivia@example.com', deliveryCountry: 'GB',
    currency: 'GBP', coupon: null, subtotalMinor: 1000, discountMinor: 0, vatRateBps: 2000, vatMinor: 200,
    totalMinor: 1200, status: 'awaiting_payment', paymentStatus: 'processing',
    expiresAt: new Date(orderDeadline).toISOString(),
    paidAt: null, refundedAt: null, createdAt: new Date(orderDeadline - 600_000).toISOString(), items: [],
    availableActions: [],
    paymentAttempts: [{
      status: 'processing', failureReason: null,
      createdAt: new Date(bankDeadline - 300_000).toISOString(),
      approvalExpiresAt: new Date(bankDeadline).toISOString(),
    }],
  };
}

function renderAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <CustomerProvider>
        <Routes>
          <Route path="/bank/:providerPaymentId" element={<SimulatedBankPage />} />
          <Route path="/orders/:id" element={<OrderDetailsPage />} />
        </Routes>
      </CustomerProvider>
    </MemoryRouter>,
  );
}

describe('the bank approval window is visible to the customer', () => {
  beforeEach(() => vi.mocked(api.order).mockReset());

  it('the bank page counts down the time left to approve', async () => {
    vi.mocked(api.order).mockResolvedValue(orderAtBank(4 * 60 + 30));
    renderAt('/bank/sim_pay_1?orderId=aaaaaaaa-0000-0000-0000-000000000001');
    expect(await screen.findByRole('timer')).toHaveTextContent('4:30');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('after the deadline the bank page refuses, like a real bank refusing an expired request', async () => {
    vi.mocked(api.order).mockResolvedValue(orderAtBank(-5));
    renderAt('/bank/sim_pay_1?orderId=aaaaaaaa-0000-0000-0000-000000000001');
    expect(await screen.findByRole('alert')).toHaveTextContent(/payment request has expired/i);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeDisabled();
  });

  it('the order page shows the bank countdown while the payment is processing, not the order’s own deadline', async () => {
    vi.mocked(api.order).mockResolvedValue(orderAtBank(3 * 60));
    renderAt('/orders/aaaaaaaa-0000-0000-0000-000000000001');
    expect(await screen.findByText(/time left to approve at your bank/i)).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('3:00');
    expect(screen.queryByText(/time left to pay/i)).not.toBeInTheDocument();
  });
});
