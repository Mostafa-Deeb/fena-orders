import type { Queryable } from '../../db/pool.js';
import type { Customer } from '../../domain/types.js';

/**
 * Finds a customer by email, ignoring case, with their coupons. Returns undefined if there is none.
 * (Coupon percentages come back through JSON, where NUMERIC is already a JSON number.)
 */
export async function findCustomerByEmail(db: Queryable, email: string): Promise<Customer | undefined> {
  const { rows } = await db.query<Customer>(
    `SELECT c.id, c.name, c.email,
            c.delivery_country AS "deliveryCountry", c.order_currency AS "orderCurrency",
            c.completed_orders_count AS "completedOrdersCount", c.abandoned_orders_count AS "abandonedOrdersCount",
            COALESCE(
              json_agg(json_build_object('code', d.code, 'expired', d.expired,
                                         'discountPercentage', d.discount_percentage, 'category', d.category)
                       ORDER BY d.code) FILTER (WHERE d.code IS NOT NULL),
              '[]') AS "discountCoupons"
       FROM customers c
       LEFT JOIN discount_coupons d ON d.customer_id = c.id
      WHERE lower(c.email) = lower($1)
      GROUP BY c.id`,
    [email.trim()],
  );
  return rows[0];
}
