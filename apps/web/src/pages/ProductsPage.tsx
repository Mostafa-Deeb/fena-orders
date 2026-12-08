import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Product } from '../api';
import { CheckIcon } from '../components/icons';
import { ProductArt } from '../components/ProductArt';
import { QuantityStepper } from '../components/QuantityStepper';
import { errorMessage } from '../lib/errors';
import { flagOf, formatMoney, priceIn, withVat } from '../lib/format';
import { useCart } from '../state/cart';
import { useCountry } from '../state/country';

export function ProductsPage() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { country, error: countryError } = useCountry();

  useEffect(() => {
    api.products().then(setProducts).catch((e) => setError(errorMessage(e)));
  }, []);

  if (error ?? countryError) return <p className="alert alert-error">{error ?? countryError}</p>;

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Shop</h1>
          <p className="muted">
            {country ? (
              <>
                Prices for delivery to <span aria-hidden="true">{flagOf(country.code)}</span> {country.name}, including
                VAT.
              </>
            ) : (
              'Loading prices…'
            )}
          </p>
        </div>
      </header>

      {!products || !country ? (
        <div className="grid" aria-busy="true" aria-label="Loading products">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="card product skeleton" />
          ))}
        </div>
      ) : (
        <div className="grid">
          {products.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      )}
    </section>
  );
}

function StockPill({ product }: { product: Product }) {
  if (product.inStock > 0) {
    const low = product.inStock <= 5;
    return (
      <span className={`pill ${low ? 'pill-warn' : 'pill-ok'}`}>
        {low ? `Only ${product.inStock} left` : `${product.inStock} in stock`}
      </span>
    );
  }
  return product.allowSellingWhenOutOfStock ? (
    <span className="pill pill-info">Backorder</span>
  ) : (
    <span className="pill pill-muted">Out of stock</span>
  );
}

function ProductCard({ product }: { product: Product }) {
  const { country } = useCountry();
  const cart = useCart();
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);

  if (!country) return null;
  const { currency } = country;
  const net = priceIn(product, currency);
  const price = net === undefined ? undefined : withVat(net, country.vatRateBps);
  const inCart = cart.quantityOf(product.id);
  // Stock is checked again by the API at review and when the order is placed; this only avoids an obvious no.
  const canAddMore = product.allowSellingWhenOutOfStock || inCart + quantity <= product.inStock;
  const unavailable = price === undefined || (!product.allowSellingWhenOutOfStock && product.inStock <= 0);

  function add() {
    cart.add(product.id, quantity);
    setQuantity(1);
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
  }

  return (
    <article className={`card product${unavailable ? ' is-unavailable' : ''}`}>
      <ProductArt product={product} />
      <div className="product-body">
        <div className="product-meta">
          {product.category && <span className="category">{product.category}</span>}
          <StockPill product={product} />
        </div>
        <h3>{product.name}</h3>
        <p className="muted">{product.shortDescription}</p>
        {product.inStock <= 0 && product.allowSellingWhenOutOfStock && (
          <p className="hint">Ships when back in stock.</p>
        )}
        <p className="price">
          {price === undefined ? (
            // Safety net: priceList fields are optional. The seed data has both prices for every product.
            <span className="muted">Not available in {currency}</span>
          ) : (
            <>
              <span className="price-amount">{formatMoney(price, currency)}</span>{' '}
              <span className="price-note">incl. VAT</span>
            </>
          )}
        </p>
        {!unavailable && (
          <div className="add">
            <QuantityStepper value={quantity} onChange={setQuantity} label={`Quantity of ${product.name}`} />
            <button className={`btn ${added ? 'btn-success' : 'btn-primary'}`} onClick={add} disabled={!canAddMore}>
              {added && <CheckIcon />}
              {added ? 'Added' : 'Add to cart'}
            </button>
          </div>
        )}
        {!canAddMore && !unavailable && (
          <p className="hint">
            {inCart >= product.inStock
              ? 'You already have all the stock in your cart.'
              : `Only ${product.inStock - inCart} more available.`}
          </p>
        )}
        {inCart > 0 && (
          <p className="hint hint-ok">
            <CheckIcon /> {inCart} in your <Link to="/checkout">cart</Link>
          </p>
        )}
      </div>
    </article>
  );
}
