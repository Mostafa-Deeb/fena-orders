import type { Coupon, Currency } from '../api';
import { formatMoney, formatVatRate } from '../lib/format';

interface Props {
  currency: Currency;
  subtotalMinor: number;
  discountMinor: number;
  vatRateBps: number;
  vatMinor: number;
  totalMinor: number;
  coupon: Coupon | null;
}

/** The price breakdown, shared by the checkout review (quote) and the order page. */
export function Totals({ currency, subtotalMinor, discountMinor, vatRateBps, vatMinor, totalMinor, coupon }: Props) {
  const money = (minor: number) => formatMoney(minor, currency);
  return (
    <dl className="totals">
      <dt>Subtotal (excl. VAT)</dt>
      <dd>{money(subtotalMinor)}</dd>
      {coupon && (
        <>
          <dt className="discount">
            Discount <span className="coupon-chip">{coupon.code}</span>{' '}
            <span className="muted">
              {coupon.discountPercentage}%{coupon.category ? ` on ${coupon.category}` : ''}
            </span>
          </dt>
          <dd className="discount">−{money(discountMinor)}</dd>
        </>
      )}
      <dt>VAT {formatVatRate(vatRateBps)}</dt>
      <dd>{money(vatMinor)}</dd>
      <dt className="total">Total</dt>
      <dd className="total">{money(totalMinor)}</dd>
    </dl>
  );
}
