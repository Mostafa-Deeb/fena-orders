import { Link } from 'react-router-dom';
import { CATEGORIES } from '../lib/catalog';
import { BankIcon, LockIcon, TruckIcon } from './icons';

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-perks">
        <div>
          <TruckIcon />
          <div>
            <strong>Delivery to the UK and Ireland</strong>
            <span>VAT for your delivery country, included in every price</span>
          </div>
        </div>
        <div>
          <BankIcon />
          <div>
            <strong>Pay by bank</strong>
            <span>Approve the payment in your bank, no card needed</span>
          </div>
        </div>
        <div>
          <LockIcon />
          <div>
            <strong>Reserved while you pay</strong>
            <span>Your items are held for 10 minutes after you order</span>
          </div>
        </div>
      </div>
      <div className="footer-inner">
        <div className="footer-brand">
          <Link to="/" className="brand">
            <span className="brand-mark" aria-hidden="true">
              N
            </span>
            <span className="brand-name">Nook</span>
          </Link>
          <p className="muted small">Furniture, tech and décor for calmer homes. A demo shop built for an engineering assessment.</p>
        </div>
        <div>
          <h3>Shop</h3>
          <ul>
            <li>
              <Link to="/">All products</Link>
            </li>
            {CATEGORIES.map((c) => (
              <li key={c.slug}>
                <Link to={`/?category=${c.slug}`}>{c.label}</Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>Your orders</h3>
          <ul>
            <li>
              <Link to="/orders">My orders</Link>
            </li>
            <li>
              <Link to="/checkout">Checkout</Link>
            </li>
          </ul>
        </div>
      </div>
      <div className="footer-base">
        <span>© 2026 Nook (demo). Payments, bank and emails are simulated.</span>
      </div>
    </footer>
  );
}
