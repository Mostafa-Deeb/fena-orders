// Shapes of the existing (given) data.
export type Country = 'GB' | 'IE';
export type Currency = 'GBP' | 'EUR';
export type Category = 'furniture' | 'electronics' | null;

export interface DiscountCoupon {
  code: string;
  expired: boolean;
  discountPercentage: number;
  category: Category;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  deliveryCountry: Country;
  orderCurrency: Currency;
  completedOrdersCount: number;
  abandonedOrdersCount: number;
  discountCoupons: DiscountCoupon[];
}

export interface Product {
  id: string;
  name: string;
  shortDescription: string;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  category: Category;
  priceList: { gbpMinor?: number; eurMinor?: number };
}

// Orders module.
export type OrderStatus = 'awaiting_payment' | 'confirmed' | 'cancelled' | 'refunded';
export type PaymentStatus = 'pending' | 'processing' | 'paid' | 'expired' | 'refund_pending' | 'refunded';
export type PaymentAttemptStatus = 'processing' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled';
export type RefundStatus = 'pending' | 'succeeded' | 'failed';
export type RefundReason = 'customer_request' | 'late_payment';

export interface OrderLineInput {
  productId: string;
  quantity: number;
}

export interface PricedLine {
  productId: string;
  productName: string;
  productCategory: Category;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  lineTotalMinor: number;
}

export interface OrderQuote {
  currency: Currency;
  deliveryCountry: Country;
  lines: PricedLine[];
  subtotalMinor: number;
  discountMinor: number;
  vatRateBps: number;
  vatMinor: number;
  totalMinor: number;
  coupon: DiscountCoupon | null;
}
