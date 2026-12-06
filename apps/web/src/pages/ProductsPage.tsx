import { useEffect, useState } from 'react';
import { api, formatMoney, type Product } from '../api';

export function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.products().then(setProducts).catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <p className="error">{error}</p>;

  return (
    <section>
      <h1>Products</h1>
      <div className="grid">
        {products.map((p) => (
          <article key={p.id} className="card">
            <h3>{p.name}</h3>
            <p className="muted">{p.shortDescription}</p>
            <p>
              {p.priceList.gbpMinor !== undefined && formatMoney(p.priceList.gbpMinor, 'GBP')}
              {p.priceList.gbpMinor !== undefined && p.priceList.eurMinor !== undefined && ' · '}
              {p.priceList.eurMinor !== undefined && formatMoney(p.priceList.eurMinor, 'EUR')}
              <span className="muted"> excl. VAT</span>
            </p>
            <p className="muted">
              {p.inStock > 0 ? `${p.inStock} in stock` : p.allowSellingWhenOutOfStock ? 'Backorder' : 'Out of stock'}
            </p>
            {/* TODO: quantity input + "Add to cart" (cart state in context/localStorage) */}
            <button disabled>Add to cart (TODO)</button>
          </article>
        ))}
      </div>
    </section>
  );
}
