/** Thin typed fetch client. Errors from the API come back as { error, message } and are thrown as ApiError. */
export type Currency = 'GBP' | 'EUR';
export type CountryCode = 'GB' | 'IE';

/** A country the shop delivers to. `currency` is the display guess for visitors; orders use the account's currency. */
export interface DeliveryCountry {
  code: CountryCode;
  name: string;
  currency: Currency;
  vatRateBps: number;
}

export interface Product {
  id: string;
  name: string;
  shortDescription: string;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  category: 'furniture' | 'electronics' | null;
  priceList: { gbpMinor?: number; eurMinor?: number };
}

export interface OrderSummary {
  id: string;
  customerEmail: string;
  currency: Currency;
  totalMinor: number;
  status: string;
  paymentStatus: PaymentStatus;
  expiresAt: string;
  createdAt: string;
}

/** One page of a list. Pass nextCursor back to get the next page; null means this was the last one. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface CartLine {
  productId: string;
  quantity: number;
}

export interface OrderRequest {
  email: string;
  items: CartLine[];
  couponCode?: string;
  /** Sent when placing the order: the total the customer reviewed. */
  expectedTotalMinor?: number;
}

export interface Coupon {
  code: string;
  discountPercentage: number;
  category: string | null;
}

export interface Quote {
  currency: Currency;
  deliveryCountry: CountryCode;
  lines: {
    productId: string;
    productName: string;
    quantity: number;
    unitPriceMinor: number;
    discountMinor: number;
    lineTotalMinor: number;
  }[];
  subtotalMinor: number;
  discountMinor: number;
  vatRateBps: number;
  vatMinor: number;
  totalMinor: number;
  coupon: Coupon | null;
}

export type PaymentStatus = 'pending' | 'processing' | 'paid' | 'expired' | 'refund_pending' | 'refunded';
/** pay: start a payment. continue_payment: back to the bank for the payment already started. */
export type OrderAction = 'pay' | 'continue_payment' | 'refund';

export interface Order {
  id: string;
  customerEmail: string;
  deliveryCountry: CountryCode;
  currency: Currency;
  coupon: Coupon | null;
  subtotalMinor: number;
  discountMinor: number;
  vatRateBps: number;
  vatMinor: number;
  totalMinor: number;
  status: string;
  paymentStatus: PaymentStatus;
  expiresAt: string;
  paidAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  items: {
    productId: string;
    productName: string;
    productCategory: string | null;
    quantity: number;
    unitPriceMinor: number;
    discountMinor: number;
    lineTotalMinor: number;
  }[];
  /** approvalExpiresAt: until when the customer can approve this attempt at their bank. */
  paymentAttempts: { status: string; failureReason: string | null; createdAt: string; approvalExpiresAt: string }[];
  /** What the customer can do now. The UI shows buttons from this list only, never from the statuses. */
  availableActions: OrderAction[];
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? 'error', body.message ?? res.statusText);
  return body as T;
}

const post = (body?: unknown, headers?: Record<string, string>): RequestInit => ({
  method: 'POST',
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  ...(headers ? { headers } : {}),
});

export const api = {
  countries: () => http<DeliveryCountry[]>('/api/countries'),
  products: () => http<Product[]>('/api/products'),
  /** One customer's orders, newest first. The API has no list of everyone's orders. */
  orders: (opts: { email: string; cursor?: string }) => {
    const query = new URLSearchParams({ email: opts.email });
    if (opts.cursor) query.set('cursor', opts.cursor);
    const qs = query.toString();
    return http<Page<OrderSummary>>(`/api/orders${qs ? `?${qs}` : ''}`);
  },
  order: (id: string) => http<Order>(`/api/orders/${encodeURIComponent(id)}`),
  quote: (body: OrderRequest) => http<Quote>('/api/orders/quote', post(body)),
  /** A repeat with the same key returns the order created the first time instead of a second order. */
  createOrder: (body: OrderRequest, idempotencyKey: string) =>
    http<Order>('/api/orders', post(body, { 'Idempotency-Key': idempotencyKey })),
  /** Starts a payment; the browser then goes to `redirectUrl` (the simulated bank). */
  startPayment: (id: string) =>
    http<{ redirectUrl: string }>(`/api/orders/${encodeURIComponent(id)}/payments`, post()),
  /** Simulated bank only: the customer's decision. The result reaches the API later by webhook. */
  bankDecision: (providerPaymentId: string, decision: 'approve' | 'decline') =>
    http<{ accepted: true }>(
      `/api/simulated-bank/payments/${encodeURIComponent(providerPaymentId)}/decision`,
      post({ decision }),
    ),
  refund: (id: string) => http<{ accepted: true }>(`/api/orders/${encodeURIComponent(id)}/refund`, post()),
};
