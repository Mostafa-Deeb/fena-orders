import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { formatMoney, priceIn, withVat } from '../lib/format';
import { useCart } from '../state/cart';
import { useCountry } from '../state/country';
import { useProducts } from '../state/products';
import { ArrowRightIcon, CartIcon, LockIcon, TrashIcon, XIcon } from './icons';
import { ProductArt } from './ProductArt';
import { QuantityStepper } from './QuantityStepper';

/**
 * Slide-in cart, opened after adding an item or from the header. Prices are the browsing prices (incl. VAT
 * for the chosen country); the exact amounts for the customer's account come from the quote at checkout.
 * A modal dialog: Escape or the backdrop closes it, and focus moves into it while open.
 */
export function CartDrawer() {
  const cart = useCart();
  const { country } = useCountry();
  const { byId } = useProducts();
  const closeButton = useRef<HTMLButtonElement>(null);
  const open = cart.drawerOpen;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cart.closeDrawer();
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      document.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [open]); // only when it opens or closes (closeDrawer only calls a state setter)

  // Going to another page (a link, back/forward) closes it, so it never stays open over the next page.
  const { pathname } = useLocation();
  useEffect(() => {
    cart.closeDrawer();
  }, [pathname]); // closeDrawer only calls a state setter

  const unitPrice = (productId: string) => {
    const product = byId.get(productId);
    const net = product && country ? priceIn(product, country.currency) : undefined;
    return net === undefined || !country ? undefined : withVat(net, country.vatRateBps);
  };
  const subtotal = cart.lines.reduce((sum, l) => sum + (unitPrice(l.productId) ?? 0) * l.quantity, 0);

  return (
    <div className={`drawer-root${open ? ' is-open' : ''}`} aria-hidden={!open}>
      <div className="drawer-backdrop" onClick={cart.closeDrawer} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" inert={!open}>
        <header className="drawer-head">
          <h2 id="drawer-title">
            Your cart {cart.count > 0 && <span className="muted">({cart.count})</span>}
          </h2>
          <button ref={closeButton} type="button" className="icon-btn icon-btn-plain" onClick={cart.closeDrawer} aria-label="Close cart">
            <XIcon />
          </button>
        </header>

        {cart.lines.length === 0 ? (
          <div className="drawer-empty">
            <span className="empty-icon" aria-hidden="true">
              <CartIcon />
            </span>
            <p>Your cart is empty.</p>
            <button type="button" className="btn btn-secondary" onClick={cart.closeDrawer}>
              Continue shopping
            </button>
          </div>
        ) : (
          <>
            <ul className="drawer-lines">
              {cart.lines.map((line) => {
                const product = byId.get(line.productId);
                const name = product?.name ?? line.productId;
                const price = unitPrice(line.productId);
                return (
                  <li key={line.productId}>
                    {product ? <ProductArt product={product} size="small" /> : <div className="art art-small" />}
                    <div className="drawer-line-info">
                      <Link to={`/products/${line.productId}`} onClick={cart.closeDrawer} className="drawer-line-name">
                        {name}
                      </Link>
                      {price !== undefined && country && (
                        <span className="muted small">{formatMoney(price, country.currency)}</span>
                      )}
                      <div className="drawer-line-actions">
                        <QuantityStepper
                          value={line.quantity}
                          onChange={(q) => cart.setQuantity(line.productId, q)}
                          label={`Quantity of ${name}`}
                        />
                        <button type="button" className="icon-btn" onClick={() => cart.remove(line.productId)} aria-label={`Remove ${name}`}>
                          <TrashIcon />
                        </button>
                      </div>
                    </div>
                    <span className="drawer-line-total">
                      {price !== undefined && country ? formatMoney(price * line.quantity, country.currency) : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
            <footer className="drawer-foot">
              <div className="drawer-subtotal">
                <span>Subtotal</span>
                <strong>{country ? formatMoney(subtotal, country.currency) : '—'}</strong>
              </div>
              <p className="muted small">
                Including VAT for delivery to {country?.name}. Discounts and the exact price for your account are
                shown at checkout.
              </p>
              <Link to="/checkout" className="btn btn-primary btn-lg btn-block" onClick={cart.closeDrawer}>
                <LockIcon /> Checkout <ArrowRightIcon />
              </Link>
              <button type="button" className="btn btn-ghost btn-block" onClick={cart.closeDrawer}>
                Continue shopping
              </button>
            </footer>
          </>
        )}
      </aside>
    </div>
  );
}
