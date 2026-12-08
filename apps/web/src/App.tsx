import { Link, NavLink, Route, Routes } from 'react-router-dom';
import { BoxIcon, CartIcon, StoreIcon } from './components/icons';
import { CheckoutPage } from './pages/CheckoutPage';
import { OrderDetailsPage } from './pages/OrderDetailsPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProductsPage } from './pages/ProductsPage';
import { SimulatedBankPage } from './pages/SimulatedBankPage';
import { CartProvider, useCart } from './state/cart';
import { CountrySelect } from './components/CountrySelect';
import { CountryProvider } from './state/country';
import { CustomerProvider } from './state/customer';

export function App() {
  return (
    <CountryProvider>
      <CustomerProvider>
        <CartProvider>
          <Header />
          <main className="container">
            <Routes>
              <Route path="/" element={<ProductsPage />} />
              <Route path="/checkout" element={<CheckoutPage />} />
              <Route path="/orders" element={<OrdersPage />} />
              <Route path="/orders/:id" element={<OrderDetailsPage />} />
              <Route path="/bank/:providerPaymentId" element={<SimulatedBankPage />} />
              <Route
                path="*"
                element={
                  <div className="empty">
                    <h1>Page not found</h1>
                    <Link to="/" className="btn btn-primary">
                      Back to the shop
                    </Link>
                  </div>
                }
              />
            </Routes>
          </main>
        </CartProvider>
      </CustomerProvider>
    </CountryProvider>
  );
}

function Header() {
  const { count } = useCart();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link to="/" className="brand" aria-label="Nook home">
          <span className="brand-mark" aria-hidden="true">N</span>
          <span className="brand-name">Nook</span>
        </Link>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end>
            <StoreIcon /> <span>Shop</span>
          </NavLink>
          <NavLink to="/orders">
            <BoxIcon /> <span>Orders</span>
          </NavLink>
          <NavLink to="/checkout" className="nav-cart" aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}>
            <CartIcon /> <span>Cart</span>
            {count > 0 && <span className="cart-count">{count}</span>}
          </NavLink>
        </nav>
        <CountrySelect />
      </div>
    </header>
  );
}
