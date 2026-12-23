import type { Query } from './pg.js';
import { COLLECTION_NAMES, type CollectionName } from './db.js';

/**
 * How each collection's records map onto the PostgreSQL tables of migrations 001 and 002
 * (design/v3/database.html).
 *
 * A record field becomes a column (camelCase -> snake_case unless named), lists that
 * have their own table become child rows, and the 18 Setup collections are stored whole
 * as documents in bank_settings. Column types come from the database itself, so a
 * mapping that names a missing column stops the start-up instead of losing data.
 */

/** A field stored in a column. */
export interface Field {
  field: string;
  col: string;
  /** Read a NULL back as null (the type allows null). Otherwise the field is left out. */
  nullable?: boolean;
  /** Read a NULL back as this value (a required field that may be stored empty). */
  empty?: unknown;
}

/** A list inside a record that has its own table. */
interface Child {
  field: string;
  table: string;
  /** The column naming the parent record. */
  parent: string;
  /** Fixed columns all child rows share (none use this since record_files went in migration 008). */
  fixed?: Record<string, string>;
  /** A list of plain ids (meeting attendees): the value goes in this column. */
  scalar?: string;
  /** Items without an id (deal stage history): the position is the id. */
  idFromPosition?: boolean;
  fields: Field[];
}

export interface TableMap {
  collection: CollectionName;
  table: string;
  fields: Field[];
  children: Child[];
  /** customFields lives in the custom column. */
  custom: boolean;
  /** Fields that need more than one column. */
  pack?: (item: any, row: Record<string, unknown>) => void;
  unpack?: (row: Record<string, unknown>, item: any) => void;
}

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

/** 'name', 'ownerId?' (nullable), 'order:sort_order', 'closeDate=' (empty string when NULL). */
function fields(...specs: string[]): Field[] {
  return specs.map((spec) => {
    const [left, col] = spec.split(':');
    const nullable = left.endsWith('?');
    const emptyText = left.endsWith('=');
    const field = left.replace(/[?=]$/, '');
    return { field, col: col ?? snake(field), nullable, ...(emptyText ? { empty: '' } : {}) };
  });
}

const STAMP = 'createdAt';

export const TABLE_MAPS: TableMap[] = [
  {
    collection: 'users', table: 'users', custom: false, children: [],
    fields: fields('name', 'email', 'phone', 'password:password_hash', 'role', 'roleId', 'branchId?', 'teamId?', 'active', 'mustChangePassword', 'tokenVersion'),
    pack: (item, row) => {
      row.invite_token_hash = item.invite?.tokenHash ?? null;
      row.invite_expires_at = item.invite?.expiresAt ?? null;
    },
    unpack: (row, item) => {
      if (row.invite_token_hash) item.invite = { tokenHash: row.invite_token_hash, expiresAt: row.invite_expires_at };
    },
  },
  { collection: 'roleDefs', table: 'role_defs', custom: false, children: [], fields: fields('name', 'description', 'isSystem', 'baseRole', 'permissions', 'scopes') },
  { collection: 'orgUnits', table: 'org_units', custom: false, children: [], fields: fields('kind', 'name', 'parentId?', 'code', 'city', 'managerId?') },
  {
    collection: 'accounts', table: 'accounts', custom: true, children: [],
    fields: fields('name', 'industry', 'employees', 'revenue', 'website', 'phone', 'ownerId', 'layoutName?', 'recordTypeId?', 'branchId?', STAMP),
  },
  {
    collection: 'contacts', table: 'contacts', custom: true,
    fields: fields('name', 'email', 'phone', 'accountId?', 'title', 'tags', 'avatar?', 'layoutName?', 'recordTypeId?', STAMP),
    children: [],
  },
  {
    collection: 'leads', table: 'leads', custom: true, children: [],
    fields: fields('name', 'company', 'email', 'phone', 'status', 'source', 'ownerId', 'value', 'productId?', 'campaignId?', 'layoutName?', 'recordTypeId?', 'branchId?', 'autoFlowId?',
      'convertedContactId?', 'convertedAccountId?', 'convertedDealId?', 'convertedAt?', STAMP),
  },
  {
    collection: 'deals', table: 'deals', custom: true,
    fields: fields('name', 'accountId?', 'amount', 'stage', 'closeDate=', 'probability', 'ownerId', 'campaignId?', 'productId?', 'nextStep', 'lostReason', 'layoutName?', 'recordTypeId?', 'branchId?', STAMP),
    children: [
      { field: 'stageHistory', table: 'deal_stage_history', parent: 'deal_id', idFromPosition: true, fields: fields('stage', 'at', 'by:by_name', 'note') },
    ],
  },
  {
    collection: 'products', table: 'products', custom: true, children: [],
    fields: fields('name', 'sku', 'category', 'price', 'description', 'active', 'unit', 'priceHistory', 'layoutName?', 'recordTypeId?', STAMP),
  },
  {
    collection: 'quotes', table: 'quotes', custom: true,
    fields: fields('quoteNumber', 'accountId=', 'dealId?', 'status', 'validUntil=', 'ownerId?', 'approval?', 'approvedBy?', 'sentAt?', 'decidedAt?', 'rejectReason?', 'history', 'layoutName?', 'recordTypeId?', 'branchId?', STAMP),
    children: [
      {
        field: 'lineItems', table: 'quote_line_items', parent: 'quote_id',
        fields: fields('id', 'productId=', 'productName', 'sku', 'unit', 'quantity', 'unitPrice', 'discountPct'),
      },
    ],
  },
  {
    collection: 'campaigns', table: 'campaigns', custom: true, children: [],
    fields: fields('name', 'channel', 'budget', 'startDate=', 'endDate=', 'status', 'ownerId?', 'audience', 'targetLeads?', 'spent', 'cancelReason?', 'spendLog', 'history', 'layoutName?', 'recordTypeId?', 'branchId?', STAMP),
  },
  {
    collection: 'tickets', table: 'tickets', custom: true,
    fields: fields(
      'subject', 'description', 'requester', 'priority', 'status', 'channel', 'category', 'contactId?', 'accountId?', 'ownerId?',
      'slaDue=', 'firstReplyDue?', 'firstReplyAt?', 'pausedAt?', 'pausedMinutes', 'resolvedAt?', 'escalation', 'warnedAt?', 'layoutName?', 'recordTypeId?', 'branchId?', 'ticketNo?', STAMP,
    ),
    children: [
      { field: 'comments', table: 'ticket_comments', parent: 'ticket_id', fields: fields('id', 'author', 'authorId?', 'kind', 'text', 'mentions', STAMP) },
    ],
  },
  {
    collection: 'tasks', table: 'tasks', custom: false, children: [],
    fields: fields('title', 'dueDate=', 'dueTime?', 'priority', 'completed', 'order:sort_order', 'ownerId?', 'recordModule?', 'recordId?'),
  },
  {
    collection: 'meetings', table: 'meetings', custom: false,
    fields: fields('title', 'type', 'start:start_at', 'durationMin', 'ownerId', 'location', 'reminder', 'notes', 'recordModule?', 'recordId?', STAMP),
    children: [
      { field: 'attendeeIds', table: 'meeting_attendees', parent: 'meeting_id', scalar: 'user_id', fields: [] },
      { field: 'contactIds', table: 'meeting_contacts', parent: 'meeting_id', scalar: 'contact_id', fields: [] },
    ],
  },
  {
    collection: 'activities', table: 'activities', custom: false, children: [],
    fields: fields('text', 'icon', 'when:at', 'type', 'userId', 'userName', 'recordModule?', 'recordId?', 'recordName', 'outcome', 'durationMin?', 'notes', 'system'),
  },
  { collection: 'notifications', table: 'notifications', custom: false, children: [], fields: fields('text', 'read', 'when:at', 'userId?', 'link?', 'kind', 'actorId?', 'actorName?', 'recordModule?', 'recordId?', 'noteId?') },
  {
    collection: 'fieldHistory', table: 'field_history', custom: false, children: [],
    fields: fields('module', 'recordId', 'changes', 'byId?', 'byName', 'at'),
  },
  { collection: 'audit', table: 'audit_log', custom: false, children: [], fields: fields('user:user_name', 'action', 'detail', 'when:at') },
  {
    collection: 'approvals', table: 'approvals', custom: false, children: [],
    fields: fields(
      'ruleId', 'ruleName', 'module', 'recordId', 'label', 'action', 'field', 'from:from_value', 'to:to_value', 'requestedBy', 'requestedById',
      'requestedAt', 'approverRoleIds', 'escalateRoleId?', 'escalateAfterHours', 'status', 'decidedBy', 'decidedAt', 'note', 'usedAt',
    ),
  },
  { collection: 'recycleBin', table: 'recycle_bin', custom: false, children: [], fields: fields('module', 'label', 'record', 'related', 'relink', 'deletedBy', 'deletedAt') },
  { collection: 'searchHistory', table: 'search_history', custom: false, children: [], fields: fields('userId', 'terms', 'updatedAt') },
  {
    collection: 'dsDatasets', table: 'ds_datasets', custom: false, children: [],
    fields: fields('name', 'module', 'fields', 'filters', 'ownerId', 'ownerName', STAMP, 'updatedAt'),
  },
  {
    collection: 'dsRuns', table: 'ds_runs', custom: false, children: [],
    fields: fields(
      'name', 'module', 'datasetId?', 'startedById', 'startedBy', 'again', 'keep', 'rows:row_count', 'cols:col_count', 'moneyColumns',
      'sourceArtifactId', 'sourceRunId', 'status', 'error', 'failedAt', 'report', 'artifactId', STAMP, 'dispatchedAt', 'fetchedAt', 'completedAt',
    ),
  },
  { collection: 'dsPins', table: 'ds_pins', custom: false, children: [], fields: fields('userId', 'runId', 'datasetName', 'chart', 'pinnedAt') },
  {
    // What each file is; its bytes are in document_contents, read only when it is opened (documents.ts).
    collection: 'documents', table: 'documents', custom: false, children: [],
    fields: fields('recordModule', 'recordId', 'name', 'size', 'mime', 'categoryId', 'addedById?', 'addedByName', 'nameOnly', 'deletedAt?', 'deletedByName?', 'history', STAMP, 'updatedAt'),
  },
  {
    // Notes on records with their @mentions (design/v3/mentions.html, notes.ts).
    collection: 'notes', table: 'notes', custom: false, children: [],
    fields: fields('recordModule', 'recordId', 'text', 'authorId?', 'authorName', 'mentions', 'editedAt?', STAMP, 'updatedAt'),
  },
  {
    // Records of the modules a bank made itself (design/v3/modules.html, ownModule.ts).
    collection: 'ownRecords', table: 'own_records', custom: true, children: [],
    fields: fields('module', 'name', 'stage?', 'stageAt?', 'ownerId?', 'branchId?', 'layoutName?', 'recordTypeId', 'nextStep=', 'stageHistory', 'createdById?', STAMP, 'updatedAt'),
  },
];

/** Setup collections: whole documents in bank_settings, one row each (kind = collection). */
export const SETTINGS_COLLECTIONS: CollectionName[] = COLLECTION_NAMES.filter((name) => !TABLE_MAPS.some((m) => m.collection === name));

// ---------- column types, read from the database ----------

interface ColumnInfo {
  /** For jsonb_to_recordset: numeric(14,2), text[], timestamp with time zone ... */
  sqlType: string;
  /** int2/int4/int8/numeric/timestamptz/... */
  udt: string;
  notNull: boolean;
  default: string | null;
}
export type Columns = Map<string, Map<string, ColumnInfo>>;

export async function readColumns(query: Query): Promise<Columns> {
  const tables = [...new Set([...TABLE_MAPS.flatMap((m) => [m.table, ...m.children.map((c) => c.table)]), 'bank_settings'])];
  const { rows } = await query<{ table: string; col: string; sql_type: string; udt: string; not_null: boolean; def: string | null }>(
    `SELECT c.relname AS table, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS sql_type, t.typname AS udt,
            a.attnotnull AS not_null, pg_get_expr(d.adbin, d.adrelid) AS def
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = current_schema()
       JOIN pg_type t ON t.oid = a.atttypid
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE c.relname = ANY($1) AND a.attnum > 0 AND NOT a.attisdropped`,
    [tables],
  );
  const columns: Columns = new Map();
  for (const r of rows) {
    if (!columns.has(r.table)) columns.set(r.table, new Map());
    columns.get(r.table)!.set(r.col, { sqlType: r.sql_type, udt: r.udt, notNull: r.not_null, default: r.def });
  }
  // Every mapped column must exist: a typo would otherwise drop a field on every save.
  for (const m of TABLE_MAPS) {
    const have = columns.get(m.table);
    if (!have) throw new Error(`Table ${m.table} is missing. Run the migrations.`);
    for (const f of m.fields) if (!have.has(f.col)) throw new Error(`Column ${m.table}.${f.col} (field ${f.field}) is missing.`);
    for (const c of m.children) {
      const childCols = columns.get(c.table);
      if (!childCols) throw new Error(`Table ${c.table} is missing.`);
      for (const f of c.fields) if (!childCols.has(f.col)) throw new Error(`Column ${c.table}.${f.col} is missing.`);
    }
  }
  return columns;
}

// ---------- values ----------

const NUMBER_TYPES = new Set(['int2', 'int4', 'int8', 'numeric', 'float4', 'float8']);

function toColumn(value: unknown, info: ColumnInfo | undefined, where: string): unknown {
  if (value === undefined || value === null) return null;
  if (info?.udt === 'timestamptz' || info?.udt === 'date') {
    if (value === '') return null;
    const time = Date.parse(String(value));
    if (Number.isNaN(time)) throw new Error(`${where}: "${String(value)}" is not a date and time.`);
    return value;
  }
  return value;
}

function fromColumn(value: unknown, info: ColumnInfo | undefined): unknown {
  if (value === null || value === undefined) return null;
  if (!info) return value;
  if (NUMBER_TYPES.has(info.udt)) return Number(value);
  if (info.udt === 'timestamptz') return new Date(value as string | Date).toISOString();
  if (info.udt === 'date') return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  if ((info.udt === 'jsonb' || info.udt === 'json') && typeof value === 'string') return JSON.parse(value);
  return value;
}

function setField(item: any, f: Field, value: unknown) {
  if (value !== null) item[f.field] = value;
  else if ('empty' in f) item[f.field] = f.empty;
  else if (f.nullable) item[f.field] = null;
}

/** One record -> its row and its child rows. */
export function toRows(map: TableMap, item: any, columns: Columns): { row: Record<string, unknown>; children: Map<string, Record<string, unknown>[]> } {
  const cols = columns.get(map.table)!;
  const row: Record<string, unknown> = { id: item.id };
  for (const f of map.fields) row[f.col] = toColumn(item[f.field], cols.get(f.col), `${map.collection} ${item.id} ${f.field}`);
  if (map.custom) row.custom = item.customFields ?? {};
  map.pack?.(item, row);
  const children = new Map<string, Record<string, unknown>[]>();
  for (const c of map.children) {
    const childCols = columns.get(c.table)!;
    const list: unknown[] = Array.isArray(item[c.field]) ? item[c.field] : [];
    const rows = list.map((entry: any, position) => {
      const child: Record<string, unknown> = { [c.parent]: item.id, position, ...c.fixed };
      if (c.scalar) child[c.scalar] = entry;
      else {
        if (c.idFromPosition) child.id = String(position);
        for (const f of c.fields) child[f.col] = toColumn(entry?.[f.field], childCols.get(f.col), `${map.collection} ${item.id} ${c.field}`);
      }
      return child;
    });
    children.set(c.field, rows);
  }
  return { row, children };
}

/** A row and its child rows -> the record. */
export function fromRows(map: TableMap, row: Record<string, unknown>, children: Map<string, Record<string, unknown>[]>, columns: Columns): any {
  const cols = columns.get(map.table)!;
  const item: any = { id: row.id };
  for (const f of map.fields) setField(item, f, fromColumn(row[f.col], cols.get(f.col)));
  if (map.custom) {
    const custom = fromColumn(row.custom, cols.get('custom')) as Record<string, unknown> | null;
    if (custom && Object.keys(custom).length > 0) item.customFields = custom;
  }
  map.unpack?.(row, item);
  for (const c of map.children) {
    const childCols = columns.get(c.table)!;
    const rows = children.get(c.field) ?? [];
    item[c.field] = rows.map((child) => {
      if (c.scalar) return child[c.scalar];
      const entry: any = c.idFromPosition ? {} : {};
      for (const f of c.fields) setField(entry, f, fromColumn(child[f.col], childCols.get(f.col)));
      return entry;
    });
  }
  return item;
}

// ---------- comparing a record with what came back ----------

/**
 * Whether two versions of a record hold the same data. A missing field, null, an empty
 * string, false, 0, {} and [] all mean "nothing here" (a column always has a value or
 * NULL), and two times are the same when they are the same moment.
 */
export function sameRecord(a: unknown, b: unknown): boolean {
  const empty = (v: unknown) =>
    v === undefined || v === null || v === '' || v === false || v === 0 ||
    (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0);
  if (empty(a) && empty(b)) return true;
  if (typeof a === 'string' && typeof b === 'string') {
    if (a === b) return true;
    const iso = /^\d{4}-\d{2}-\d{2}/;
    return iso.test(a) && iso.test(b) && Date.parse(a) === Date.parse(b);
  }
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameRecord(v, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) if (!sameRecord((a as any)[k], (b as any)[k])) return false;
    return true;
  }
  return a === b;
}

/** The first field where two versions differ, for error messages. */
export function firstDifference(a: any, b: any, path = ''): string {
  if (sameRecord(a, b)) return '';
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDifference(a[k], b[k], path ? `${path}.${k}` : k);
      if (d) return d;
    }
  }
  return `${path || '(record)'}: ${JSON.stringify(a)?.slice(0, 80)} became ${JSON.stringify(b)?.slice(0, 80)}`;
}
