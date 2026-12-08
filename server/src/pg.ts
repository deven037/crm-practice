import { env } from './env.js';
import { migrate } from './migrate.js';

/**
 * One small database interface with two engines behind it:
 *  - PostgreSQL (Neon in production) when DATABASE_URL is set;
 *  - PGlite (PostgreSQL compiled to run inside Node) otherwise, so local development
 *    and tests need no install and no account.
 * Only features both engines share are used: plain SQL with $n parameters.
 */
export type Query = <T = any>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
/** Runs a script of several statements (no parameters), e.g. a migration file. */
export type Exec = (sql: string) => Promise<void>;

export interface Db {
  query: Query;
  /** Runs fn inside one transaction; rolls back when fn throws. */
  tx<T>(fn: (query: Query, exec: Exec) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS banks (
     id            text PRIMARY KEY,
     display_name  text NOT NULL,
     status        text NOT NULL,
     status_reason text,
     admin_email   text NOT NULL,
     profile       json NOT NULL,
     created_at    timestamptz NOT NULL DEFAULT now(),
     updated_at    timestamptz NOT NULL DEFAULT now(),
     decided_at    timestamptz
   )`,
  `CREATE TABLE IF NOT EXISTS bank_domains (
     domain  text NOT NULL,
     bank_id text NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
     PRIMARY KEY (domain, bank_id)
   )`,
  `CREATE TABLE IF NOT EXISTS bank_assets (
     bank_id    text NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
     kind       text NOT NULL,
     mime       text NOT NULL,
     data_b64   text NOT NULL,
     updated_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (bank_id, kind)
   )`,
  `CREATE TABLE IF NOT EXISTS platform_admins (
     id            text PRIMARY KEY,
     email         text NOT NULL UNIQUE,
     name          text NOT NULL,
     password_hash text NOT NULL
   )`,
  // Every CRM record of every bank. bank_id is part of the key, and every statement
  // that touches this table filters on it. `seq` keeps list order (highest first).
  `CREATE TABLE IF NOT EXISTS records (
     bank_id    text NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
     collection text NOT NULL,
     id         text NOT NULL,
     data       json NOT NULL,
     seq        bigint NOT NULL DEFAULT 0,
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (bank_id, collection, id)
   )`,
  // Kept banks are skipped by the console's "Reset data" and cannot be deleted one by one.
  `ALTER TABLE banks ADD COLUMN IF NOT EXISTS keep boolean NOT NULL DEFAULT false`,
];

async function openPostgres(url: string): Promise<Db> {
  const { default: pg } = await import('pg');
  // int8 (bigint) comes back as a string by default; counts and seq fit in a number.
  pg.types.setTypeParser(20, (value: string) => Number(value));
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  return {
    query: (sql, params) => pool.query(sql, params as any[]) as any,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(
          (sql, params) => client.query(sql, params as any[]) as any,
          async (sql) => { await client.query(sql); },
        );
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function openPglite(dataDir: string | undefined): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  // PGlite creates only the last folder of the path; make the ones above it first.
  if (dataDir) (await import('node:fs')).mkdirSync(dataDir, { recursive: true });
  // pg_trgm backs the "contains" search indexes; Neon and PostgreSQL ship it too.
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
  const options = { extensions: { pg_trgm } };
  const lite = dataDir ? new PGlite(dataDir, options) : new PGlite(options);
  await lite.waitReady;
  return {
    query: (sql, params) => lite.query(sql, params as any[]) as any,
    tx: (fn) => lite.transaction((tx) => fn(
      (sql, params) => tx.query(sql, params as any[]) as any,
      async (sql) => { await tx.exec(sql); },
    )) as any,
    close: () => lite.close(),
  };
}

/**
 * Opens PostgreSQL (url) or PGlite (dir; empty: memory only) and brings it up to date:
 * the platform tables, then every numbered file in server/migrations that has not run yet.
 */
export async function openDatabase(url: string, dir?: string): Promise<Db> {
  const db = url ? await openPostgres(url) : await openPglite(dir);
  try {
    for (const statement of SCHEMA) await db.query(statement);
    await migrate(db);
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
  return db;
}

let dbPromise: Promise<Db> | undefined;

export function getDb(): Promise<Db> {
  if (!dbPromise) {
    dbPromise = (async () => {
      // On the hosted service a missing connection string must stop the start-up:
      // falling back to PGlite there would keep data on a disk that is wiped on every deploy.
      if (!env.databaseUrl && process.env.REQUIRE_DATABASE_URL === 'true') {
        throw new Error('DATABASE_URL is not set. Add the PostgreSQL connection string to this service.');
      }
      return openDatabase(env.databaseUrl, env.pgliteDir);
    })();
  }
  return dbPromise;
}

export async function closeDb(): Promise<void> {
  if (!dbPromise) return;
  const db = await dbPromise;
  dbPromise = undefined;
  await db.close();
}
