import type { Queryable } from '../../db/pool.js';
import type { Product } from '../../domain/types.js';

const PRODUCT_COLUMNS = `
  id, name, short_description AS "shortDescription", in_stock AS "inStock",
  allow_selling_when_out_of_stock AS "allowSellingWhenOutOfStock", category,
  json_strip_nulls(json_build_object('gbpMinor', price_gbp_minor, 'eurMinor', price_eur_minor)) AS "priceList"`;

export async function listProducts(db: Queryable): Promise<Product[]> {
  const { rows } = await db.query<Product>(`SELECT ${PRODUCT_COLUMNS} FROM products ORDER BY name`);
  return rows;
}

/**
 * Loads the given products. With `forUpdate`, also locks their rows until the transaction ends, so no other
 * order can change their stock meanwhile. Rows are locked in id order: if two orders locked the same
 * products in different orders, each could wait for the other forever (a deadlock).
 */
export async function findProducts(db: Queryable, ids: string[], opts: { forUpdate?: boolean } = {}): Promise<Product[]> {
  const { rows } = await db.query<Product>(
    `SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ANY($1::text[]) ORDER BY id
     ${opts.forUpdate ? 'FOR UPDATE' : ''}`,
    [ids],
  );
  return rows;
}
