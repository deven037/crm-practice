import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { store, type CollectionName, type ListQuery, type ListResult } from './db.js';
import { currentBankId } from './context.js';
import { getDb } from './pg.js';
import { TABLE_MAPS, type Columns, type Field, type TableMap } from './tables.js';
import { columnsOf, getBankStore, toItems } from './tenancy.js';
import { activityVisible, inScope, levelOf, type Viewer } from './access.js';
import type { ScopeLevel } from './types.js';

/**
 * Lists filtered, sorted and paged by PostgreSQL (Phase 3c step 3b).
 *
 * The answer is the same as Collection.list() in db.ts gives from memory:
 *  - ?q= looks for the text, case ignored, in the collection's search fields;
 *  - any other key that is a field is an exact match (?status=New&ownerId=user-2);
 *  - ?sort=field or ?sort=-field; equal values keep list order (newest first);
 *  - ?page= and ?pageSize= (25 by default, at most 100), with total and totalPages.
 * Who may see what (Own / Branch roles, activity about hidden records) is part of the WHERE.
 *
 * Collections stored whole in bank_settings, and the rare query SQL cannot match exactly
 * (a filter or sort on a JSON field), are answered from memory as before.
 */

/** Which records the person may see: a guarded module's view level, or activity about visible records. */
export type ListAccess =
  | { kind: 'module'; viewer: Viewer; module: string; level: ScopeLevel }
  | { kind: 'activities'; viewer: Viewer };

const RESERVED = new Set(['page', 'pageSize', 'sort', 'q']);
const NUMBER_TYPES = new Set(['int2', 'int4', 'int8', 'numeric', 'float4', 'float8']);
const mapOf = (name: string) => TABLE_MAPS.find((m) => m.collection === name);

/** Express 4 does not catch a rejected promise: pass it to the error handler. */
export const asyncRoute =
  (handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };

class Params {
  readonly values: unknown[] = [];
  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

const q = (name: string) => `"${name}"`;

/** field -> column, for the fields that have one (id included). */
function columnOf(map: TableMap, field: string): string | undefined {
  if (field === 'id') return 'id';
  return map.fields.find((f) => f.field === field)?.col;
}

/** SQL that is true when the column equals the value as String(value) would in memory; null = cannot say in SQL. */
function equals(col: string, udt: string, value: string, p: Params): string | null {
  const c = `t.${q(col)}`;
  if (value === 'null') return `${c} IS NULL`;
  if (udt === 'json' || udt === 'jsonb') return null;
  if (udt.startsWith('_')) return `array_to_string(${c}, ',') = ${p.add(value)}`;
  if (udt === 'bool') return value === 'true' ? `${c} IS TRUE` : value === 'false' ? `${c} IS FALSE` : 'FALSE';
  if (NUMBER_TYPES.has(udt)) {
    const n = Number(value);
    return Number.isFinite(n) && String(n) === value ? `${c} = ${p.add(value)}::numeric` : 'FALSE';
  }
  if (udt === 'timestamptz') {
    const time = Date.parse(value);
    return !Number.isNaN(time) && new Date(time).toISOString() === value ? `${c} = ${p.add(value)}::timestamptz` : 'FALSE';
  }
  if (udt === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${c} = ${p.add(value)}::date` : 'FALSE';
  return `${c}::text = ${p.add(value)}`;
}

/**
 * ORDER BY expression for a field's column; null = cannot sort it like memory does.
 * Memory compares a missing value as text: null as 'null', a field read back as '' as ''.
 */
function sortKey(field: Field, udt: string, icu: boolean): string | null {
  const c = `t.${q(field.col)}`;
  const missing = field.empty === '' ? "''" : field.nullable ? "'null'" : "'undefined'";
  // Text sorts like JavaScript's localeCompare: ICU's root order, lower case before upper.
  // An engine without ICU gets the nearest thing: its own order, case ignored.
  const text = (expr: string) => (icu ? `${expr} COLLATE "und-x-icu"` : `lower(${expr})`);
  if (udt === 'json' || udt === 'jsonb') return null;
  if (udt.startsWith('_')) return text(`array_to_string(${c}, ',')`);
  if (udt === 'text' || udt === 'varchar') return text(`COALESCE(${c}, ${missing})`);
  return c;
}

let icuPromise: Promise<boolean> | undefined;
/** Whether the database has ICU's root collation (Neon, PostgreSQL 19 and PGlite do). */
function hasIcu(): Promise<boolean> {
  icuPromise ??= getDb()
    .then((db) => db.query(`SELECT 1 FROM pg_collation WHERE collname = 'und-x-icu'`))
    .then(({ rows }) => rows.length > 0);
  icuPromise.catch(() => (icuPromise = undefined));
  return icuPromise;
}

/** SQL owner of a record of `module` in alias `a`; undefined = nobody's (everyone may see it). */
function ownerSql(module: string, a: string): string | undefined {
  if (module === 'products') return undefined;
  if (module === 'contacts') return `(SELECT acc.owner_id FROM accounts acc WHERE acc.bank_id = ${a}.bank_id AND acc.id = ${a}.account_id)`;
  return `${a}.owner_id`;
}

/** The SQL form of access.ts inScope(): may this person see the record in alias `a`? */
export function scopeSql(v: Viewer, module: string, level: ScopeLevel, a: string, p: Params): string {
  if (level === 'all') return 'TRUE';
  if (level === 'none') return 'FALSE';
  const owner = ownerSql(module, a);
  if (owner === undefined) return 'TRUE';
  const mine = `${owner} = ${p.add(v.id)}`;
  if (level === 'own' || !v.branchId) return `COALESCE(${mine}, FALSE)`;
  const branch = `EXISTS (SELECT 1 FROM users u WHERE u.bank_id = ${a}.bank_id AND u.id = ${owner} AND u.branch_id = ${p.add(v.branchId)})`;
  return `COALESCE(${mine} OR ${branch}, FALSE)`;
}

/** Activity about no record, a removed record, or a record the person may see (access.ts activityVisible). */
async function activitiesSql(v: Viewer, bankId: string, p: Params): Promise<string | null> {
  const db = await getDb();
  const { rows } = await db.query<{ m: string }>(
    'SELECT DISTINCT record_module AS m FROM activities WHERE bank_id = $1 AND record_module IS NOT NULL AND record_id IS NOT NULL',
    [bankId],
  );
  const parts = ['t.record_module IS NULL', 't.record_id IS NULL'];
  for (const { m } of rows) {
    const map = mapOf(m);
    // A module kept in bank_settings: memory decides.
    if (!map) return null;
    const level = levelOf(v, m, 'view');
    const exists = `EXISTS (SELECT 1 FROM ${map.table} r WHERE r.bank_id = t.bank_id AND r.id = t.record_id)`;
    const seen = `EXISTS (SELECT 1 FROM ${map.table} r WHERE r.bank_id = t.bank_id AND r.id = t.record_id AND ${scopeSql(v, m, level, 'r', p)})`;
    parts.push(`(t.record_module = ${p.add(m)} AND (NOT ${exists} OR ${seen}))`);
  }
  // Modules no activity points at yet are not listed above, so nothing else is visible.
  return `(${parts.join(' OR ')})`;
}

function keepOf(access: ListAccess | undefined): ((item: any) => boolean) | undefined {
  if (!access) return undefined;
  if (access.kind === 'activities') return (a) => activityVisible(access.viewer, a);
  if (access.level === 'all') return undefined;
  return (r) => inScope(access.viewer, access.module, access.level, r);
}

function fromMemory<T>(name: CollectionName, query: ListQuery, access?: ListAccess): ListResult<T> {
  return (store[name] as any).list(query, keepOf(access)) as ListResult<T>;
}

/** One page of a collection, as Collection.list() gives it, worked out in the database. */
export async function listRecords<T>(name: CollectionName, query: ListQuery = {}, access?: ListAccess): Promise<ListResult<T>> {
  const map = mapOf(name);
  if (!map) return fromMemory<T>(name, query, access);

  const bankId = currentBankId();
  // Save first whatever is in memory and not yet in the tables (a read that changed something).
  await (await getBankStore(bankId)).flush();
  const columns: Columns = await columnsOf();
  const info = columns.get(map.table)!;
  const udtOf = (col: string) => info.get(col)?.udt ?? 'text';

  const p = new Params();
  const where = [`t.bank_id = ${p.add(bankId)}`];

  if (access?.kind === 'module') where.push(scopeSql(access.viewer, access.module, access.level, 't', p));
  if (access?.kind === 'activities') {
    const visible = await activitiesSql(access.viewer, bankId, p);
    if (visible === null) return fromMemory<T>(name, query, access);
    where.push(visible);
  }

  const text = query.q === undefined ? '' : String(query.q).trim().toLowerCase();
  if (text) {
    const cols = (store[name] as any).searchFields.map((f: string) => columnOf(map, f)).filter(Boolean) as string[];
    if (cols.length) {
      const needle = p.add(text);
      where.push(`(${cols.map((c) => `strpos(lower(COALESCE(t.${q(c)}::text, '')), ${needle}) > 0`).join(' OR ')})`);
    } else where.push('FALSE');
  }

  for (const [key, raw] of Object.entries(query)) {
    if (RESERVED.has(key) || raw === undefined || raw === '') continue;
    const col = columnOf(map, key);
    // Memory ignores a key that is not a field of the records.
    if (!col) continue;
    const sql = equals(col, udtOf(col), String(raw), p);
    if (sql === null) return fromMemory<T>(name, query, access);
    where.push(sql);
  }

  const order: string[] = [];
  if (query.sort) {
    const desc = query.sort.startsWith('-');
    const sortField = desc ? query.sort.slice(1) : query.sort;
    const field = sortField === 'id' ? { field: 'id', col: 'id' } : map.fields.find((f) => f.field === sortField);
    if (field) {
      const key = sortKey(field, udtOf(field.col), await hasIcu());
      if (key === null) return fromMemory<T>(name, query, access);
      order.push(`${key} ${desc ? 'DESC' : 'ASC'}`);
    }
  }
  // List order: the newest first, as in memory.
  order.push('t.seq DESC', 't.id');

  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
  const db = await getDb();
  const filter = where.join(' AND ');
  const counted = await db.query<{ n: string }>(`SELECT count(*) AS n FROM ${map.table} t WHERE ${filter}`, p.values);
  const total = Number(counted.rows[0]?.n ?? 0);
  const rows = await db.query(
    `SELECT t.* FROM ${map.table} t WHERE ${filter} ORDER BY ${order.join(', ')} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    p.values,
  );
  const data = (await toItems(db.query, bankId, map, rows.rows, columns, true)) as T[];
  return { data, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}
