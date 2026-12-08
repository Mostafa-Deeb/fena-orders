import { Link } from 'react-router-dom';
import type { Product } from '../api';
import { categoryLabel, categoryOf } from '../lib/catalog';
import { formatMoney, priceIn, withVat } from '../lib/format';
import { useCart } from '../state/cart';
import { useCountry } from '../state/country';
import { ProductArt } from './ProductArt';

/** Stock as a short label, or null when there's nothing worth saying (plenty in stock). */
export function stockBadge(product: Product): { label: string; tone: 'warn' | 'info' | 'muted' } | null {
  if (product.inStock <= 0) {
    return product.allowSellingWhenOutOfStock ? { label: 'Backorder', tone: 'info' } : { label: 'Out of stock', tone: 'muted' };
  }
  if (product.inStock <= 5) return { label: `Only ${product.inStock} left`, tone: 'warn' };
  return null;
}

/** Shop grid card: the whole card opens the product page; "Add to cart" adds one and opens the cart drawer. */
export function ProductCard({ product }: { product: Product }) {
  const { country } = useCountry();
  const cart = useCart();
  if (!country) return null;

  const net = priceIn(product, country.currency);
  const price = net === undefined ? undefined : withVat(net, country.vatRateBps);
  const inCart = cart.quantityOf(product.id);
  const soldOut = !product.allowSellingWhenOutOfStock && product.inStock <= 0;
  const allInCart = !product.allowSellingWhenOutOfStock && inCart >= product.inStock;
  const badge = stockBadge(product);

  return (
    <article className={`product-card${soldOut || price === undefined ? ' is-unavailable' : ''}`}>
      <Link to={`/products/${product.id}`} className="product-card-media" tabIndex={-1} aria-hidden="true">
        <ProductArt product={product} />
        {badge && <span className={`media-badge media-badge-${badge.tone}`}>{badge.label}</span>}
      </Link>
      <div className="product-card-body">
        <span className="eyebrow">{categoryLabel(categoryOf(product))}</span>
        <h3>
          <Link to={`/products/${product.id}`} className="product-card-link">
            {product.name}
          </Link>
        </h3>
        <p className="product-card-desc">{product.shortDescription}</p>
        <div className="product-card-foot">
          {price === undefined ? (
            // Safety net: priceList fields are optional. The seed data has both prices for every product.
            <span className="muted small">Not available in {country.currency}</span>
          ) : (
            <span className="product-card-price">{formatMoney(price, country.currency)}</span>
          )}
          <button
            type="button"
            className="btn btn-dark btn-sm"
            disabled={price === undefined || soldOut || allInCart}
            onClick={() => {
              cart.add(product.id, 1);
              cart.openDrawer();
            }}
            aria-label={`Add ${product.name} to cart`}
          >
            {soldOut ? 'Sold out' : allInCart ? 'In cart' : 'Add to cart'}
          </button>
        </div>
      </div>
    </article>
  );
}
