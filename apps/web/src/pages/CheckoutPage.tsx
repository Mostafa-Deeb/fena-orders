import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, type OrderRequest, type Quote } from '../api';
import { AlertIcon, ArrowLeftIcon, CartIcon, ClockIcon, InfoIcon, LockIcon, TagIcon, TrashIcon } from '../components/icons';
import { ProductArt } from '../components/ProductArt';
import { QuantityStepper } from '../components/QuantityStepper';
import { Totals } from '../components/Totals';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { errorCode } from '../lib/errors';
import { formatMoney, priceIn, withVat } from '../lib/format';
import { useCart } from '../state/cart';
import { useCountry } from '../state/country';
import { useCustomer } from '../state/customer';
import { useProducts } from '../state/products';

/**
 * One Idempotency-Key per order request. Clicking "Place order" again, or retrying after a lost response,
 * sends the same key, so the API returns the order it already created instead of a second one. Changing the
 * cart, email or coupon is a different order, so it gets a new key.
 */
function useIdempotencyKey() {
  const current = useRef<{ request: string; key: string } | null>(null);
  return (request: OrderRequest): string => {
    const json = JSON.stringify(request);
    if (current.current?.request !== json) current.current = { request: json, key: crypto.randomUUID() };
    return current.current.key;
  };
}

export function CheckoutPage() {
  const cart = useCart();
  const { country } = useCountry();
  const customer = useCustomer();
  const navigate = useNavigate();
  const keyFor = useIdempotencyKey();

  const { byId: products, error: productsError } = useProducts();
  const [email, setEmail] = useState(customer.email ?? ''); // remembered from an earlier order on this device
  const [couponCode, setCouponCode] = useState('');
  // The quote is shown only while it matches the form exactly; any edit means "review again".
  const [quoted, setQuoted] = useState<{ request: string; quote: Quote } | null>(null);

  const request: OrderRequest = {
    email: email.trim(),
    items: cart.lines,
    ...(couponCode.trim() ? { couponCode: couponCode.trim() } : {}),
  };
  const requestJson = JSON.stringify(request);
  const quote = quoted?.request === requestJson ? quoted.quote : null;

  const review = useAsyncAction(async () => {
    const q = await api.quote(request);
    setQuoted({ request: requestJson, quote: q });
  });

  // On phones the review sits below the form, out of sight: bring it into view when a new quote arrives.
  const reviewRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (quoted && window.matchMedia?.('(max-width: 899px)').matches) {
      reviewRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [quoted]);

  const place = useAsyncAction(async () => {
    let order;
    try {
      // The reviewed total goes with the order: if a price changed since, the API refuses instead of charging
      // a different amount. The key stays tied to the request itself, so a retry still reuses it.
      order = await api.createOrder({ ...request, expectedTotalMinor: quote?.totalMinor }, keyFor(request));
    } catch (e) {
      if (errorCode(e) === 'price_changed') {
        const fresh = await api.quote(request).catch(() => null); // show the new prices to review
        if (fresh) setQuoted({ request: requestJson, quote: fresh });
      }
      throw e;
    }
    // Remember who ordered on this device, so "My orders" shows their orders, an expired one included.
    // A different email later replaces it: one customer at a time.
    customer.remember(request.email);
    cart.clear();
    navigate(`/orders/${order.id}`);
  });

  function onReview(e: FormEvent) {
    e.preventDefault();
    place.setError(null);
    void review.run();
  }

  if (cart.lines.length === 0) {
    return (
      <section className="empty">
        <span className="empty-icon" aria-hidden="true">
          <CartIcon />
        </span>
        <h1>Your cart is empty</h1>
        <p className="muted">Add a few products and come back here to review your order.</p>
        <Link to="/" className="btn btn-primary">
          Browse products
        </Link>
      </section>
    );
  }

  // Before review: an estimate from the browsing prices. The quote replaces it with the exact amounts.
  const unitPrice = (productId: string) => {
    const product = products.get(productId);
    const net = product && country ? priceIn(product, country.currency) : undefined;
    return net === undefined || !country ? undefined : withVat(net, country.vatRateBps);
  };
  const estimate = cart.lines.reduce((sum, l) => sum + (unitPrice(l.productId) ?? 0) * l.quantity, 0);

  return (
    <section>
      <header className="page-head">
        <div>
          <Link to="/" className="back-link">
            <ArrowLeftIcon /> Continue shopping
          </Link>
          <h1>Checkout</h1>
        </div>
      </header>
      {productsError && <p className="alert alert-error">{productsError}</p>}

      <div className="checkout-grid">
        <div className="checkout-main">
          <div className="card">
            <h2 className="card-title">
              Your cart <span className="muted">({cart.count} {cart.count === 1 ? 'item' : 'items'})</span>
            </h2>
            <ul className="cart-lines">
              {cart.lines.map((line) => {
                const product = products.get(line.productId);
                const name = product?.name ?? line.productId;
                const price = unitPrice(line.productId);
                return (
                  <li key={line.productId} className="cart-line">
                    {product ? <ProductArt product={product} size="small" /> : <div className="art art-small" />}
                    <div className="cart-line-info">
                      <span className="cart-line-name">{name}</span>
                      <span className="muted small">
                        {price === undefined || !country ? '' : `${formatMoney(price, country.currency)} each incl. VAT`}
                      </span>
                    </div>
                    <QuantityStepper
                      value={line.quantity}
                      onChange={(q) => cart.setQuantity(line.productId, q)}
                      label={`Quantity of ${name}`}
                    />
                    <button className="icon-btn" onClick={() => cart.remove(line.productId)} aria-label={`Remove ${name}`}>
                      <TrashIcon />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <form className="card form" onSubmit={onReview}>
            <h2 className="card-title">Your details</h2>
            <div className="field">
              <label htmlFor="checkout-email">Email</label>
              <input
                id="checkout-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="olivia@example.com"
              />
              <span className="field-hint">Your account decides the delivery country and currency.</span>
            </div>
            <div className="field">
              <label htmlFor="checkout-coupon">
                Coupon code <span className="muted">(optional)</span>
              </label>
              <div className="input-icon">
                <TagIcon />
                <input
                  id="checkout-coupon"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value)}
                  placeholder="WELCOME10"
                  autoCapitalize="characters"
                />
              </div>
            </div>
            <button type="submit" className="btn btn-secondary" disabled={review.pending || place.pending}>
              {review.pending && <span className="spinner" aria-hidden="true" />}
              {review.pending ? 'Checking…' : quote ? 'Review again' : 'Review order'}
            </button>
            {review.error && (
              <p className="alert alert-error" role="alert">
                <AlertIcon />
                {review.error}
              </p>
            )}
          </form>
        </div>

        <aside className="checkout-side">
          {quote ? (
            <div className="card summary review" ref={reviewRef}>
              <h2 className="card-title">Review your order</h2>
              <AccountNote quote={quote} />
              {/* Line amounts are before VAT (unlike the cart's "incl. VAT" prices); VAT is added in the totals. */}
              <p className="muted small">Items (excl. VAT)</p>
              <ul className="summary-lines">
                {quote.lines.map((l) => (
                  <li key={l.productId}>
                    <span>
                      {l.productName} <span className="muted">× {l.quantity}</span>
                      {l.discountMinor > 0 && (
                        <span className="line-discount">−{formatMoney(l.discountMinor, quote.currency)}</span>
                      )}
                    </span>
                    <span>{formatMoney(l.lineTotalMinor, quote.currency)}</span>
                  </li>
                ))}
              </ul>
              <Totals {...quote} />
              <button
                className="btn btn-primary btn-lg btn-block"
                onClick={() => void place.run()}
                disabled={place.pending || review.pending}
              >
                {place.pending ? <span className="spinner" aria-hidden="true" /> : <LockIcon />}
                {place.pending ? 'Placing order…' : `Place order · ${formatMoney(quote.totalMinor, quote.currency)}`}
              </button>
              <p className="fine-print">
                <ClockIcon /> After placing the order you have 10 minutes to pay. Delivery to {quote.deliveryCountry}.
              </p>
              {place.error && (
                <p className="alert alert-error" role="alert">
                  <AlertIcon />
                  {place.error}
                </p>
              )}
            </div>
          ) : (
            <div className="card summary">
              <h2 className="card-title">Order summary</h2>
              <dl className="totals">
                <dt>Estimated total</dt>
                <dd className="total">{country ? formatMoney(estimate, country.currency) : '—'}</dd>
              </dl>
              <p className="fine-print">
                <InfoIcon /> Enter your email and review the order to see the exact price, discount and VAT for your
                account.
              </p>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}

/**
 * The order uses the customer's own delivery country (VAT) and currency from their account. Say so when they
 * differ from the "Deliver to" country the customer browsed with, so the prices on this screen aren't a surprise.
 */
function AccountNote({ quote }: { quote: Quote }) {
  const { countries, country } = useCountry();
  if (!country || (quote.deliveryCountry === country.code && quote.currency === country.currency)) return null;
  const accountCountry = countries.find((c) => c.code === quote.deliveryCountry)?.name ?? quote.deliveryCountry;
  return (
    <p className="alert alert-info">
      <InfoIcon />
      <span>
        Your account delivers to {accountCountry} and pays in {quote.currency}, so this order uses {accountCountry}{' '}
        VAT and is priced in {quote.currency}.
      </span>
    </p>
  );
}
