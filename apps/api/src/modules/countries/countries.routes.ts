import { Router } from 'express';
import type { Country, Currency } from '../../domain/types.js';
import { STANDARD_VAT_BPS } from '../../domain/vat.js';

/**
 * The countries the shop delivers to, for the storefront's "Deliver to" picker. Lets an anonymous visitor
 * see prices including their country's VAT, with the VAT rates kept in one place (domain/vat.ts).
 * `currency` is only the display guess for a visitor: an order is always charged in the customer's own
 * orderCurrency (an IE customer may pay in GBP).
 */
const COUNTRIES: { code: Country; name: string; currency: Currency }[] = [
  { code: 'GB', name: 'United Kingdom', currency: 'GBP' },
  { code: 'IE', name: 'Ireland', currency: 'EUR' },
];

export const countriesRouter = Router();

countriesRouter.get('/', (_req, res) => {
  res.json(COUNTRIES.map((c) => ({ ...c, vatRateBps: STANDARD_VAT_BPS[c.code] })));
});
