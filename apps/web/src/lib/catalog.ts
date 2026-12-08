import type { Currency, Product } from '../api';
import { priceIn } from './format';

/**
 * Shop categories. The product data has 'furniture', 'electronics' or no category (null); products without one
 * are shown as "Home & décor". Display only: category coupons still match the data's category, so a
 * furniture coupon never applies to a "Home & décor" item.
 */
export type CategorySlug = 'furniture' | 'electronics' | 'home';

export const CATEGORIES: { slug: CategorySlug; label: string; blurb: string }[] = [
  { slug: 'furniture', label: 'Furniture', blurb: 'Tables, chairs and storage' },
  { slug: 'electronics', label: 'Electronics', blurb: 'Sound, screens and desk tech' },
  { slug: 'home', label: 'Home & décor', blurb: 'Lighting, textiles and accents' },
];

export function categoryOf(product: Pick<Product, 'category'>): CategorySlug {
  return product.category ?? 'home';
}

export function categoryLabel(slug: CategorySlug): string {
  return CATEGORIES.find((c) => c.slug === slug)?.label ?? slug;
}

export function isCategory(value: string | null): value is CategorySlug {
  return CATEGORIES.some((c) => c.slug === value);
}

export type SortKey = 'featured' | 'price-asc' | 'price-desc' | 'name';

export const SORTS: { key: SortKey; label: string }[] = [
  { key: 'featured', label: 'Featured' },
  { key: 'price-asc', label: 'Price: low to high' },
  { key: 'price-desc', label: 'Price: high to low' },
  { key: 'name', label: 'Name' },
];

export function isSort(value: string | null): value is SortKey {
  return SORTS.some((s) => s.key === value);
}

export interface CatalogQuery {
  category?: CategorySlug;
  search?: string;
  sort?: SortKey;
  currency: Currency;
}

/** Can be bought right now: has a price in this currency and stock (or allows backorders). */
export function isBuyable(product: Product, currency: Currency): boolean {
  return priceIn(product, currency) !== undefined && (product.inStock > 0 || product.allowSellingWhenOutOfStock);
}

/**
 * Category + text search + sort, all in the browser (12 products; a real catalogue would do this in the API).
 * "Featured" keeps the API order but moves items that can't be bought to the end.
 */
export function queryCatalog(products: Product[], { category, search, sort = 'featured', currency }: CatalogQuery): Product[] {
  const words = (search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const matches = products.filter((p) => {
    if (category && categoryOf(p) !== category) return false;
    const text = `${p.name} ${p.shortDescription} ${categoryLabel(categoryOf(p))}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });

  const price = (p: Product) => priceIn(p, currency) ?? Number.POSITIVE_INFINITY;
  const buyableFirst = (a: Product, b: Product) => Number(isBuyable(b, currency)) - Number(isBuyable(a, currency));
  const sorted = [...matches];
  switch (sort) {
    case 'price-asc':
      return sorted.sort((a, b) => price(a) - price(b));
    case 'price-desc':
      return sorted.sort((a, b) => price(b) - price(a));
    case 'name':
      return sorted.sort((a, b) => a.name.localeCompare(b.name));
    case 'featured':
      return sorted.sort(buyableFirst); // stable: keeps the API order within each group
  }
}
