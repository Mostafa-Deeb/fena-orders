import type { Country } from './types.js';

/**
 * Standard VAT rates in basis points (1 bp = 0.01%).
 * GB 20% (HMRC), IE 23% (Revenue). Assumption: rates are config, not per-product (spec 7.1).
 */
export const STANDARD_VAT_BPS: Record<Country, number> = {
  GB: 2000,
  IE: 2300,
};

/** Integer-safe "round half up" of amount * bps / 10000. */
export function applyBps(amountMinor: number, bps: number): number {
  return Math.round((amountMinor * bps) / 10_000);
}
