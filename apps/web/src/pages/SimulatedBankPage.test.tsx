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

/** An order waiting at the bank, whose approval deadline is `secondsLeft` away (negative: already passed). */
function orderAtBank(secondsLeft: number): Order {
  const now = Date.now();
  return {
    id: 'aaaaaaaa-0000-0000-0000-000000000001', customerEmail: 'olivia@example.com', deliveryCountry: 'GB',
    currency: 'GBP', coupon: null, subtotalMinor: 1000, discountMinor: 0, vatRateBps: 2000, vatMinor: 200,
    totalMinor: 1200, status: 'awaiting_payment', paymentStatus: 'processing',
    expiresAt: new Date(now - 60_000).toISOString(), // the order's own 10 minutes are over: they no longer apply
    paidAt: null, refundedAt: null, createdAt: new Date(now - 700_000).toISOString(), items: [], availableActions: [],
    paymentAttempts: [{
      status: 'processing', failureReason: null,
      createdAt: new Date(now - 900_000 + secondsLeft * 1000).toISOString(),
      approvalExpiresAt: new Date(now + secondsLeft * 1000).toISOString(),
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
    vi.mocked(api.order).mockResolvedValue(orderAtBank(14 * 60 + 30));
    renderAt('/bank/sim_pay_1?orderId=aaaaaaaa-0000-0000-0000-000000000001');
    expect(await screen.findByRole('timer')).toHaveTextContent('14:30');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('after the deadline the bank page refuses, like a real bank refusing an expired request', async () => {
    vi.mocked(api.order).mockResolvedValue(orderAtBank(-5));
    renderAt('/bank/sim_pay_1?orderId=aaaaaaaa-0000-0000-0000-000000000001');
    expect(await screen.findByRole('alert')).toHaveTextContent(/payment request has expired/i);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeDisabled();
  });

  it('the order page shows the bank countdown while the payment is processing, not the order’s 10 minutes', async () => {
    vi.mocked(api.order).mockResolvedValue(orderAtBank(9 * 60));
    renderAt('/orders/aaaaaaaa-0000-0000-0000-000000000001');
    expect(await screen.findByText(/time left to approve at your bank/i)).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('9:00');
    expect(screen.queryByText(/time left to pay/i)).not.toBeInTheDocument();
  });
});
