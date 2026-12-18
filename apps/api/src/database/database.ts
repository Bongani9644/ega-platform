import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Pool, types } from 'pg';

export interface QueryResult<T> {
  rows: T[];
}

/** Anything that can run SQL: the pool, or a transaction. */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Database extends Queryable {
  /** Runs fn in one transaction. Commits on success, rolls back on error. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  /** Runs several statements without parameters (used by migrations). */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export const DATABASE = Symbol('DATABASE');

/** Production and development: node-postgres connection pool. */
export function createPgDatabase(connectionString: string): Database {
  // Calendar dates (DATE) stay as YYYY-MM-DD text, so no time zone can move them to another day.
  const dateAsText = (oid: number, format?: 'text' | 'binary') =>
    oid === types.builtins.DATE ? (v: string) => v : (types.getTypeParser as (o: number, f?: 'text' | 'binary') => (v: string) => unknown)(oid, format);
  const pool = new Pool({ connectionString, max: 10, types: { getTypeParser: dateAsText } as never });
  return {
    async query(sql, params) {
      const r = await pool.query(sql, params as unknown[]);
      return { rows: r.rows };
    },
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await fn({
          query: async (sql, params) => ({ rows: (await client.query(sql, params as unknown[])).rows }),
        });
        await client.query('commit');
        return result;
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },
    async exec(sql) {
      await pool.query(sql);
    },
    close: () => pool.end(),
  };
}

/** Tests: in-process PostgreSQL (PGlite). Same SQL, same row-level security. */
export async function createPgliteDatabase(): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  return {
    query: async (sql, params) => ({ rows: (await db.query(sql, params as unknown[])).rows as never[] }),
    transaction: (fn) =>
      db.transaction(async (tx) =>
        fn({ query: async (sql, params) => ({ rows: (await tx.query(sql, params as unknown[])).rows as never[] }) }),
      ),
    exec: async (sql) => {
      await db.exec(sql);
    },
    close: () => db.close(),
  };
}

export const MIGRATIONS_DIR = resolve(__dirname, '../../../../packages/db/migrations');

/** Applies every migration not yet recorded, in file-name order, each in its own transaction. */
export async function migrate(db: Database, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db.exec(`create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await db.query<{ name: string }>('select name from public.schema_migrations')).rows.map((r) => r.name));
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(dir, file), 'utf8');
    await db.exec(`begin;\n${sql}\ninsert into public.schema_migrations (name) values ('${file.replace(/'/g, "''")}');\ncommit;`);
    applied.push(file);
  }
  return applied;
}
