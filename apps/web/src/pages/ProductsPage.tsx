import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRightIcon, SearchIcon, SparkleIcon } from '../components/icons';
import { ProductArt } from '../components/ProductArt';
import { ProductCard } from '../components/ProductCard';
import { CATEGORIES, categoryLabel, categoryOf, isCategory, isSort, queryCatalog, SORTS, type CategorySlug } from '../lib/catalog';
import { flagOf } from '../lib/format';
import { useCountry } from '../state/country';
import { useProducts } from '../state/products';

/** The shop: home (hero + categories + everything), a category, or search results, all driven by the URL. */
export function ProductsPage() {
  const { products, error } = useProducts();
  const { country, error: countryError } = useCountry();
  const [params, setParams] = useSearchParams();
  const category = isCategory(params.get('category')) ? (params.get('category') as CategorySlug) : undefined;
  const search = params.get('q')?.trim() || undefined;
  const sort = isSort(params.get('sort')) ? params.get('sort')! : 'featured';
  const isHome = !category && !search;

  if (error ?? countryError) return <p className="alert alert-error">{error ?? countryError}</p>;

  const results = products && country ? queryCatalog(products, { category, search, sort: sort as never, currency: country.currency }) : null;

  function setSort(value: string) {
    const next = new URLSearchParams(params);
    if (value === 'featured') next.delete('sort');
    else next.set('sort', value);
    setParams(next, { replace: true });
  }

  return (
    <>
      {isHome && products && <Hero />}
      {isHome && products && <CategoryTiles counts={countByCategory(products)} />}

      <section className="shop-section" aria-labelledby="results-title">
        <div className="shop-head">
          <div>
            {category && (
              <nav className="breadcrumb" aria-label="Breadcrumb">
                <Link to="/">Shop</Link> <span aria-hidden="true">/</span> <span>{categoryLabel(category)}</span>
              </nav>
            )}
            <h1 id="results-title" className={isHome ? 'section-title' : undefined}>
              {search ? <>Results for “{search}”</> : category ? categoryLabel(category) : 'All products'}
            </h1>
            <p className="muted">
              {category && `${CATEGORIES.find((c) => c.slug === category)?.blurb}. `}
              {country && (
                <>
                  Prices for delivery to <span aria-hidden="true">{flagOf(country.code)}</span> {country.name}, VAT included.
                </>
              )}
            </p>
          </div>
          <div className="toolbar">
            {results && (
              <span className="muted small" aria-live="polite">
                {results.length} {results.length === 1 ? 'product' : 'products'}
              </span>
            )}
            <label className="sort">
              <span className="sr-only">Sort by</span>
              <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by">
                {SORTS.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {!results ? (
          <div className="product-grid" aria-busy="true" aria-label="Loading products">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="product-card skeleton" />
            ))}
          </div>
        ) : results.length === 0 ? (
          <div className="empty">
            <span className="empty-icon" aria-hidden="true">
              <SearchIcon />
            </span>
            <h2>No products found</h2>
            <p className="muted">Try another word, or browse a category.</p>
            <Link to="/" className="btn btn-secondary">
              See all products
            </Link>
          </div>
        ) : (
          <div className="product-grid">
            {results.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function countByCategory(products: { category: string | null }[]): Record<CategorySlug, number> {
  const counts: Record<CategorySlug, number> = { furniture: 0, electronics: 0, home: 0 };
  for (const p of products) counts[categoryOf(p as never)]++;
  return counts;
}

function Hero() {
  return (
    <section className="hero">
      <div className="hero-copy">
        <span className="hero-kicker">
          <SparkleIcon /> New season
        </span>
        <h1>Furniture and tech for calmer homes</h1>
        <p>Solid wood, soft fabrics and quiet electronics, delivered to the UK and Ireland. Pay straight from your bank.</p>
        <div className="hero-actions">
          <Link to="/?category=furniture" className="btn btn-dark btn-lg">
            Shop furniture <ArrowRightIcon />
          </Link>
          <Link to="/?category=electronics" className="btn btn-light btn-lg">
            Shop electronics
          </Link>
        </div>
      </div>
      <div className="hero-art" aria-hidden="true">
        <div className="hero-tile hero-tile-a">
          <ProductArt product={{ name: 'Linen Armchair', category: 'furniture' }} size="hero" />
        </div>
        <div className="hero-tile hero-tile-b">
          <ProductArt product={{ name: 'Smart Speaker', category: 'electronics' }} size="hero" />
        </div>
        <div className="hero-tile hero-tile-c">
          <ProductArt product={{ name: 'Ceramic Vase', category: null }} size="hero" />
        </div>
      </div>
    </section>
  );
}

const TILE_ART: Record<CategorySlug, { name: string; category: string | null }> = {
  furniture: { name: 'Oak Dining Table', category: 'furniture' },
  electronics: { name: 'Noise-Cancelling Headphones', category: 'electronics' },
  home: { name: 'Desk Lamp', category: null },
};

function CategoryTiles({ counts }: { counts: Record<CategorySlug, number> }) {
  return (
    <section className="category-tiles" aria-label="Shop by category">
      {CATEGORIES.map((c) => (
        <Link key={c.slug} to={`/?category=${c.slug}`} className={`category-tile tile-${c.slug}`}>
          <ProductArt product={TILE_ART[c.slug]} size="small" />
          <span className="category-tile-text">
            <strong>{c.label}</strong>
            <span>
              {c.blurb} · {counts[c.slug]} items
            </span>
          </span>
          <ArrowRightIcon className="category-tile-arrow" />
        </Link>
      ))}
    </section>
  );
}
