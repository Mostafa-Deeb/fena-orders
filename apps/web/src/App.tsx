import { useEffect } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { CartDrawer } from './components/CartDrawer';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { CheckoutPage } from './pages/CheckoutPage';
import { OrderDetailsPage } from './pages/OrderDetailsPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProductPage } from './pages/ProductPage';
import { ProductsPage } from './pages/ProductsPage';
import { SimulatedBankPage } from './pages/SimulatedBankPage';
import { CartProvider } from './state/cart';
import { CountryProvider } from './state/country';
import { CustomerProvider } from './state/customer';
import { ProductsProvider } from './state/products';

export function App() {
  return (
    <CountryProvider>
      <ProductsProvider>
        <CustomerProvider>
          <CartProvider>
            <ScrollToTop />
            <Header />
            <main className="container">
              <Routes>
                <Route path="/" element={<ProductsPage />} />
                <Route path="/products/:id" element={<ProductPage />} />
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
            <Footer />
            <CartDrawer />
          </CartProvider>
        </CustomerProvider>
      </ProductsProvider>
    </CountryProvider>
  );
}

/** New page, top of the page (a router doesn't do this by itself). Filters on the shop page keep the position. */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}
