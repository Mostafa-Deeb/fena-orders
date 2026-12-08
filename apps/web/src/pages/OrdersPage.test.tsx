import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type OrderSummary } from '../api';
import { CustomerProvider } from '../state/customer';
import { OrdersPage } from './OrdersPage';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { ...actual.api, orders: vi.fn() } };
});

const order = (id: string, customerEmail: string): OrderSummary => ({
  id, customerEmail, currency: 'GBP', totalMinor: 1200, status: 'awaiting_payment', paymentStatus: 'pending',
  expiresAt: '2026-12-08T10:10:00Z', createdAt: '2026-12-08T10:00:00Z',
});

function renderOrders() {
  render(
    <MemoryRouter initialEntries={['/orders']}>
      <CustomerProvider>
        <Routes>
          <Route path="/orders" element={<OrdersPage />} />
        </Routes>
      </CustomerProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

describe('OrdersPage: a customer only sees their own orders', () => {
  beforeEach(() => {
    vi.mocked(api.orders).mockReset();
    vi.mocked(api.orders).mockImplementation(async ({ email }) => ({ items: [order('aaaaaaaa-1', email)], nextCursor: null }));
  });

  it('lists nothing and offers no email lookup until an order has been placed on this device', async () => {
    renderOrders();
    expect(screen.getByRole('heading', { name: 'Your orders will appear here' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument(); // typing an email must not reveal orders
    expect(api.orders).not.toHaveBeenCalled();
  });

  it('opens straight on the remembered customer’s orders', async () => {
    localStorage.setItem('customerEmail', JSON.stringify('aoife@example.ie'));
    renderOrders();
    expect(await screen.findByText('#aaaaaaaa')).toBeInTheDocument();
    expect(api.orders).toHaveBeenCalledWith({ email: 'aoife@example.ie' });
    expect(screen.getByText(/showing orders for/i)).toHaveTextContent('aoife@example.ie');
  });

  it('"Not you?" forgets the email on this device and hides the orders', async () => {
    localStorage.setItem('customerEmail', JSON.stringify('aoife@example.ie'));
    const user = renderOrders();
    await screen.findByText('#aaaaaaaa');

    await user.click(screen.getByRole('button', { name: 'Not you?' }));
    expect(screen.getByRole('heading', { name: 'Your orders will appear here' })).toBeInTheDocument();
    expect(screen.queryByText('#aaaaaaaa')).not.toBeInTheDocument();
    expect(localStorage.getItem('customerEmail')).toBeNull();
  });

  it('lists an order that expired unpaid, with its Expired status', async () => {
    localStorage.setItem('customerEmail', JSON.stringify('sean@example.ie'));
    vi.mocked(api.orders).mockResolvedValue({
      items: [{ ...order('dddddddd-1', 'sean@example.ie'), status: 'cancelled', paymentStatus: 'expired' }],
      nextCursor: null,
    });
    renderOrders();
    expect(await screen.findByText('#dddddddd')).toBeInTheDocument();
    expect(screen.getByText('expired')).toBeInTheDocument();
  });
});
