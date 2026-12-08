import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CATEGORIES } from '../lib/catalog';
import { useCart } from '../state/cart';
import { CountrySelect } from './CountrySelect';
import { BoxIcon, CartIcon, LockIcon, SearchIcon, ShieldIcon, TruckIcon } from './icons';

/** Announcement strip, main bar (brand, search, country, orders, cart) and the category navigation. */
export function Header() {
  const { count, openDrawer } = useCart();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const onShop = location.pathname === '/';
  const activeCategory = onShop ? params.get('category') : null;
  const [search, setSearch] = useState(params.get('q') ?? '');

  // Keep the box in step with the URL (e.g. after clicking a category or going back).
  useEffect(() => {
    setSearch(onShop ? (params.get('q') ?? '') : '');
  }, [onShop, params]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = search.trim();
    navigate(q ? `/?q=${encodeURIComponent(q)}` : '/');
  }

  return (
    <header className="site-header">
      <div className="announce">
        <div className="announce-inner">
          <span>
            <TruckIcon /> Delivery to the UK and Ireland
          </span>
          <span className="hide-sm">
            <ShieldIcon /> Prices include VAT
          </span>
          <span className="hide-sm">
            <LockIcon /> Pay securely by bank
          </span>
        </div>
      </div>

      <div className="mainbar">
        <div className="mainbar-inner">
          <Link to="/" className="brand" aria-label="Nook home">
            <span className="brand-mark" aria-hidden="true">
              N
            </span>
            <span className="brand-name">Nook</span>
          </Link>

          <form className="search" role="search" onSubmit={submit}>
            <SearchIcon className="search-icon" />
            <label htmlFor="site-search" className="sr-only">
              Search products
            </label>
            <input
              id="site-search"
              type="search"
              placeholder="Search furniture, tech, décor…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>

          <div className="mainbar-actions">
            <CountrySelect />
            <NavLink to="/orders" className="header-action">
              <BoxIcon />
              <span>Orders</span>
            </NavLink>
            <button
              type="button"
              className="header-action header-cart"
              onClick={openDrawer}
              aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}
            >
              <CartIcon />
              <span>Cart</span>
              {count > 0 && <span className="cart-count">{count}</span>}
            </button>
          </div>
        </div>
      </div>

      <nav className="catnav" aria-label="Categories">
        <div className="catnav-inner">
          <Link to="/" className={onShop && !activeCategory && !params.get('q') ? 'is-active' : undefined}>
            All products
          </Link>
          {CATEGORIES.map((c) => (
            <Link key={c.slug} to={`/?category=${c.slug}`} className={activeCategory === c.slug ? 'is-active' : undefined}>
              {c.label}
            </Link>
          ))}
        </div>
      </nav>
    </header>
  );
}
