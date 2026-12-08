import { describe, expect, it } from 'vitest';
import type { Product } from '../api';
import { categoryOf, isBuyable, queryCatalog } from './catalog';

const product = (id: string, name: string, category: Product['category'], gbp: number | undefined, inStock = 5, backorder = false): Product => ({
  id, name, shortDescription: `${name} description`, inStock, allowSellingWhenOutOfStock: backorder, category,
  priceList: gbp === undefined ? { eurMinor: 1000 } : { gbpMinor: gbp, eurMinor: gbp + 100 },
});

const table = product('t', 'Oak Table', 'furniture', 49900);
const monitor = product('m', '4K Monitor', 'electronics', 32900, 0); // out of stock, no backorder
const lamp = product('l', 'Desk Lamp', null, 2999);
const headphones = product('h', 'Headphones', 'electronics', 19999, 0, true); // backorder
const all = [monitor, table, lamp, headphones];
const ids = (list: Product[]) => list.map((p) => p.id);

describe('queryCatalog', () => {
  it('filters by category; products without one are "home"', () => {
    expect(ids(queryCatalog(all, { category: 'electronics', currency: 'GBP' })).sort()).toEqual(['h', 'm']);
    expect(ids(queryCatalog(all, { category: 'home', currency: 'GBP' }))).toEqual(['l']);
    expect(categoryOf(lamp)).toBe('home');
  });

  it('searches name, description and category, every word must match', () => {
    expect(ids(queryCatalog(all, { search: 'oak', currency: 'GBP' }))).toEqual(['t']);
    expect(ids(queryCatalog(all, { search: 'DESK description', currency: 'GBP' }))).toEqual(['l']);
    expect(ids(queryCatalog(all, { search: 'décor', currency: 'GBP' }))).toEqual(['l']); // category label
    expect(queryCatalog(all, { search: 'oak monitor', currency: 'GBP' })).toEqual([]);
  });

  it('sorts by price in the selected currency, and by name', () => {
    expect(ids(queryCatalog(all, { sort: 'price-asc', currency: 'GBP' }))).toEqual(['l', 'h', 'm', 't']);
    expect(ids(queryCatalog(all, { sort: 'price-desc', currency: 'GBP' }))).toEqual(['t', 'm', 'h', 'l']);
    expect(ids(queryCatalog(all, { sort: 'name', currency: 'GBP' }))).toEqual(['m', 'l', 'h', 't']);
  });

  it('"Featured" keeps the API order but moves what can’t be bought to the end', () => {
    expect(ids(queryCatalog(all, { currency: 'GBP' }))).toEqual(['t', 'l', 'h', 'm']);
  });

  it('a product with no price in the currency sorts last and isn’t buyable', () => {
    const eurOnly = product('e', 'Euro Chair', 'furniture', undefined);
    expect(isBuyable(eurOnly, 'GBP')).toBe(false);
    expect(ids(queryCatalog([eurOnly, lamp], { sort: 'price-asc', currency: 'GBP' }))).toEqual(['l', 'e']);
  });
});
