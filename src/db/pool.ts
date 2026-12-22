import pg from 'pg';
import { config } from '../config.js';

// Return NUMERIC as JS numbers (prices/ratings are small).
pg.types.setTypeParser(1700, (v) => Number(v));

const needsSsl = /neon\.tech|supabase\.co|sslmode=require/.test(config.databaseUrl);

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  // A serverless instance serves few requests at once and many instances may run; keep each pool small.
  max: config.serverless ? 4 : 10,
  // Hosted Postgres (Neon) drops idle connections; recycle ours first and keep live ones warm.
  idleTimeoutMillis: 30_000,
  keepAlive: true,
});

// An idle client whose connection the server closed (ECONNRESET) emits 'error' on the pool. Without a
// listener Node treats it as unhandled and the whole process exits. The pool discards that client and
// opens a new one on the next query, so logging is enough.
pool.on('error', (err) => {
  console.warn(`postgres: idle connection dropped (${(err as any).code ?? err.message}); it will be replaced`);
});

export type Db = pg.Pool | pg.PoolClient;

export async function q<T = any>(sql: string, params: unknown[] = [], db: Db = pool): Promise<T[]> {
  const r = await db.query(sql, params);
  return r.rows as T[];
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
