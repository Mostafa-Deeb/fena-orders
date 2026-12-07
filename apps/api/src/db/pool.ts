import pg from 'pg';
import { config } from '../config.js';

// Return BIGINT/NUMERIC as JS numbers (all money is integer minor units, well within safe range).
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

/** The pool or a transaction's client: repositories accept either, so they work inside and outside transactions. */
export type Queryable = Pick<pg.Pool, 'query'> | pg.PoolClient;

/** True if `err` is a Postgres unique violation, optionally on a specific constraint. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === '23505' && (constraint === undefined || e.constraint === constraint);
}

/** Run `fn` inside a single DB transaction. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
