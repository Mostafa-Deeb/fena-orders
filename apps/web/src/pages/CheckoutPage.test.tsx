import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type DeliveryCountry, type Order, type Quote } from '../api';
import { CartProvider } from '../state/cart';
import { CountryProvider } from '../state/country';
import { CustomerProvider } from '../state/customer';
import { ProductsProvider } from '../state/products';
import { CheckoutPage } from './CheckoutPage';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { ...actual.api, countries: vi.fn(), products: vi.fn(), quote: vi.fn(), createOrder: vi.fn() } };
});

const quote: Quote = {
  currency: 'GBP', deliveryCountry: 'GB', coupon: null,
  lines: [{ productId: 'prd_001', productName: 'Oak Table', quantity: 1, unitPriceMinor: 10000, discountMinor: 0, lineTotalMinor: 10000 }],
  subtotalMinor: 10000, discountMinor: 0, vatRateBps: 2000, vatMinor: 2000, totalMinor: 12000,
};

const countries: DeliveryCountry[] = [
  { code: 'GB', name: 'United Kingdom', currency: 'GBP', vatRateBps: 2000 },
  { code: 'IE', name: 'Ireland', currency: 'EUR', vatRateBps: 2300 },
];

function renderCheckout() {
  localStorage.setItem('cart', JSON.stringify([{ productId: 'prd_001', quantity: 1 }]));
  render(
    <MemoryRouter initialEntries={['/checkout']}>
      <CountryProvider>
        <ProductsProvider>
        <CustomerProvider>
          <CartProvider>
            <Routes>
              <Route path="/checkout" element={<CheckoutPage />} />
              <Route path="/orders/:id" element={<p>Order page</p>} />
            </Routes>
          </CartProvider>
        </CustomerProvider>
        </ProductsProvider>
      </CountryProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

async function reviewAs(user: ReturnType<typeof userEvent.setup>, email: string) {
  const field = screen.getByLabelText('Email');
  await user.clear(field);
  await user.type(field, email);
  await user.click(screen.getByRole('button', { name: /review/i }));
  return screen.findByRole('button', { name: /place order/i });
}

const keysSent = () => vi.mocked(api.createOrder).mock.calls.map(([, key]) => key);

describe('Checkout: one Idempotency-Key per order request', () => {
  beforeEach(() => {
    vi.mocked(api.countries).mockResolvedValue(countries);
    vi.mocked(api.products).mockResolvedValue([]);
    vi.mocked(api.quote).mockResolvedValue(quote);
    vi.mocked(api.createOrder).mockReset();
  });

  it('retries with the same key after a lost response, so the API returns the first order', async () => {
    vi.mocked(api.createOrder)
      .mockRejectedValueOnce(new ApiError(0, 'network_error', 'Could not reach the server'))
      .mockResolvedValueOnce({ id: 'order-1' } as Order);
    const user = renderCheckout();

    const place = await reviewAs(user, 'olivia@example.com');
    await user.click(place);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach the server/i);
    await user.click(screen.getByRole('button', { name: /place order/i }));

    expect(await screen.findByText('Order page')).toBeInTheDocument();
    // Remembered once the order exists, so "My orders" lists it even if it is never paid and expires.
    expect(localStorage.getItem('customerEmail')).toBe('"olivia@example.com"');
    const [first, second] = keysSent();
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it('uses a new key when the order changes (a different email is a different order)', async () => {
    vi.mocked(api.createOrder).mockRejectedValue(new ApiError(404, 'customer_not_found', 'No customer'));
    const user = renderCheckout();

    await user.click(await reviewAs(user, 'olivia@example.com'));
    await screen.findByRole('alert');
    await user.click(await reviewAs(user, 'aoife@example.ie'));
    await screen.findByRole('alert');

    const [first, second] = keysSent();
    expect(second).not.toBe(first);
    expect(localStorage.getItem('customerEmail')).toBeNull(); // failed orders don't remember anyone
  });

  it('hides the review when the form changes, so the customer never places an order they did not review', async () => {
    const user = renderCheckout();
    await reviewAs(user, 'olivia@example.com');
    await user.type(screen.getByLabelText(/coupon code/i), 'WELCOME10');
    expect(screen.queryByRole('button', { name: /place order/i })).not.toBeInTheDocument();
  });
});

describe('Checkout: the account decides country and currency', () => {
  beforeEach(() => {
    vi.mocked(api.countries).mockResolvedValue(countries);
    vi.mocked(api.products).mockResolvedValue([]);
  });

  it('says so when the account differs from the "Deliver to" country the customer browsed with', async () => {
    // Browsing with United Kingdom (the default); Aoife's account delivers to Ireland and pays in GBP.
    vi.mocked(api.quote).mockResolvedValue({ ...quote, deliveryCountry: 'IE', vatRateBps: 2300 });
    const user = renderCheckout();
    await reviewAs(user, 'aoife@example.ie');
    expect(screen.getByText(/your account delivers to ireland and pays in gbp/i)).toBeInTheDocument();
  });

  it('shows no note when they match', async () => {
    vi.mocked(api.quote).mockResolvedValue(quote);
    const user = renderCheckout();
    await reviewAs(user, 'olivia@example.com');
    expect(screen.queryByText(/your account delivers to/i)).not.toBeInTheDocument();
  });
});

describe('Checkout: remembered customer', () => {
  beforeEach(() => {
    vi.mocked(api.countries).mockResolvedValue(countries);
    vi.mocked(api.products).mockResolvedValue([]);
  });

  it('fills in the email remembered from an earlier order on this device', async () => {
    localStorage.setItem('customerEmail', JSON.stringify('aoife@example.ie'));
    renderCheckout();
    expect(await screen.findByLabelText('Email')).toHaveValue('aoife@example.ie');
  });
});

describe('Checkout: prices that change after the review', () => {
  beforeEach(() => {
    vi.mocked(api.countries).mockResolvedValue(countries);
    vi.mocked(api.products).mockResolvedValue([]);
    vi.mocked(api.createOrder).mockReset();
  });

  it('sends the reviewed total, and on a price change shows the new total with an explanation', async () => {
    vi.mocked(api.quote)
      .mockResolvedValueOnce(quote) // the review the customer saw: £120.00
      .mockResolvedValueOnce({ ...quote, totalMinor: 13200 }); // prices went up before they placed it
    vi.mocked(api.createOrder).mockRejectedValueOnce(new ApiError(409, 'price_changed', 'Prices changed'));
    const user = renderCheckout();

    await user.click(await reviewAs(user, 'olivia@example.com'));

    expect(vi.mocked(api.createOrder).mock.calls[0]![0]).toMatchObject({ expectedTotalMinor: 12000 });
    expect(await screen.findByRole('alert')).toHaveTextContent(/prices changed since you reviewed/i);
    expect(screen.getByRole('button', { name: /place order · £132\.00/i })).toBeInTheDocument();
  });
});
