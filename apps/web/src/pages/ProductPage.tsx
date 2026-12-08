import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BankIcon, CheckIcon, ClockIcon, TruckIcon } from '../components/icons';
import { ProductArt } from '../components/ProductArt';
import { ProductCard, stockBadge } from '../components/ProductCard';
import { QuantityStepper } from '../components/QuantityStepper';
import { categoryLabel, categoryOf } from '../lib/catalog';
import { flagOf, formatMoney, formatVatRate, priceIn, withVat } from '../lib/format';
import { useCart } from '../state/cart';
import { useCountry } from '../state/country';
import { useProducts } from '../state/products';

export function ProductPage() {
  const { id = '' } = useParams();
  const { products, byId, error } = useProducts();
  const { country } = useCountry();
  const cart = useCart();
  const [quantity, setQuantity] = useState(1);

  if (error) return <p className="alert alert-error">{error}</p>;
  if (!products || !country) return <div className="card skeleton skeleton-tall" aria-busy="true" />;

  const product = byId.get(id);
  if (!product) {
    return (
      <div className="empty">
        <h1>Product not found</h1>
        <p className="muted">It may have been removed from the shop.</p>
        <Link to="/" className="btn btn-primary">
          Back to the shop
        </Link>
      </div>
    );
  }

  const slug = categoryOf(product);
  const net = priceIn(product, country.currency);
  const price = net === undefined ? undefined : withVat(net, country.vatRateBps);
  const inCart = cart.quantityOf(product.id);
  const soldOut = !product.allowSellingWhenOutOfStock && product.inStock <= 0;
  const left = product.allowSellingWhenOutOfStock ? Infinity : product.inStock - inCart;
  const badge = stockBadge(product);
  const related = products.filter((p) => p.id !== product.id && categoryOf(p) === slug).slice(0, 4);

  function add() {
    cart.add(product!.id, quantity);
    setQuantity(1);
    cart.openDrawer();
  }

  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Shop</Link> <span aria-hidden="true">/</span>{' '}
        <Link to={`/?category=${slug}`}>{categoryLabel(slug)}</Link> <span aria-hidden="true">/</span>{' '}
        <span>{product.name}</span>
      </nav>

      <section className="pdp">
        <div className="pdp-media">
          <ProductArt product={product} size="hero" />
          {badge && <span className={`media-badge media-badge-${badge.tone}`}>{badge.label}</span>}
        </div>

        <div className="pdp-info">
          <span className="eyebrow">{categoryLabel(slug)}</span>
          <h1>{product.name}</h1>
          <p className="pdp-desc">{product.shortDescription}</p>

          {price === undefined || net === undefined ? (
            // Safety net: priceList fields are optional. The seed data has both prices for every product.
            <p className="alert alert-info">Not available in {country.currency}.</p>
          ) : (
            <div className="pdp-price">
              <span className="pdp-price-amount">{formatMoney(price, country.currency)}</span>
              <span className="muted small">
                incl. {formatVatRate(country.vatRateBps)} VAT for delivery to{' '}
                <span aria-hidden="true">{flagOf(country.code)}</span> {country.name} · {formatMoney(net, country.currency)}{' '}
                excl. VAT
              </span>
            </div>
          )}

          <p className={`pdp-stock ${soldOut ? 'is-out' : product.inStock <= 0 ? 'is-back' : product.inStock <= 5 ? 'is-low' : 'is-in'}`}>
            <span className="dot" aria-hidden="true" />
            {soldOut
              ? 'Out of stock'
              : product.inStock <= 0
                ? 'Out of stock, available on backorder: ships when it’s back'
                : product.inStock <= 5
                  ? `Only ${product.inStock} left in stock`
                  : 'In stock'}
          </p>

          {!soldOut && price !== undefined && (
            <div className="pdp-buy">
              <QuantityStepper
                value={quantity}
                onChange={setQuantity}
                label={`Quantity of ${product.name}`}
                max={Number.isFinite(left) ? Math.max(1, left) : 1000}
              />
              <button type="button" className="btn btn-primary btn-lg" onClick={add} disabled={left <= 0 || quantity > left}>
                {left <= 0 ? 'All stock is in your cart' : 'Add to cart'}
              </button>
            </div>
          )}
          {inCart > 0 && (
            <p className="hint hint-ok">
              <CheckIcon /> {inCart} in your cart ·{' '}
              <button type="button" className="link-btn" onClick={cart.openDrawer}>
                View cart
              </button>
            </p>
          )}

          <ul className="pdp-perks">
            <li>
              <TruckIcon />
              <span>
                <strong>Delivery to the UK and Ireland.</strong> Your order uses the delivery country on your account.
              </span>
            </li>
            <li>
              <BankIcon />
              <span>
                <strong>Pay by bank.</strong> You approve the payment in your bank; no card details are shared.
              </span>
            </li>
            <li>
              <ClockIcon />
              <span>
                <strong>Reserved for 10 minutes.</strong> Placing an order holds the items while you pay.
              </span>
            </li>
          </ul>
        </div>
      </section>

      {related.length > 0 && (
        <section className="shop-section" aria-labelledby="related-title">
          <h2 id="related-title" className="section-title">
            More in {categoryLabel(slug)}
          </h2>
          <div className="product-grid">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
