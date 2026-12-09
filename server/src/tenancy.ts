import type { Response } from 'express';
import { COLLECTION_NAMES, Store } from './db.js';
import { getDb, type Query } from './pg.js';
import { runWithBankStore } from './context.js';
import {
  TABLE_MAPS, SETTINGS_COLLECTIONS, readColumns, toRows, fromRows, sameRecord, firstDifference,
  type Columns, type TableMap,
} from './tables.js';

/**
 * One bank's data in memory, kept in step with the bank's tables (migrations 001, 002).
 *
 * A bank's records are read from PostgreSQL the first time the bank is used. Routes
 * then read and change them in memory exactly as before. After every request that
 * may have changed something, flush() compares memory with what was last saved and
 * writes only the difference, in one transaction, before the response is sent.
 *
 * The first time a bank is loaded after the move to proper tables, its rows in the old
 * records table are copied into the tables (moveBank). records itself is not changed.
 *
 * This assumes one API process (which the free hosting plan provides): a second
 * process would not see the first one's changes until it restarted.
 */
export class BankStore {
  readonly store = new Store();
  /** collection -> record id -> the JSON text last saved. */
  private saved = new Map<string, Map<string, string>>();
  private maxSeq = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(readonly bankId: string) {}

  async load(): Promise<void> {
    const db = await getDb();
    const columns = await columnsOf();
    const flag = await db.query<{ data_in_tables: boolean }>('SELECT data_in_tables FROM banks WHERE id = $1', [this.bankId]);
    if (flag.rows[0] && !flag.rows[0].data_in_tables) await moveBank(this.bankId, columns);
    const { items, maxSeq } = await readBank(db.query, this.bankId, columns);
    this.maxSeq = maxSeq;
    for (const name of COLLECTION_NAMES) {
      const list = items.get(name) ?? [];
      (this.store[name] as any).seed(list);
      this.saved.set(name, new Map(list.map((item) => [item.id as string, JSON.stringify(item)])));
    }
  }

  /** Saves whatever changed in memory since the last save. Calls run one after another. */
  flush(): Promise<void> {
    const run = this.queue.then(() => this.saveChanges());
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async saveChanges(): Promise<void> {
    const changes = diff(this.store, this.saved, this.maxSeq);
    if (changes.empty) return;
    const db = await getDb();
    const columns = await columnsOf();
    await db.tx((query) => writeChanges(query, this.bankId, changes, columns));
    this.saved = changes.next;
    this.maxSeq = changes.maxSeq;
  }

  /** Runs fn with `store` (db.ts) pointing at this bank. */
  run<T>(fn: () => T): T {
    return runWithBankStore(this.bankId, this.store, fn);
  }
}

// ---------- reading ----------

let columnsPromise: Promise<Columns> | undefined;
export function columnsOf(): Promise<Columns> {
  if (!columnsPromise) {
    columnsPromise = getDb().then((db) => readColumns(db.query));
    columnsPromise.catch(() => (columnsPromise = undefined));
  }
  return columnsPromise;
}

/** Every record of one bank from the tables, newest first, as the routes know them. */
async function readBank(query: Query, bankId: string, columns: Columns): Promise<{ items: Map<string, any[]>; maxSeq: number }> {
  const items = new Map<string, any[]>();
  let maxSeq = 0;
  for (const map of TABLE_MAPS) {
    const { rows } = await query(`SELECT * FROM ${map.table} WHERE bank_id = $1 ORDER BY seq DESC, id`, [bankId]);
    for (const row of rows) maxSeq = Math.max(maxSeq, Number(row.seq));
    items.set(map.collection, await toItems(query, bankId, map, rows, columns, false));
  }
  const settings = await query<{ kind: string; data: unknown; seq: number }>(
    'SELECT kind, data, seq FROM bank_settings WHERE bank_id = $1 ORDER BY seq DESC, id',
    [bankId],
  );
  for (const row of settings.rows) {
    maxSeq = Math.max(maxSeq, Number(row.seq));
    if (!items.has(row.kind)) items.set(row.kind, []);
    items.get(row.kind)!.push(typeof row.data === 'string' ? JSON.parse(row.data) : row.data);
  }
  return { items, maxSeq };
}

/**
 * Turns rows of one table into records as the routes know them, child lists included.
 * onlyThese: read the child rows of these rows only (a page of a list), not the whole bank's.
 */
export async function toItems(
  query: Query, bankId: string, map: TableMap, rows: Record<string, unknown>[], columns: Columns, onlyThese: boolean,
): Promise<any[]> {
  if (onlyThese && rows.length === 0) return [];
  const children = new Map<string, Map<string, Record<string, unknown>[]>>();
  for (const c of map.children) {
    const fixed = Object.entries(c.fixed ?? {});
    const params: unknown[] = [bankId, ...fixed.map(([, v]) => v)];
    let where = fixed.map(([col], i) => ` AND ${col} = $${i + 2}`).join('');
    if (onlyThese) {
      params.push(rows.map((row) => row.id));
      where += ` AND ${c.parent} = ANY($${params.length}::text[])`;
    }
    const found = await query(`SELECT * FROM ${c.table} WHERE bank_id = $1${where} ORDER BY ${c.parent}, position`, params);
    const byParent = new Map<string, Record<string, unknown>[]>();
    for (const row of found.rows) {
      const parent = row[c.parent] as string;
      if (!byParent.has(parent)) byParent.set(parent, []);
      byParent.get(parent)!.push(row);
    }
    children.set(c.field, byParent);
  }
  return rows.map((row) => {
    const own = new Map([...children].map(([field, byParent]) => [field, byParent.get(row.id as string) ?? []]));
    return fromRows(map, row, own, columns);
  });
}

// ---------- what changed ----------

interface Changes {
  empty: boolean;
  /** collection -> records to insert or update (seq: null keeps the saved one). */
  upserts: Map<string, { item: any; seq: number | null }[]>;
  /** collection -> ids removed. */
  deletes: Map<string, string[]>;
  next: Map<string, Map<string, string>>;
  maxSeq: number;
}

function diff(store: Store, saved: Map<string, Map<string, string>>, maxSeq: number): Changes {
  const upserts = new Map<string, { item: any; seq: number | null }[]>();
  const deletes = new Map<string, string[]>();
  const next = new Map<string, Map<string, string>>();
  let seq = maxSeq;
  let empty = true;
  for (const name of COLLECTION_NAMES) {
    const before = saved.get(name) ?? new Map<string, string>();
    const now = new Map<string, string>();
    const list = (store[name] as any).all() as { id: string }[];
    const changed: { item: any; seq: number | null }[] = [];
    // Walk from the end so the first item in the list gets the highest seq:
    // loading by seq DESC then gives the same order back.
    for (let index = list.length - 1; index >= 0; index--) {
      const item = list[index];
      const json = JSON.stringify(item);
      now.set(item.id, json);
      const old = before.get(item.id);
      if (old === json) continue;
      changed.push({ item, seq: old === undefined ? ++seq : null });
    }
    const removed = [...before.keys()].filter((id) => !now.has(id));
    if (changed.length) upserts.set(name, changed);
    if (removed.length) deletes.set(name, removed);
    if (changed.length || removed.length) empty = false;
    next.set(name, now);
  }
  return { empty, upserts, deletes, next, maxSeq: seq };
}

// ---------- writing ----------

const q = (name: string) => `"${name}"`;

/** The value a NOT NULL column gets when a record has nothing for it. */
function fallback(info: { sqlType: string; udt: string; default: string | null }): string {
  if (info.default) return info.default;
  if (info.sqlType.endsWith('[]')) return `'{}'`;
  switch (info.udt) {
    case 'text': return `''`;
    case 'bool': return 'false';
    case 'timestamptz': return 'now()';
    case 'jsonb': case 'json': return `'{}'`;
    default: return '0';
  }
}

/** INSERT ... SELECT FROM jsonb_to_recordset($2) for the given columns of a table. */
function insertSql(table: string, cols: string[], columns: Columns, conflict: string): string {
  const info = columns.get(table)!;
  const defs = cols.map((c) => `${q(c)} ${info.get(c)!.sqlType}`).join(', ');
  const values = cols.map((c) => {
    const col = info.get(c)!;
    return col.notNull ? `COALESCE(x.${q(c)}, ${fallback(col)})` : `x.${q(c)}`;
  }).join(', ');
  return `INSERT INTO ${table} (bank_id, ${cols.map(q).join(', ')})
          SELECT $1, ${values} FROM jsonb_to_recordset($2::jsonb) AS x(${defs}) ${conflict}`;
}

async function writeTable(query: Query, bankId: string, map: TableMap, changed: { item: any; seq: number | null }[], columns: Columns) {
  const info = columns.get(map.table)!;
  const rows: Record<string, unknown>[] = [];
  const children = new Map<string, Record<string, unknown>[]>();
  for (const { item, seq } of changed) {
    const out = toRows(map, item, columns);
    rows.push({ ...out.row, seq });
    for (const [field, list] of out.children) children.set(field, [...(children.get(field) ?? []), ...list]);
  }
  const cols = Object.keys(rows[0]).filter((c) => info.has(c));
  const updates = cols.filter((c) => c !== 'id' && c !== 'seq').map((c) => `${q(c)} = EXCLUDED.${q(c)}`);
  if (info.has('updated_at') && !cols.includes('updated_at')) updates.push('updated_at = now()');
  // New records come with a seq; an update keeps the one already saved.
  const sql = insertSql(map.table, cols, columns, `ON CONFLICT (bank_id, id) DO UPDATE SET ${updates.join(', ')}`);
  await query(sql, [bankId, JSON.stringify(rows.map((r) => ({ ...r, seq: r.seq ?? 0 })))]);

  for (const c of map.children) {
    const parents = changed.map(({ item }) => item.id);
    const fixed = Object.entries(c.fixed ?? {});
    await query(
      `DELETE FROM ${c.table} WHERE bank_id = $1 AND ${c.parent} = ANY($2::text[])${fixed.map(([col], i) => ` AND ${col} = $${i + 3}`).join('')}`,
      [bankId, parents, ...fixed.map(([, v]) => v)],
    );
    const list = children.get(c.field) ?? [];
    if (list.length === 0) continue;
    const childCols = Object.keys(list[0]);
    await query(insertSql(c.table, childCols, columns, ''), [bankId, JSON.stringify(list)]);
  }
}

async function writeChanges(query: Query, bankId: string, changes: Changes, columns: Columns): Promise<void> {
  // Links are checked when the transaction commits, so records can be written in any order.
  await query('SET CONSTRAINTS ALL DEFERRED');
  for (const map of TABLE_MAPS) {
    const removed = changes.deletes.get(map.collection);
    if (!removed) continue;
    // Child tables follow by ON DELETE CASCADE; record_files has no link, so it goes by hand.
    for (const c of map.children) {
      if (!c.fixed) continue;
      const fixed = Object.entries(c.fixed);
      await query(
        `DELETE FROM ${c.table} WHERE bank_id = $1 AND ${c.parent} = ANY($2::text[])${fixed.map(([col], i) => ` AND ${col} = $${i + 3}`).join('')}`,
        [bankId, removed, ...fixed.map(([, v]) => v)],
      );
    }
    await query(`DELETE FROM ${map.table} WHERE bank_id = $1 AND id = ANY($2::text[])`, [bankId, removed]);
  }
  const settingDeletes = SETTINGS_COLLECTIONS.flatMap((kind) => (changes.deletes.get(kind) ?? []).map((id) => ({ kind, id })));
  if (settingDeletes.length) {
    await query(
      `DELETE FROM bank_settings s USING jsonb_to_recordset($2::jsonb) AS x(kind text, id text)
        WHERE s.bank_id = $1 AND s.kind = x.kind AND s.id = x.id`,
      [bankId, JSON.stringify(settingDeletes)],
    );
  }
  for (const map of TABLE_MAPS) {
    const changed = changes.upserts.get(map.collection);
    if (changed) await writeTable(query, bankId, map, changed, columns);
  }
  const settingRows = SETTINGS_COLLECTIONS.flatMap((kind) =>
    (changes.upserts.get(kind) ?? []).map(({ item, seq }) => ({ kind, id: item.id, data: item, seq })),
  );
  if (settingRows.length) {
    await query(
      `INSERT INTO bank_settings (bank_id, kind, id, data, seq)
       SELECT $1, x.kind, x.id, x.data, COALESCE(x.seq, 0) FROM jsonb_to_recordset($2::jsonb) AS x(kind text, id text, data jsonb, seq bigint)
       ON CONFLICT (bank_id, kind, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [bankId, JSON.stringify(settingRows)],
    );
  }
}

// ---------- moving a bank out of the records table ----------

/**
 * Copies one bank's rows from the old records table into the tables, in one transaction:
 * reads them back, and commits only if every record came back with the same data.
 * Otherwise nothing changes and the error names the first record that differs.
 */
export async function moveBank(bankId: string, columns?: Columns, options: { dryRun?: boolean } = {}): Promise<{ records: number }> {
  const db = await getDb();
  const cols = columns ?? (await columnsOf());
  let result = { records: 0 };
  const run = db.tx(async (query) => {
    const lock = await query<{ data_in_tables: boolean }>('SELECT data_in_tables FROM banks WHERE id = $1 FOR UPDATE', [bankId]);
    if (!lock.rows[0] || lock.rows[0].data_in_tables) return { records: 0 };
    const { rows } = await query<{ collection: string; data: unknown }>(
      'SELECT collection, data FROM records WHERE bank_id = $1 ORDER BY seq DESC',
      [bankId],
    );
    const store = new Store();
    const byCollection = new Map<string, any[]>();
    for (const row of rows) {
      if (!(COLLECTION_NAMES as readonly string[]).includes(row.collection)) continue;
      const item = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
      if (!byCollection.has(row.collection)) byCollection.set(row.collection, []);
      byCollection.get(row.collection)!.push(item);
    }
    for (const name of COLLECTION_NAMES) (store[name] as any).seed(byCollection.get(name) ?? []);
    const changes = diff(store, new Map(), 0);
    if (!changes.empty) await writeChanges(query, bankId, changes, cols);

    const back = await readBank(query, bankId, cols);
    let moved = 0;
    for (const name of COLLECTION_NAMES) {
      const before = byCollection.get(name) ?? [];
      const after = new Map((back.items.get(name) ?? []).map((item) => [item.id, item]));
      if (after.size !== before.length) throw new Error(`Moving ${bankId}: ${name} has ${before.length} records but ${after.size} came back.`);
      for (const item of before) {
        const copy = after.get(item.id);
        if (!sameRecord(item, copy)) throw new Error(`Moving ${bankId}: ${name} ${item.id} changed (${firstDifference(item, copy)}).`);
      }
      moved += before.length;
    }
    result = { records: moved };
    // A dry run checks everything and then rolls the transaction back.
    if (options.dryRun) throw DRY_RUN;
    await query('UPDATE banks SET data_in_tables = true WHERE id = $1', [bankId]);
    if (moved > 0) console.log(`Moved ${moved} records of ${bankId} into the tables.`);
    return result;
  });
  return run.catch((error) => {
    if (error === DRY_RUN) return result;
    throw error;
  });
}

const DRY_RUN = new Error('dry run');

const loaded = new Map<string, Promise<BankStore>>();

export function getBankStore(bankId: string): Promise<BankStore> {
  let pending = loaded.get(bankId);
  if (!pending) {
    pending = (async () => {
      const bankStore = new BankStore(bankId);
      await bankStore.load();
      return bankStore;
    })();
    loaded.set(bankId, pending);
    pending.catch(() => loaded.delete(bankId));
  }
  return pending;
}

/** Drops a bank's in-memory copy (bank deleted, or tests proving data survives a restart). */
export function forgetBankStore(bankId?: string): void {
  if (bankId) loaded.delete(bankId);
  else loaded.clear();
}

const PATCHED = Symbol('saveBeforeResponse');

/**
 * Holds the response back until this bank's changes are saved. If saving fails the
 * client gets a 500 instead of a success it cannot rely on.
 */
export function saveBeforeResponse(res: Response, bankStore: BankStore): void {
  const marked = res as any;
  if (marked[PATCHED]) return;
  marked[PATCHED] = true;
  const end = res.end.bind(res) as (...args: any[]) => Response;
  (res as any).end = (...args: any[]) => {
    bankStore.flush().then(
      () => end(...args),
      (error) => {
        console.error('Saving changes failed', error);
        if (res.headersSent) return end();
        res.statusCode = 500;
        res.removeHeader('Content-Length');
        res.removeHeader('ETag');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        end(JSON.stringify({ error: { code: 'save_failed', message: 'Your change could not be saved. Try again.' } }));
      }
    );
    return res;
  };
}
