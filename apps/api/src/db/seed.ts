/**
 * Seeds customers/products from src/db/seed-data/*.json.
 * TODO: replace the sample JSON with the initial data provided by Fena (same shape).
 * Re-runnable: upserts by id.
 */
import customers from './seed-data/customers.json' with { type: 'json' };
import products from './seed-data/products.json' with { type: 'json' };
import type { Customer, Product } from '../domain/types.js';
import { pool, withTransaction } from './pool.js';

export async function seed(): Promise<void> {
  await withTransaction(async (db) => {
    for (const c of customers as Customer[]) {
      await db.query(
        `INSERT INTO customers (id, name, email, delivery_country, order_currency,
           completed_orders_count, abandoned_orders_count)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email,
           delivery_country = EXCLUDED.delivery_country, order_currency = EXCLUDED.order_currency`,
        [c.id, c.name, c.email, c.deliveryCountry, c.orderCurrency, c.completedOrdersCount, c.abandonedOrdersCount],
      );
      for (const k of c.discountCoupons) {
        await db.query(
          `INSERT INTO discount_coupons (customer_id, code, expired, discount_percentage, category)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (customer_id, code) DO UPDATE SET expired = EXCLUDED.expired,
             discount_percentage = EXCLUDED.discount_percentage, category = EXCLUDED.category`,
          [c.id, k.code, k.expired, k.discountPercentage, k.category],
        );
      }
    }
    for (const p of products as Product[]) {
      await db.query(
        `INSERT INTO products (id, name, short_description, in_stock, allow_selling_when_out_of_stock,
           category, price_gbp_minor, price_eur_minor)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, short_description = EXCLUDED.short_description,
           in_stock = EXCLUDED.in_stock, allow_selling_when_out_of_stock = EXCLUDED.allow_selling_when_out_of_stock,
           category = EXCLUDED.category, price_gbp_minor = EXCLUDED.price_gbp_minor,
           price_eur_minor = EXCLUDED.price_eur_minor`,
        [p.id, p.name, p.shortDescription, p.inStock, p.allowSellingWhenOutOfStock, p.category,
         p.priceList.gbpMinor ?? null, p.priceList.eurMinor ?? null],
      );
    }
  });
  console.log(`seeded ${customers.length} customers, ${products.length} products`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed()
    .then(() => pool.end())
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
