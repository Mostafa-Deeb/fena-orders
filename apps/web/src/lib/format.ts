import type { Currency, Product } from '../api';

/** Money stays in integer minor units everywhere; it becomes a decimal only here, for display. */
export function formatMoney(minor: number, currency: Currency): string {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(minor / 100);
}

/**
 * Price including VAT, for display while browsing (round half up, integers only). The order itself adds VAT
 * once on its net total, so a cart's total can differ from the sum of these by a penny or two.
 */
export function withVat(minor: number, vatRateBps: number): number {
  return Math.floor((minor * (10_000 + vatRateBps) + 5_000) / 10_000);
}

/** "GB" -> 🇬🇧 (regional indicator letters). Systems without flag emoji show the letters "GB" instead. */
export function flagOf(countryCode: string): string {
  return String.fromCodePoint(...[...countryCode.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** 2000 basis points -> "20%", 1350 -> "13.5%". */
export function formatVatRate(bps: number): string {
  return `${bps / 100}%`;
}

/** The product's price in this currency, or undefined if it isn't sold in it. */
export function priceIn(product: Product, currency: Currency): number | undefined {
  return currency === 'GBP' ? product.priceList.gbpMinor : product.priceList.eurMinor;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

/** "snake_case" status from the API -> "snake case" for people. */
export function humanize(status: string): string {
  return status.replace(/_/g, ' ');
}
