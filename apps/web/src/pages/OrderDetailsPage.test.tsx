import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type Order, type PaymentStatus } from '../api';
import { CustomerProvider } from '../state/customer';
import { OrderDetailsPage } from './OrderDetailsPage';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { ...actual.api, order: vi.fn() } };
});

function orderWith(paymentStatus: PaymentStatus): Order {
  return {
    id: 'aaaaaaaa-0000-0000-0000-000000000001', customerEmail: 'olivia@example.com', deliveryCountry: 'GB',
    currency: 'GBP', coupon: null, subtotalMinor: 1000, discountMinor: 0, vatRateBps: 2000, vatMinor: 200,
    totalMinor: 1200, status: paymentStatus === 'paid' ? 'confirmed' : 'awaiting_payment', paymentStatus,
    expiresAt: new Date(Date.now() + 600_000).toISOString(), paidAt: null, refundedAt: null,
    createdAt: new Date().toISOString(), items: [], paymentAttempts: [],
    availableActions: paymentStatus === 'pending' ? ['pay'] : paymentStatus === 'paid' ? ['refund'] : [],
  };
}

function renderOrder() {
  render(
    <MemoryRouter initialEntries={['/orders/aaaaaaaa-0000-0000-0000-000000000001']}>
      <CustomerProvider>
        <Routes>
          <Route path="/orders/:id" element={<OrderDetailsPage />} />
        </Routes>
      </CustomerProvider>
    </MemoryRouter>,
  );
}

describe('OrderDetailsPage: a paid order verifies the customer', () => {
  beforeEach(() => vi.mocked(api.order).mockReset());

  it.each<PaymentStatus>(['paid', 'refund_pending', 'refunded'])(
    'remembers the email when the order is %s (the bank confirmed a payment)',
    async (status) => {
      vi.mocked(api.order).mockResolvedValue(orderWith(status));
      renderOrder();
      await screen.findByRole('heading', { name: /order/i });
      await waitFor(() => expect(localStorage.getItem('customerEmail')).toBe('"olivia@example.com"'));
    },
  );

  it.each<PaymentStatus>(['pending', 'processing', 'expired'])(
    'does not remember the email while the order is %s (nothing has been paid)',
    async (status) => {
      vi.mocked(api.order).mockResolvedValue(orderWith(status));
      renderOrder();
      await screen.findByRole('heading', { name: /order/i });
      await new Promise((r) => setTimeout(r, 50)); // give a wrong save the chance to happen
      expect(localStorage.getItem('customerEmail')).toBeNull();
    },
  );
});
