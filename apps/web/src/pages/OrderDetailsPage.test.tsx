import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api, type Order } from '../api';
import { OrderDetailsPage } from './OrderDetailsPage';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { ...actual.api, order: vi.fn() } };
});

const inFive = () => new Date(Date.now() + 5 * 60_000).toISOString();

function pendingOrder(lastAttemptStatus?: string): Order {
  const now = new Date().toISOString();
  return {
    id: '11111111-2222-3333-4444-555555555555', customerEmail: 'olivia@example.com', deliveryCountry: 'GB',
    currency: 'GBP', coupon: null, subtotalMinor: 1000, discountMinor: 0, vatRateBps: 2000, vatMinor: 200,
    totalMinor: 1200, status: 'awaiting_payment', paymentStatus: 'pending', expiresAt: inFive(), paidAt: null,
    refundedAt: null, createdAt: now,
    items: [{ productId: 'prd_003', productName: 'Desk Lamp', productCategory: null, quantity: 1,
      unitPriceMinor: 1000, discountMinor: 0, lineTotalMinor: 1000 }],
    paymentAttempts: lastAttemptStatus
      ? [{ status: lastAttemptStatus, failureReason: null, createdAt: now, approvalExpiresAt: inFive() }]
      : [],
    availableActions: ['pay'],
  };
}

async function renderWith(order: Order) {
  vi.mocked(api.order).mockResolvedValue(order);
  render(
    <MemoryRouter initialEntries={[`/orders/${order.id}`]}>
      <Routes>
        <Route path="/orders/:id" element={<OrderDetailsPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole('button', { name: 'Pay now' });
}

describe('OrderDetailsPage: after an unsuccessful payment the customer is told why and can retry', () => {
  it('says the last payment was declined', async () => {
    await renderWith(pendingOrder('failed'));
    expect(screen.getByText(/your last payment was declined/i)).toBeInTheDocument();
  });

  it('says the last payment was not approved in time', async () => {
    await renderWith(pendingOrder('timed_out'));
    expect(screen.getByText(/not approved in time/i)).toBeInTheDocument();
  });

  it('shows no such message before any payment', async () => {
    await renderWith(pendingOrder());
    expect(screen.queryByText(/your last payment/i)).not.toBeInTheDocument();
  });
});
