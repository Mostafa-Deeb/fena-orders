import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Product } from '../api';
import { errorMessage } from '../lib/errors';

/**
 * The product list, loaded once and shared by the shop, product pages, cart drawer and checkout. Stock and
 * prices shown here are for browsing; the API checks both again at review and when the order is placed.
 */
interface ProductsContextValue {
  products: Product[] | null;
  byId: Map<string, Product>;
  error: string | null;
}

const ProductsContext = createContext<ProductsContextValue | null>(null);

export function ProductsProvider({ children }: { children: ReactNode }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.products().then(setProducts).catch((e) => setError(errorMessage(e)));
  }, []);

  const byId = new Map((products ?? []).map((p) => [p.id, p]));
  return <ProductsContext.Provider value={{ products, byId, error }}>{children}</ProductsContext.Provider>;
}

export function useProducts() {
  const ctx = useContext(ProductsContext);
  if (!ctx) throw new Error('useProducts must be used inside ProductsProvider');
  return ctx;
}
