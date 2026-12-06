import { NavLink, Route, Routes } from 'react-router-dom';
import { ProductsPage } from './pages/ProductsPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { OrdersPage } from './pages/OrdersPage';
import { OrderDetailsPage } from './pages/OrderDetailsPage';
import { SimulatedBankPage } from './pages/SimulatedBankPage';

export function App() {
  return (
    <>
      <header className="topbar">
        <strong>Shop</strong>
        <nav>
          <NavLink to="/" end>Products</NavLink>
          <NavLink to="/checkout">Checkout</NavLink>
          <NavLink to="/orders">Orders</NavLink>
        </nav>
      </header>
      <main className="container">
        <Routes>
          <Route path="/" element={<ProductsPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/orders/:id" element={<OrderDetailsPage />} />
          <Route path="/bank/:providerPaymentId" element={<SimulatedBankPage />} />
        </Routes>
      </main>
    </>
  );
}
