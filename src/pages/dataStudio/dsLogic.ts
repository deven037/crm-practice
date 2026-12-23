/**
 * Data Studio (module 13), the parts with no screen: which fields each module offers (its own,
 * from related records, and the bank's custom fields), filters, the "Before you send" checks and
 * the rows that go to the pipeline. The pipeline itself is the bank's repository on GitHub
 * Actions (server/src/routes/analysis.ts); nothing here runs Python.
 */
import { isIn, type ModuleIn, moduleOf, modulesNow } from '../../modules';
import { ownCoreFields, ownModule } from '../../ownModule';
import { getAllSync } from '../../data/store';
import type { Account, Campaign, CustomFieldDef, Deal, OrgUnit, Quote, User } from '../../types';
import { lineAmount } from '../quotes/quoteMath';
import { bankLocale, bankTimeZone } from '../../bankFormat';

export const dsModules = (): DsModule[] => modulesNow('studio') as DsModule[];
export type DsModule = ModuleIn<'studio'>;

/** t text, p picklist, m money, n number, d date. */
export type DsKind = 't' | 'p' | 'm' | 'n' | 'd';
export const KIND_TAG: Record<DsKind, string> = { t: 'text', p: 'pick', m: 'money', n: '123', d: 'date' };

export interface DsModuleMeta { name: string; color: string; icon: string; category: string }
const meta = (_key: DsModule, icon: string, category: string) => ({ icon, category });
const LOOKS: Record<DsModule, { icon: string; category: string }> = {
  leads: meta('leads', 'target', 'Status'),
  contacts: meta('contacts', 'user', 'Account industry'),
  accounts: meta('accounts', 'building', 'Industry'),
  deals: meta('deals', 'deal', 'Stage'),
  tickets: meta('tickets', 'ticket', 'Status'),
  campaigns: meta('campaigns', 'mega', 'Status'),
  products: meta('products', 'box', 'Family'),
  quotes: meta('quotes', 'file', 'Status'),
};
export const isDsModule = (m: string): m is DsModule => isIn('studio', m);
export function moduleMeta(m: string): DsModuleMeta {
  const e = moduleOf(m), own = ownModule(m);
  if (!e || !(own || LOOKS[m as DsModule])) return { name: e?.name ?? m, color: '#8a93a6', icon: 'box', category: '' };
  return { name: e.name, color: e.color, ...(own ? { icon: own.icon, category: 'Stage' } : LOOKS[m as DsModule]) };
}

type Row = Record<string, any>;

/** Records the fields read through: owner, account, deal, campaign, branch. */
export interface DsLookups {
  users: Map<string, User>;
  accounts: Map<string, Account>;
  deals: Map<string, Deal>;
  campaigns: Map<string, Campaign>;
  units: Map<string, OrgUnit>;
}
export const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
export const emptyLookups = (): DsLookups => ({ users: new Map(), accounts: new Map(), deals: new Map(), campaigns: new Map(), units: new Map() });

export interface DsField {
  /** Stored in a saved dataset: own field key, "owner.name" for related, "cf.<key>" for custom. */
  key: string;
  label: string;
  kind: DsKind;
  /** Where a related field comes from ("Owner", "Account"); empty for the module's own. */
  via: string;
  get: (row: Row, l: DsLookups) => unknown;
}

const own = (key: string, label: string, kind: DsKind, get?: DsField['get']): DsField =>
  ({ key, label, kind, via: '', get: get ?? ((r) => r[key]) });
const rel = (key: string, label: string, kind: DsKind, via: string, get: DsField['get']): DsField => ({ key, label, kind, via, get });

const OWNER: DsField[] = [
  rel('owner.name', 'Owner name', 'p', 'Owner', (r, l) => l.users.get(r.ownerId)?.name),
  rel('owner.branch', 'Owner branch', 'p', 'Owner', (r, l) => { const b = l.users.get(r.ownerId)?.branchId; return b ? l.units.get(b)?.name : undefined; }),
];
const ACCOUNT: DsField[] = [
  rel('account.name', 'Account name', 't', 'Account', (r, l) => l.accounts.get(r.accountId)?.name),
  rel('account.industry', 'Account industry', 'p', 'Account', (r, l) => l.accounts.get(r.accountId)?.industry),
];
const yesNo = (v: unknown) => (v === true ? 'Yes' : v === false ? 'No' : undefined);
const quoteTotal = (q: Quote) => (q.lineItems ?? []).reduce((t, line) => t + lineAmount(line), 0);

const OWN_FIELDS: Record<DsModule, DsField[]> = {
  leads: [own('name', 'Name', 't'), own('company', 'Company', 't'), own('email', 'Email', 't'), own('phone', 'Phone', 't'),
    own('status', 'Status', 'p'), own('source', 'Source', 'p'), own('value', 'Value', 'm'), own('layoutName', 'Layout', 'p'), own('createdAt', 'Created', 'd')],
  contacts: [own('name', 'Name', 't'), own('email', 'Email', 't'), own('phone', 'Phone', 't'), own('title', 'Job title', 't'), own('createdAt', 'Created', 'd')],
  accounts: [own('name', 'Name', 't'), own('industry', 'Industry', 'p'), own('employees', 'Employees', 'n'), own('revenue', 'Revenue', 'm'),
    own('website', 'Website', 't'), own('phone', 'Phone', 't'), own('layoutName', 'Layout', 'p'), own('createdAt', 'Created', 'd')],
  deals: [own('name', 'Deal name', 't'), own('amount', 'Amount', 'm'), own('stage', 'Stage', 'p'), own('probability', 'Probability', 'n'),
    own('closeDate', 'Close date', 'd'), own('nextStep', 'Next step', 't'), own('layoutName', 'Layout', 'p'), own('createdAt', 'Created', 'd')],
  tickets: [own('subject', 'Subject', 't'), own('requester', 'Requester', 't'), own('priority', 'Priority', 'p'), own('status', 'Status', 'p'),
    own('channel', 'Channel', 'p'), own('category', 'Category', 'p'), own('createdAt', 'Created', 'd'), own('slaDue', 'Resolve by', 'd')],
  campaigns: [own('name', 'Name', 't'), own('channel', 'Channel', 'p'), own('budget', 'Budget', 'm'), own('spent', 'Spent', 'm'),
    own('status', 'Status', 'p'), own('startDate', 'Start date', 'd'), own('endDate', 'End date', 'd'), own('targetLeads', 'Target leads', 'n')],
  products: [own('name', 'Name', 't'), own('sku', 'SKU', 't'), own('category', 'Family', 'p'), own('price', 'Price', 'm'), own('active', 'On sale', 'p', (r) => yesNo(r.active))],
  quotes: [own('quoteNumber', 'Quote number', 't'), own('status', 'Status', 'p'), own('total', 'Total', 'm', (r) => quoteTotal(r as Quote)),
    own('lines', 'Line items', 'n', (r) => (r.lineItems ?? []).length), own('validUntil', 'Valid until', 'd'), own('createdAt', 'Created', 'd')],
};

const RELATED: Record<DsModule, DsField[]> = {
  leads: OWNER,
  contacts: ACCOUNT,
  accounts: OWNER,
  deals: [...ACCOUNT, ...OWNER, rel('campaign.name', 'Campaign name', 'p', 'Campaign', (r, l) => l.campaigns.get(r.campaignId)?.name)],
  tickets: [...ACCOUNT, ...OWNER],
  campaigns: [],
  products: [],
  quotes: [...ACCOUNT, rel('deal.name', 'Deal name', 't', 'Deal', (r, l) => l.deals.get(r.dealId)?.name),
    rel('deal.stage', 'Deal stage', 'p', 'Deal', (r, l) => l.deals.get(r.dealId)?.stage), ...OWNER],
};

const CUSTOM_KIND: Record<string, DsKind> = {
  number: 'n', currency: 'm', rollup: 'n', dropdown: 'p', checkbox: 'p', date: 'd',
};

/** A module the bank made: its name, stage, next step and created date, then its owner. */
function ownFields(module: DsModule): DsField[] | undefined {
  const m = ownModule(module);
  return m && [
    ...ownCoreFields(m).filter((f) => f.key !== 'ownerId').map((f) => own(f.key, f.label, f.key === 'stage' ? 'p' : f.type === 'date' ? 'd' : 't')),
    own('layoutName', 'Layout', 'p'),
  ];
}
const baseFields = (module: DsModule): DsField[] => ownFields(module) ?? OWN_FIELDS[module];
const relatedFields = (module: DsModule): DsField[] => { const m = ownModule(module); return m ? (m.cfg.owner === 'none' ? [] : OWNER) : RELATED[module]; };

/** Every field a module offers: its own, the bank's custom fields, then those read from related records. */
export function fieldsFor(module: DsModule, customDefs: CustomFieldDef[] = []): DsField[] {
  const custom = customDefs.filter((d) => d.module === module && d.type !== 'file').map((d): DsField => {
    const kind = CUSTOM_KIND[d.type] ?? 't';
    return { key: `cf.${d.key}`, label: d.label, kind, via: '', get: (r) => {
      const v = (r.customFields ?? {})[d.key];
      if (d.type === 'lookup' && d.target && v) {
        const title = moduleOf(d.target)?.title ?? 'name';
        return (getAllSync<Row>(d.target).find((x) => x.id === v) ?? {})[title] ?? v;
      }
      return d.type === 'checkbox' ? yesNo(v) : v;
    } };
  });
  const base = baseFields(module);
  const taken = new Set(base.map((f) => f.label.toLowerCase()));
  return [...base, ...custom.filter((f) => !taken.has(f.label.toLowerCase())), ...relatedFields(module)];
}

/** The fields a new dataset starts with. */
export const defaultFields = (module: DsModule) => baseFields(module).slice(0, 5).map((f) => f.key);

/* ---------- values ---------- */

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** A value as it goes into the CSV: numbers stay numbers, dates become yyyy-mm-dd, blanks become null. */
export function cell(field: DsField, row: Row, l: DsLookups): string | number | null {
  const v = field.get(row, l);
  if (isBlank(v)) return null;
  if (field.kind === 'm' || field.kind === 'n') {
    const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  }
  if (field.kind === 'd') {
    const t = Date.parse(String(v));
    return Number.isNaN(t) ? String(v) : new Date(t).toISOString().slice(0, 10);
  }
  if (Array.isArray(v)) return v.join('; ');
  if (typeof v === 'object') return JSON.stringify(v);
  return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v).trim();
}

/** "50 lakh", "2 cr", "75k", "1,20,000" -> a number; NaN when it is not one. */
export function parseAmount(text: string): number {
  const m = /^\s*([\d,]*\.?\d+)\s*(k|thousand|l|lakh|lakhs|lac|cr|crore|crores|m|mn|million)?\s*$/i.exec(text ?? '');
  if (!m) return NaN;
  const n = Number(m[1].replace(/,/g, ''));
  const unit = (m[2] ?? '').toLowerCase();
  const times = unit.startsWith('k') || unit === 'thousand' ? 1e3 : ['l', 'lakh', 'lakhs', 'lac'].includes(unit) ? 1e5 : unit.startsWith('cr') ? 1e7 : unit.startsWith('m') ? 1e6 : 1;
  return n * times;
}

/* ---------- filters ---------- */

export type DsOp = 'is' | 'is not' | 'contains' | 'is empty' | 'is not empty' | 'over' | 'under' | 'after' | 'before';
export interface DsFilter { field: string; op: DsOp; value: string }

export function opsFor(kind: DsKind): DsOp[] {
  if (kind === 'p') return ['is', 'is not', 'is empty', 'is not empty'];
  if (kind === 'd') return ['after', 'before', 'is empty', 'is not empty'];
  if (kind === 'm' || kind === 'n') return ['over', 'under', 'is empty', 'is not empty'];
  return ['contains', 'is', 'is empty', 'is not empty'];
}
export const needsValue = (op: DsOp) => op !== 'is empty' && op !== 'is not empty';

/** Whether a filter can be applied as it stands (a half-filled one is skipped, and the screen says so). */
export function filterReady(f: DsFilter, field: DsField | undefined): boolean {
  if (!field || !opsFor(field.kind).includes(f.op)) return false;
  if (!needsValue(f.op)) return true;
  if (!f.value.trim()) return false;
  if (field.kind === 'm' || field.kind === 'n') return Number.isFinite(parseAmount(f.value));
  if (field.kind === 'd') return !Number.isNaN(Date.parse(f.value));
  return true;
}

export function matches(f: DsFilter, field: DsField, row: Row, l: DsLookups): boolean {
  const v = cell(field, row, l);
  switch (f.op) {
    case 'is empty': return v === null;
    case 'is not empty': return v !== null;
    case 'is': return v !== null && String(v).toLowerCase() === f.value.trim().toLowerCase();
    case 'is not': return v === null || String(v).toLowerCase() !== f.value.trim().toLowerCase();
    case 'contains': return v !== null && String(v).toLowerCase().includes(f.value.trim().toLowerCase());
    case 'over': return typeof v === 'number' && v > parseAmount(f.value);
    case 'under': return typeof v === 'number' && v < parseAmount(f.value);
    case 'after': return v !== null && String(v) > new Date(Date.parse(f.value)).toISOString().slice(0, 10);
    case 'before': return v !== null && String(v) < new Date(Date.parse(f.value)).toISOString().slice(0, 10);
    default: return true;
  }
}

/** A starting filter for a field: its first test, and its first choice for a picklist. */
export function newFilter(field: DsField, choices: string[]): DsFilter {
  const op = opsFor(field.kind)[0];
  return { field: field.key, op, value: field.kind === 'p' ? choices[0] ?? '' : '' };
}

/** The values a picklist field has in these records, most common first. */
export function choicesOf(field: DsField, rows: Row[], l: DsLookups): string[] {
  const count = new Map<string, number>();
  for (const r of rows) {
    const v = cell(field, r, l);
    if (v !== null) count.set(String(v), (count.get(String(v)) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v).slice(0, 80);
}

/* ---------- the dataset ---------- */

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const nameOk = (n: string) => NAME_RE.test(n);
/** A name from free text: "Home loans Q4" -> "Home-loans-Q4". */
export const toName = (text: string) => text.trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9_-]/g, '').replace(/-+/g, '-').replace(/^[-_]+/, '').slice(0, 64);

export const LIMITS = { rows: 50_000, cols: 200, bytes: 20 * 1024 * 1024 };

export interface DsCheck { level: 'ok' | 'warn' | 'info' | 'bad'; title: string; sub: string }
export interface DsProfile {
  fields: DsField[];
  rows: Row[];
  /** Records before the filters. */
  total: number;
  table: (string | number | null)[][];
  bytes: number;
  /** Share of rows filled, per chosen field (0..1). */
  filled: number[];
  duplicates: number;
  skippedFilters: number;
  checks: DsCheck[];
}

const csvBytes = (header: string[], table: (string | number | null)[][]) => {
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  let bytes = new TextEncoder().encode(header.map(q).join(',')).length;
  for (const r of table) bytes += 2 + new TextEncoder().encode(r.map(q).join(',')).length;
  return bytes;
};

/** What a dataset would send: rows after filters, the table of values, and the checks before sending. */
export function profile(module: DsModule, chosen: string[], filters: DsFilter[], records: Row[], l: DsLookups, customDefs: CustomFieldDef[] = []): DsProfile {
  const all = fieldsFor(module, customDefs);
  const byKey = new Map(all.map((f) => [f.key, f]));
  const fields = chosen.map((k) => byKey.get(k)).filter((f): f is DsField => Boolean(f));
  const ready = filters.filter((f) => filterReady(f, byKey.get(f.field)));
  const rows = records.filter((r) => ready.every((f) => matches(f, byKey.get(f.field)!, r, l)));
  const table = rows.map((r) => fields.map((f) => cell(f, r, l)));
  const filled = fields.map((_, j) => (table.length ? table.filter((r) => r[j] !== null).length / table.length : 1));
  const seen = new Set<string>();
  let duplicates = 0;
  for (const r of table) {
    const k = JSON.stringify(r);
    if (seen.has(k)) duplicates += 1; else seen.add(k);
  }
  const bytes = fields.length ? csvBytes(fields.map((f) => f.label), table) : 0;

  const checks: DsCheck[] = [];
  if (!fields.length) checks.push({ level: 'bad', title: 'No fields chosen', sub: 'Choose at least one field to send.' });
  if (fields.length && !rows.length) checks.push({ level: 'bad', title: 'No records match', sub: 'Loosen the filters: the pipeline needs at least one row.' });
  if (rows.length > LIMITS.rows) checks.push({ level: 'bad', title: `${rows.length.toLocaleString(bankLocale())} rows is over the limit`, sub: 'The pipeline takes up to 50,000 rows. Add a filter.' });
  if (bytes > LIMITS.bytes) checks.push({ level: 'bad', title: 'Over 20 MB', sub: 'Choose fewer fields or add a filter.' });
  if (fields.length > LIMITS.cols) checks.push({ level: 'bad', title: 'Over 200 fields', sub: 'Choose fewer fields.' });
  fields.forEach((f, j) => {
    const empty = 1 - filled[j];
    if (rows.length && empty > 0) checks.push({ level: 'warn', title: `${f.label} is empty in ${Math.max(1, Math.round(empty * 100))}% of rows`, sub: 'The pipeline reports it in Missing values; rows are kept.' });
  });
  if (duplicates) checks.push({ level: 'warn', title: `${duplicates.toLocaleString(bankLocale())} ${duplicates === 1 ? 'row looks' : 'rows look'} the same`, sub: 'The pipeline removes exact duplicates while cleaning.' });
  if (fields.length && !fields.some((f) => f.kind === 'm' || f.kind === 'n')) checks.push({ level: 'info', title: 'No number or amount fields', sub: 'Add one to get averages, spread and outliers in the report.' });
  if (fields.length && !fields.some((f) => f.kind === 'p')) {
    const hint = all.find((f) => f.label === moduleMeta(module).category && f.kind === 'p') ?? all.find((f) => f.kind === 'p');
    checks.push({ level: 'info', title: 'No picklist field', sub: hint ? `Add ${hint.label} to get counts by category.` : 'Add one to get counts by category.' });
  }
  const skippedFilters = filters.length - ready.length;
  if (skippedFilters) checks.push({ level: 'warn', title: `${skippedFilters === 1 ? 'A filter is' : `${skippedFilters} filters are`} not finished`, sub: 'It is left out until it has a value.' });
  return { fields, rows, total: records.length, table, bytes, filled, duplicates, skippedFilters, checks };
}

/** Whether the profile can be sent: no blocking check. */
export const canSend = (p: DsProfile) => !p.checks.some((c) => c.level === 'bad');

export const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** "2 hours ago", "yesterday", "3 days ago". */
export function ago(iso: string | undefined, now = Date.now()): string {
  if (!iso) return '';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** Seconds between two times, as "46s" or "2m 5s". */
export function took(from?: string, to?: string): string {
  if (!from || !to) return '';
  const s = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** "Today 11:42", "Yesterday 17:05", "5 Dec 10:20". */
export function whenText(iso: string | undefined, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  const time = d.toLocaleTimeString(bankLocale(), { timeZone: bankTimeZone(), hour: '2-digit', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff === 0) return `Today ${time}`;
  if (diff === 1) return `Yesterday ${time}`;
  return `${d.toLocaleDateString(bankLocale(), { day: 'numeric', month: 'short' })} ${time}`;
}
