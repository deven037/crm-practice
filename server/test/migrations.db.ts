import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type Db } from '../src/pg.js';
import { migrate, readMigrations } from '../src/migrate.js';
import { starterCards } from '../src/cardSchema.js';

// The tables of the approved design (design/v3/database.html).
const TABLES = [
  'users', 'role_defs', 'org_units', 'accounts', 'contacts', 'notes', 'leads', 'deals', 'deal_stage_history',
  'products', 'quotes', 'quote_line_items', 'campaigns', 'tickets', 'ticket_comments', 'tasks', 'meetings',
  'meeting_attendees', 'meeting_contacts', 'documents', 'document_contents', 'activities', 'notifications', 'audit_log', 'approvals',
  'recycle_bin', 'search_history', 'ds_datasets', 'ds_runs', 'ds_pins', 'bank_settings',
];

// TEST_DATABASE_URL (from server/.env.pg) runs the same checks on real PostgreSQL. Each run
// starts from an empty database, so only a database whose name ends in _test is accepted.
const pgUrl = process.env.TEST_DATABASE_URL ?? '';
const engines: [string, string][] = [['PGlite', '']];
if (pgUrl) {
  const name = decodeURIComponent(new URL(pgUrl).pathname.slice(1));
  if (!name.endsWith('_test')) throw new Error('TEST_DATABASE_URL must name a database ending in _test: every run empties it.');
  engines.push(['PostgreSQL', pgUrl]);
}

async function empty(url: string) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } finally {
    await client.end();
  }
}

for (const [engine, url] of engines) {
  describe(`migrations on ${engine}`, () => {
    let db: Db;

    before(async () => {
      if (url) await empty(url);
      db = await openDatabase(url);
      for (const id of ['bank-a', 'bank-b']) {
        await db.query(
          `INSERT INTO banks (id, display_name, status, admin_email, profile) VALUES ($1, $1, 'active', 'a@x.test', '{}')`,
          [id],
        );
      }
    });
    after(async () => {
      await db?.close();
    });

    it('records every migration once, and a second run does nothing', async () => {
      const { rows } = await db.query('SELECT version, name FROM schema_migrations ORDER BY version');
      assert.deepEqual(rows.map((r) => Number(r.version)), readMigrations().map((m) => m.version));
      assert.equal(rows[0].name, 'tables');
      assert.deepEqual(await migrate(db), []);
    });

    it('007 gives every bank that already exists the ready-made cards, once', async () => {
      const sql = readMigrations().find((m) => m.version === 7)!.sql;
      await db.query(sql);
      await db.query(sql);
      const { rows } = await db.query(`SELECT bank_id, id, data FROM bank_settings WHERE kind = 'cardDefs' ORDER BY bank_id, id`);
      const starters = starterCards().map((c) => c.id).sort();
      for (const bank of ['bank-a', 'bank-b']) assert.deepEqual(rows.filter((r) => r.bank_id === bank).map((r) => r.id), starters);
      const held = rows.find((r) => r.id === 'card-products-held')!;
      const data = (typeof held.data === 'string' ? JSON.parse(held.data) : held.data) as { published: { name: string }; version: number };
      assert.equal(data.published.name, 'Products held');
      assert.equal(data.version, 1);
      await db.query(`DELETE FROM bank_settings WHERE kind = 'cardDefs'`);
    });

    it('creates every table of the design, and no old records table', async () => {
      const { rows } = await db.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
      );
      const have = new Set(rows.map((r) => r.table_name));
      for (const t of [...TABLES, 'banks', 'schema_migrations']) assert.ok(have.has(t), `missing table ${t}`);
      assert.ok(!have.has('records'), 'records is gone');
      const flag = await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'banks' AND column_name = 'data_in_tables'`);
      assert.equal(flag.rows.length, 0, 'banks.data_in_tables is gone');
    });

    it('refuses a link to a row of another bank', async () => {
      await db.query(`INSERT INTO users (bank_id, id, name, email, password_hash, role) VALUES ('bank-a', 'u1', 'Asha', 'asha@a.test', '!', 'admin')`);
      await assert.rejects(
        db.query(`INSERT INTO leads (bank_id, id, name, status, owner_id) VALUES ('bank-b', 'l1', 'Lead', 'New', 'u1')`),
        /foreign key/i,
      );
      await db.query(`INSERT INTO leads (bank_id, id, name, status, owner_id) VALUES ('bank-a', 'l1', 'Lead', 'New', 'u1')`);
    });

    it('keeps emails unique per bank, ignoring case', async () => {
      await assert.rejects(
        db.query(`INSERT INTO users (bank_id, id, name, email, password_hash, role) VALUES ('bank-a', 'u2', 'X', 'ASHA@a.test', '!', 'agent')`),
        /duplicate key/i,
      );
      await db.query(`INSERT INTO users (bank_id, id, name, email, password_hash, role) VALUES ('bank-b', 'u1', 'Asha', 'asha@a.test', '!', 'admin')`);
    });

    it('clears an optional link and deletes child rows with their parent', async () => {
      await db.query(`INSERT INTO campaigns (bank_id, id, name, status) VALUES ('bank-a', 'c1', 'Spring', 'Active')`);
      await db.query(`UPDATE leads SET campaign_id = 'c1' WHERE bank_id = 'bank-a' AND id = 'l1'`);
      await db.query(`DELETE FROM campaigns WHERE bank_id = 'bank-a' AND id = 'c1'`);
      const lead = await db.query(`SELECT campaign_id, owner_id FROM leads WHERE bank_id = 'bank-a' AND id = 'l1'`);
      assert.deepEqual(lead.rows[0], { campaign_id: null, owner_id: 'u1' });

      await db.query(`INSERT INTO quotes (bank_id, id, quote_number, status) VALUES ('bank-a', 'q1', 'Q-1', 'Draft')`);
      await db.query(
        `INSERT INTO quote_line_items (bank_id, id, quote_id, position, product_name, quantity, unit_price, discount_pct)
         VALUES ('bank-a', 'li1', 'q1', 1, 'Loan', 2, 1500.50, 0)`,
      );
      const total = await db.query(`SELECT sum(quantity * unit_price)::text AS total FROM quote_line_items WHERE quote_id = 'q1'`);
      assert.equal(total.rows[0].total, '3001.00000');
      await db.query(`DELETE FROM quotes WHERE bank_id = 'bank-a' AND id = 'q1'`);
      const left = await db.query(`SELECT count(*)::int AS n FROM quote_line_items WHERE bank_id = 'bank-a'`);
      assert.equal(left.rows[0].n, 0);
    });

    it('deleting a bank deletes all its rows', async () => {
      await db.query(`DELETE FROM banks WHERE id = 'bank-b'`);
      const users = await db.query(`SELECT count(*)::int AS n FROM users WHERE bank_id = 'bank-b'`);
      assert.equal(users.rows[0].n, 0);
    });

    it('finds rows with a "contains" search', async () => {
      const { rows } = await db.query(`SELECT id FROM leads WHERE bank_id = 'bank-a' AND name ILIKE $1`, ['%ea%']);
      assert.deepEqual(rows.map((r) => r.id), ['l1']);
    });

    it('drops records only when every bank in it has moved into the tables', async () => {
      // Bring back the state before 003: a records table and the move flag.
      await db.query(`CREATE TABLE records (bank_id text NOT NULL REFERENCES banks(id) ON DELETE CASCADE, collection text NOT NULL,
        id text NOT NULL, data json NOT NULL, seq bigint NOT NULL DEFAULT 0, PRIMARY KEY (bank_id, collection, id))`);
      await db.query('ALTER TABLE banks ADD COLUMN data_in_tables boolean NOT NULL DEFAULT false');
      await db.query(`INSERT INTO banks (id, display_name, status, admin_email, profile) VALUES ('bank-c', 'bank-c', 'active', 'c@x.test', '{}')`);
      await db.query(`UPDATE banks SET data_in_tables = true WHERE id = 'bank-c'`);
      await db.query(`INSERT INTO records (bank_id, collection, id, data) VALUES ('bank-a', 'leads', 'old-1', '{}'), ('bank-c', 'leads', 'old-2', '{}')`);
      const drop = readMigrations().find((m) => m.name === 'drop_records')!;
      assert.ok(drop, 'migration 003 exists');

      // bank-a never moved: nothing is dropped.
      await assert.rejects(migrate(db, [{ ...drop, version: 990 }]), /has not moved into the tables/);
      assert.ok((await db.query(`SELECT to_regclass('public.records') AS t`)).rows[0].t, 'records is still there');
      assert.equal((await db.query('SELECT count(*)::int AS n FROM records')).rows[0].n, 2, 'and still holds both rows');

      // Once it has moved, the table and the flag go.
      await db.query(`UPDATE banks SET data_in_tables = true WHERE id = 'bank-a'`);
      assert.deepEqual(await migrate(db, [{ ...drop, version: 991 }]), [991]);
      assert.equal((await db.query(`SELECT to_regclass('public.records') AS t`)).rows[0].t, null);
      const flag = await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'banks' AND column_name = 'data_in_tables'`);
      assert.equal(flag.rows.length, 0);
      await db.query('DELETE FROM schema_migrations WHERE version IN (990, 991)');
    });

    it('008 moves name-only contact files and ticket attachments into documents, marked, and drops record_files', async () => {
      assert.equal((await db.query(`SELECT to_regclass('public.record_files') AS t`)).rows[0].t, null, 'record_files is gone');
      // Bring back the table as it was, with one old attachment, and run the move again.
      await db.query(`CREATE TABLE record_files (bank_id text NOT NULL, id text NOT NULL, record_module text NOT NULL, record_id text NOT NULL,
        name text NOT NULL, size bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), position integer NOT NULL DEFAULT 0)`);
      await db.query(`INSERT INTO record_files (bank_id, id, record_module, record_id, name, size) VALUES ('bank-a', 'f1', 'tickets', 't1', 'scan.pdf', 2048)`);
      const sql = readMigrations().find((m) => m.version === 8)!.sql;
      await db.tx((_q, exec) => exec(sql.slice(sql.indexOf('-- Contact files'))));
      const { rows } = await db.query(`SELECT id, record_module, record_id, name, size, name_only, category_id FROM documents WHERE bank_id = 'bank-a'`);
      assert.deepEqual(rows.map((r) => ({ ...r, size: Number(r.size) })), [
        { id: 'doc-tickets-t1-f1', record_module: 'tickets', record_id: 't1', name: 'scan.pdf', size: 2048, name_only: true, category_id: 'cat-other' },
      ]);
      assert.equal((await db.query(`SELECT to_regclass('public.record_files') AS t`)).rows[0].t, null);
      const col = await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'banks' AND column_name = 'file_allowance_mb'`);
      assert.equal(col.rows.length, 1);
      await db.query(`DELETE FROM documents WHERE bank_id = 'bank-a'`);
    });

    it('009 moves contact notes into notes and gives notifications a kind', async () => {
      assert.equal((await db.query(`SELECT to_regclass('public.contact_notes') AS t`)).rows[0].t, null, 'contact_notes is gone');
      // Bring back the old table with one note, and run the move again.
      await db.query(`CREATE TABLE contact_notes (bank_id text NOT NULL, id text NOT NULL, contact_id text NOT NULL, text text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(), position integer NOT NULL DEFAULT 0)`);
      await db.query(`INSERT INTO contact_notes (bank_id, id, contact_id, text, created_at) VALUES ('bank-a', 'n1', 'c1', 'Met at the branch', '2026-11-01T10:00:00Z')`);
      const sql = readMigrations().find((m) => m.version === 9)!.sql;
      await db.tx((_q, exec) => exec(sql.slice(sql.indexOf('-- Contact notes so far'))));
      const { rows } = await db.query(`SELECT id, record_module, record_id, text, author_id, author_name, mentions FROM notes WHERE bank_id = 'bank-a'`);
      assert.deepEqual(rows, [{ id: 'n1', record_module: 'contacts', record_id: 'c1', text: 'Met at the branch', author_id: null, author_name: '', mentions: [] }]);
      assert.equal((await db.query(`SELECT to_regclass('public.contact_notes') AS t`)).rows[0].t, null);
      for (const col of ['kind', 'actor_id', 'actor_name', 'record_module', 'record_id', 'note_id']) {
        const c = await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'notifications' AND column_name = $1`, [col]);
        assert.equal(c.rows.length, 1, col);
      }
      await db.query(`DELETE FROM notes WHERE bank_id = 'bank-a'`);
    });

    it('rolls back a migration that fails, and records nothing', async () => {
      await assert.rejects(
        migrate(db, [{ version: 999, name: 'broken', sql: 'CREATE TABLE half_done (id int); SELECT no_such_column FROM half_done;' }]),
        /Migration 999_broken failed/,
      );
      const table = await db.query(`SELECT to_regclass('public.half_done') AS t`);
      assert.equal(table.rows[0].t, null);
      const rec = await db.query('SELECT 1 FROM schema_migrations WHERE version = 999');
      assert.equal(rec.rows.length, 0);
    });
  });
}
