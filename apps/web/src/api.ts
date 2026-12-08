/** Thin typed fetch client. Errors from the API come back as { error, message }. */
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
  currency: 'GBP' | 'EUR';
  totalMinor: number;
  status: string;
  paymentStatus: string;
  expiresAt: string;
  createdAt: string;
}

/** One page of a list. Pass nextCursor back to get the next page; null means this was the last one. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? 'error', body.message ?? res.statusText);
  return body as T;
}

export const api = {
  products: () => http<Product[]>('/api/products'),
  orders: (cursor?: string) =>
    http<Page<OrderSummary>>(`/api/orders${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
  order: (id: string) => http<Record<string, unknown>>(`/api/orders/${id}`),
  // TODO: type the request/response once the API is implemented
  quote: (body: unknown) => http('/api/orders/quote', { method: 'POST', body: JSON.stringify(body) }),
  createOrder: (body: unknown, idempotencyKey: string) =>
    http('/api/orders', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  /** Starts a payment; the browser then goes to `redirectUrl` (the simulated bank). */
  startPayment: (id: string) =>
    http<{ redirectUrl: string }>(`/api/orders/${id}/payments`, { method: 'POST' }),
  /** Simulated bank only: the customer's decision. The result reaches the API later by webhook. */
  bankDecision: (providerPaymentId: string, decision: 'approve' | 'decline') =>
    http(`/api/simulated-bank/payments/${providerPaymentId}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),
  refund: (id: string) => http(`/api/orders/${id}/refund`, { method: 'POST' }),
};

export function formatMoney(minor: number, currency: 'GBP' | 'EUR') {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(minor / 100);
}
