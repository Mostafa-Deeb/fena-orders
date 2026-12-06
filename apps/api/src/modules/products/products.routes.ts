import { Router } from 'express';
import { pool } from '../../db/pool.js';

export const productsRouter = Router();

productsRouter.get('/', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, short_description AS "shortDescription", in_stock AS "inStock",
            allow_selling_when_out_of_stock AS "allowSellingWhenOutOfStock", category,
            json_strip_nulls(json_build_object('gbpMinor', price_gbp_minor, 'eurMinor', price_eur_minor)) AS "priceList"
       FROM products ORDER BY name`,
  );
  res.json(rows);
});
