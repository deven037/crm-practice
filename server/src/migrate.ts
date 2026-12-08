import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Db } from './pg.js';

/**
 * Numbered SQL migrations: server/migrations/NNN_name.sql, run once each, in order.
 * Which ones have run is kept in schema_migrations, so local PostgreSQL, the test
 * database, PGlite and Neon always end up with the same tables.
 *
 * Each file runs in its own transaction with its schema_migrations row: a file that
 * fails leaves nothing behind and stops the start-up. An advisory lock makes a second
 * server starting at the same moment (Render keeps the old one up during a deploy)
 * wait, then find the file already done.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

// server/migrations, from src/ (tsx) and from dist/ (the build) alike.
const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));
const FILE = /^(\d{3})_([a-z0-9_]+)\.sql$/;
// Any fixed number: every server of this app takes the same lock.
const LOCK = 7_302_001;

export function readMigrations(dir = MIGRATIONS_DIR): Migration[] {
  const list: Migration[] = [];
  for (const file of readdirSync(dir).sort()) {
    const match = FILE.exec(file);
    if (!match) continue;
    const version = Number(match[1]);
    if (list.some((m) => m.version === version)) throw new Error(`Two migrations are numbered ${match[1]}.`);
    list.push({ version, name: match[2], sql: readFileSync(dir + file, 'utf8') });
  }
  return list;
}

/** Runs every migration not yet recorded. Returns the versions it ran. */
export async function migrate(db: Db, migrations: Migration[] = readMigrations()): Promise<number[]> {
  await db.tx(async (query) => {
    await query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    await query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version    integer PRIMARY KEY,
      name       text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
  });
  const { rows } = await db.query<{ version: number }>('SELECT version FROM schema_migrations');
  const done = new Set(rows.map((r) => Number(r.version)));
  const ran: number[] = [];
  for (const m of migrations) {
    if (done.has(m.version)) continue;
    const applied = await db.tx(async (query, exec) => {
      await query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
      const again = await query('SELECT 1 FROM schema_migrations WHERE version = $1', [m.version]);
      if (again.rows.length) return false;
      try {
        await exec(m.sql);
      } catch (error) {
        throw new Error(`Migration ${String(m.version).padStart(3, '0')}_${m.name} failed: ${(error as Error).message}`);
      }
      await query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [m.version, m.name]);
      return true;
    });
    if (applied) ran.push(m.version);
  }
  return ran;
}
