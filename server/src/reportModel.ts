/**
 * Reports (Phase 4, design/v3/reports.html): the shape of a report, which modules and fields it may use,
 * who may see it, and the ready-made ones. The totals are worked out in reportEngine.ts.
 * Only a report's settings are kept, never its results: each reader's numbers come from the records and
 * fields their own role may see.
 */
import { LINK_FIELDS, isOwnKey, moduleOf, modulesNow } from './modules.js';
import { inModules } from './moduleParam.js';
import { featureOn } from './ownModule.js';
import { z } from 'zod';
import { store } from './db.js';
import {
  Viewer, branchOfRecord, fieldAccess, formulasOnLimitedFields, levelOf, viewerOf, visible,
} from './access.js';
import { allValues } from './fieldValues.js';
import { allowedValues, choicesOf } from './fieldChecks.js';
import { quoteSums, settingsOf } from './quoteMath.js';
import { CORE_FIELDS } from './setupModel.js';
import { roleIdOf } from './layoutModel.js';
import { isManager } from './viewModel.js';
import { withSystemLists } from './systemLists.js';
import { CustomFieldDef, CustomFieldModule, OrgUnit, PageLayout, QuoteLineItem, ReportBody, SavedReport, StatusCodeSet, User } from './types.js';

/** Every module with fields, less hidden ones and the bank's own ones it keeps out of reports. */
export const reportModuleKeys = (): ReportModule[] => (modulesNow('fields') as ReportModule[]).filter((m) => featureOn(m, 'reports'));
export type ReportModule = CustomFieldModule;
/** Decision 8. */
export const REPORT_LIMITS = { personal: 30, shared: 50, conds: 10, figures: 4 };
export const REPORT_PERIODS = ['all', 'month', 'quarter', 'fy', 'lastfy', 'd90'] as const;
export const REPORT_OPS = ['in', 'nin', 'me', 'has', 'gte', 'lte', 'period', 'empty', 'filled'] as const;
export const REPORT_CARD_PREFIX = 'report:';

/* ---------- shape ---------- */

const key = z.string().trim().max(120);
const by = z.enum(['month', 'quarter', 'fy']).default('month');
export const reportBodySchema = z.object({
  name: z.string().trim().max(60).default(''),
  desc: z.string().trim().max(200).default(''),
  mod: inModules('fields'),
  /** One linked module (decision 3), as one of LINKS[mod]; '' = none. */
  link: key.default(''),
  /** With a "has many" link: keep records that have none. */
  also: z.boolean().default(false),
  conds: z.array(z.object({
    f: key.min(1),
    op: z.enum(REPORT_OPS),
    v: z.union([z.string().max(200), z.array(z.string().max(200)).max(50)]).default(''),
  })).max(REPORT_LIMITS.conds).default([]),
  dateF: key.default('createdAt'),
  period: z.enum(REPORT_PERIODS).default('fy'),
  cmp: z.boolean().default(false),
  row: key.default(''), rowBy: by,
  col: key.default(''), colBy: by,
  ms: z.array(z.object({
    op: z.enum(['count', 'clink', 'sum', 'avg', 'min', 'max', 'rate']),
    f: key.default(''),
    v: z.string().max(200).default(''),
  })).min(1).max(REPORT_LIMITS.figures),
  sort: z.enum(['order', 'big']).default('order'),
  top: z.number().int().min(0).max(100).default(0),
  show: z.enum(['bar', 'column', 'line', 'donut', 'table']).default('bar'),
  share: z.object({
    mode: z.enum(['me', 'some', 'all']).default('me'),
    roles: z.array(key.min(1)).max(60).default([]),
    branches: z.array(key.min(1)).max(200).default([]),
  }).default({ mode: 'me', roles: [], branches: [] }),
});

/* ---------- modules and how they link ---------- */

type Rec = Record<string, unknown> & { id: string };
export interface ReportLink {
  key: string;
  module: ReportModule;
  /** one: each record has at most one (a deal's account). many: it can have several (an account's deals). */
  kind: 'one' | 'many';
  /** The field on this record, and the field on the linked record, that hold the same id. */
  own: string;
  other: string;
}
const one = (own: string, module: ReportModule): ReportLink => ({ key: own, module, kind: 'one', own, other: 'id' });
const many = (module: ReportModule, other: string, own = 'id'): ReportLink => ({ key: `${module}.${other}`, module, kind: 'many', own, other });
const LINKS: Record<string, ReportLink[]> = {
  leads: [one('campaignId', 'campaigns'), one('productId', 'products')],
  // A deal belongs to an account, so a contact's deals are those of the contact's account.
  contacts: [one('accountId', 'accounts'), many('deals', 'accountId', 'accountId'), many('tickets', 'contactId')],
  accounts: [many('deals', 'accountId'), many('contacts', 'accountId'), many('tickets', 'accountId'), many('quotes', 'accountId')],
  deals: [one('accountId', 'accounts'), one('productId', 'products'), one('campaignId', 'campaigns')],
  products: [many('deals', 'productId'), many('leads', 'productId')],
  tickets: [one('contactId', 'contacts'), one('accountId', 'accounts')],
  campaigns: [many('leads', 'campaignId'), many('deals', 'campaignId')],
  quotes: [one('accountId', 'accounts'), one('dealId', 'deals')],
};
/** How a module links to others: the built-in ways, then the link fields to and from the bank's own modules. */
export function linksOf(mod: ReportModule): ReportLink[] {
  const made = (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.type === 'lookup' && d.target && d.target !== 'users' && (isOwnKey(d.module) || isOwnKey(d.target)) && moduleOf(d.module) && moduleOf(d.target));
  return [
    ...(LINKS[mod] ?? []),
    ...made.filter((d) => d.module === mod).map((d) => one(`cf.${d.key}`, d.target as ReportModule)),
    ...made.filter((d) => d.target === mod && featureOn(d.module, 'reports')).map((d) => many(d.module, `cf.${d.key}`)),
  ];
}
export const linkOf = (mod: ReportModule, k: string) => linksOf(mod).find((l) => l.key === k);
/** The id a link's field holds: a built-in field, or cf.<key> for one made in Setup. */
export const linkValue = (r: Rec, field: string): unknown => (field.startsWith('cf.') ? (r.customFields as Record<string, unknown> | undefined)?.[field.slice(3)] : r[field]);
export const collection = (module: string) => (store as unknown as Record<string, { all: () => Rec[]; get: (id: string) => Rec | undefined }>)[module];

/* ---------- fields ---------- */

export type RFieldType = 'text' | 'pick' | 'multi' | 'user' | 'branch' | 'ref' | 'number' | 'money' | 'hours' | 'date';
export interface RField {
  key: string;
  label: string;
  type: RFieldType;
  options?: string[];
  /** Module a ref points at. */
  target?: string;
  /** Dates that can lie ahead (close dates): a period then runs to its end, not to today. */
  ahead?: boolean;
  get: (r: Rec) => unknown;
}

/** Fields reports can use that Setup's own list leaves out. */
const EXTRA: Partial<Record<ReportModule, { key: string; label: string; type: string }[]>> = {
  leads: [{ key: 'productId', label: 'Product', type: 'lookup' }, { key: 'campaignId', label: 'Campaign', type: 'lookup' }],
  deals: [{ key: 'productId', label: 'Product', type: 'lookup' }, { key: 'lostReason', label: 'Lost reason', type: 'dropdown' }],
  tickets: [{ key: 'slaDue', label: 'SLA due', type: 'date' }, { key: 'resolvedAt', label: 'Resolved', type: 'date' }],
  quotes: [{ key: 'ownerId', label: 'Owner', type: 'lookup' }, { key: 'createdAt', label: 'Created', type: 'date' }],
  campaigns: [{ key: 'ownerId', label: 'Owner', type: 'lookup' }, { key: 'createdAt', label: 'Created', type: 'date' }],
  products: [{ key: 'unit', label: 'Charged', type: 'dropdown' }, { key: 'createdAt', label: 'Created', type: 'date' }],
};

/** Open, Won or Lost: from what the bank says its stages mean, else from the stage's name (as the Deals page reads it). */
export function outcomeOf(stage: unknown): 'Open' | 'Won' | 'Lost' {
  const s = String(stage ?? '').trim();
  const set = withSystemLists(store.statusCodeSets.all() as StatusCodeSet[]).find((x) => x.module === 'deals' && x.field === 'stage');
  const meaning = set?.meanings?.[s];
  if (meaning === 'won') return 'Won';
  if (meaning === 'lost') return 'Lost';
  if (!/^closed\b/i.test(s)) return 'Open';
  return /\bwon\b/i.test(s) ? 'Won' : 'Lost';
}

const yesNo = (v: unknown) => (v === undefined || v === null || v === '' ? null : v === true || v === 'true' || v === 'Yes' ? 'Yes' : 'No');
const distinct = (rows: Rec[], k: string) => [...new Set(rows.map((r) => r[k]).filter((x): x is string => typeof x === 'string' && !!x))].sort().slice(0, 100);

/**
 * The fields of a module this person may report on. Fields hidden from their role, masked for it, or worked
 * out from such a field are left out, so they can never be grouped, filtered or totalled.
 */
export function reportFields(v: Viewer, module: ReportModule): RField[] {
  const out: RField[] = [];
  const add = (key: string, label: string, t: string, get: (r: Rec) => unknown, o: Partial<RField> = {}) => {
    const type: RFieldType | null = t === 'currency' ? 'money' : t === 'number' || t === 'rollup' ? 'number' : t === 'date' ? 'date' : t === 'dropdown' || t === 'checkbox' ? 'pick' : t === 'multi' ? 'multi' : t === 'lookup' ? 'ref' : t === 'file' ? null : 'text';
    if (type) out.push({ key, label, type, get, ...o });
  };
  const seen = new Set<string>();
  for (const f of [...CORE_FIELDS[module], ...(EXTRA[module] ?? [])]) {
    if (seen.has(f.key)) continue;
    seen.add(f.key);
    const get = (r: Rec) => r[f.key];
    if (f.key === 'ownerId') add(f.key, f.label, f.type, get, { type: 'user' });
    else if (f.type === 'lookup') add(f.key, f.label, f.type, get, { target: LINK_FIELDS[f.key] });
    else if (f.type === 'checkbox') add(f.key, f.label, f.type, (r) => yesNo(r[f.key]), { options: ['Yes', 'No'] });
    else if (f.type === 'dropdown') add(f.key, f.label, f.type, get, { options: allowedValues(module, f.key) ?? distinct(visible(v, module, collection(module).all()), f.key) });
    else if (module === 'quotes' && f.key === 'total') {
      const tax = settingsOf(store.quoteSettings.all()).taxPercent;
      add(f.key, 'First-year value', f.type, (r) => quoteSums((r.lineItems as QuoteLineItem[]) ?? [], tax).firstYear);
    } else add(f.key, f.label, f.type, get, f.type === 'date' ? { ahead: !['createdAt', 'resolvedAt'].includes(f.key) } : {});
    // Straight after the stage: what it amounts to.
    if (module === 'deals' && f.key === 'stage') out.push({ key: 'outcome', label: 'Outcome', type: 'pick', options: ['Open', 'Won', 'Lost'], get: (r) => outcomeOf(r.stage) });
  }
  if (module === 'tickets') {
    out.push({
      key: 'hours', label: 'Hours to resolve', type: 'hours',
      get: (r) => { const h = (Date.parse(String(r.resolvedAt ?? '')) - Date.parse(String(r.createdAt ?? ''))) / 3_600_000; return Number.isFinite(h) && h >= 0 ? h : null; },
    });
  }
  if (moduleOf(module)?.branch !== 'none') out.push({ key: 'branch', label: 'Branch', type: 'branch', get: (r) => branchOfRecord(module, r) });
  const layouts = (store.pageLayouts.all() as PageLayout[]).filter((l) => l.module === module);
  if (layouts.length > 1) {
    const usual = (layouts.find((l) => l.isDefault) ?? layouts[0]).name;
    out.push({ key: 'layoutName', label: 'Layout', type: 'pick', options: layouts.map((l) => l.name), get: (r) => r.layoutName || usual });
  }

  const defs = (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === module);
  const limited = formulasOnLimitedFields(v, defs);
  const worked = new WeakMap<Rec, Record<string, unknown>>();
  const valuesOf = (r: Rec) => { let x = worked.get(r); if (!x) { x = allValues(module, r as never, defs); worked.set(r, x); } return x; };
  for (const d of defs) {
    const access = limited.get(d.key) ?? fieldAccess(v, d);
    if (access === 'hidden' || access === 'masked') continue;
    const raw = (r: Rec) => (r.customFields as Record<string, unknown> | undefined)?.[d.key];
    const k = `cf.${d.key}`;
    if (d.type === 'formula' || d.type === 'rollup') add(k, d.label, 'number', (r) => { const x = valuesOf(r)[d.key]; return typeof x === 'number' ? x : null; });
    else if (d.type === 'checkbox') add(k, d.label, d.type, (r) => yesNo(raw(r)), { options: ['Yes', 'No'] });
    else if (d.type === 'lookup') add(k, d.label, d.type, raw, d.target === 'users' ? { type: 'user' } : { target: d.target });
    else if (d.type === 'dropdown' || d.type === 'multi') add(k, d.label, d.type, raw, { options: choicesOf(d) });
    else add(k, d.label, d.type, raw, d.type === 'date' ? { ahead: true } : {});
  }
  return out;
}

/** What the builder offers a person: the modules they may open, each with its links and fields. */
export function reportModules(v: Viewer) {
  const open = reportModuleKeys().filter((m) => levelOf(v, m, 'view') !== 'none');
  return open.map((m) => ({
    key: m,
    canExport: levelOf(v, m, 'export') !== 'none' && featureOn(m, 'export'),
    links: linksOf(m).filter((l) => open.includes(l.module)).map(({ key: k, module, kind }) => ({ key: k, module, kind })),
    fields: reportFields(v, m).map(({ get: _get, ...f }) => f),
  }));
}

/* ---------- ready-made reports (decision 4) ---------- */

const NONE = { mode: 'all' as const, roles: [], branches: [] };
const count = { op: 'count' as const, f: '', v: '' };
const sum = (f: string) => ({ op: 'sum' as const, f, v: '' });
const rate = (f: string, v: string) => ({ op: 'rate' as const, f, v });
const ready = (id: string, name: string, desc: string, mod: ReportModule, o: Partial<ReportBody>): SavedReport => ({
  id: `ready-${id}`, name, desc, mod, link: '', also: false, conds: [], dateF: 'createdAt', period: 'fy', cmp: false,
  row: '', rowBy: 'month', col: '', colBy: 'month', ms: [count], sort: 'order', top: 0, show: 'bar', share: NONE,
  ownerId: '', ownerName: 'Ready-made', ready: true, createdAt: '', updatedAt: '', ...o,
});
export const READY_REPORTS: SavedReport[] = [
  ready('pipeline', 'Pipeline by stage', 'Deals at each stage, with their value', 'deals', { row: 'stage', ms: [sum('amount'), count] }),
  ready('won', 'Won by month', 'Deal value won, by the month the deal closed', 'deals', { conds: [{ f: 'outcome', op: 'in', v: ['Won'] }], dateF: 'closeDate', row: 'closeDate', ms: [sum('amount'), count], show: 'column', cmp: true }),
  ready('sources', 'Leads by source', 'Where leads come from and how many convert', 'leads', { row: 'source', ms: [count, rate('status', 'Converted')], show: 'donut', sort: 'big', cmp: true }),
  ready('tickets', 'Tickets by category and status', 'What customers raise, and what is still open', 'tickets', { row: 'category', col: 'status', show: 'column' }),
  ready('team', 'Team results', 'Each person’s deals, value and share won', 'deals', { row: 'ownerId', ms: [sum('amount'), count, rate('outcome', 'Won')], sort: 'big', cmp: true }),
];

/* ---------- who may see, change and share ---------- */

export function reportVisible(r: SavedReport, u: User): boolean {
  if (levelOf(viewerOf(u), r.mod, 'view') === 'none') return false;
  if (r.ready || u.role === 'admin' || r.ownerId === u.id || r.share.mode === 'all') return true;
  if (r.share.mode !== 'some') return false;
  return r.share.roles.includes(roleIdOf(u)) && (!r.share.branches.length || (!!u.branchId && r.share.branches.includes(u.branchId)));
}
export const allReports = (): SavedReport[] => [...READY_REPORTS, ...(store.reports.all() as SavedReport[])];
export const findReport = (id: string) => READY_REPORTS.find((r) => r.id === id) ?? (store.reports.get(id) as SavedReport | undefined);

/** Every field a report may use: the module's own, then the linked module's as x.<key>. */
export function fieldMap(v: Viewer, b: Pick<ReportBody, 'mod' | 'link'>): Map<string, RField & { linked: boolean }> {
  const out = new Map<string, RField & { linked: boolean }>();
  for (const f of reportFields(v, b.mod as ReportModule)) out.set(f.key, { ...f, linked: false });
  const link = b.link ? linkOf(b.mod as ReportModule, b.link) : undefined;
  if (link && levelOf(v, link.module, 'view') !== 'none') for (const f of reportFields(v, link.module)) out.set(`x.${f.key}`, { ...f, key: `x.${f.key}`, linked: true });
  return out;
}

export const isNumber = (f: Pick<RField, 'type'> | undefined) => !!f && ['number', 'money', 'hours'].includes(f.type);
export const isGroup = (f: Pick<RField, 'type'> | undefined) => !!f && ['pick', 'user', 'branch', 'ref', 'date'].includes(f.type);
const OPS_FOR: Record<RFieldType, string[]> = {
  text: ['has', 'empty', 'filled'], pick: ['in', 'nin', 'empty', 'filled'], multi: ['in', 'nin', 'empty', 'filled'],
  user: ['me', 'in', 'nin', 'empty', 'filled'], branch: ['in', 'nin', 'empty', 'filled'], ref: ['empty', 'filled'],
  number: ['gte', 'lte', 'empty', 'filled'], money: ['gte', 'lte', 'empty', 'filled'], hours: ['gte', 'lte', 'empty', 'filled'],
  date: ['period', 'empty', 'filled'],
};
const NO_VALUE = ['me', 'empty', 'filled'];

/** Why a report cannot be worked out for this person, in plain words. Nothing is dropped quietly: a missing filter would change the totals. */
export function runProblems(b: ReportBody, v: Viewer): string[] {
  const p: string[] = [];
  const mod = b.mod as ReportModule;
  if (levelOf(v, mod, 'view') === 'none') return ['Your role cannot open these records.'];
  if (b.link) {
    const link = linkOf(mod, b.link);
    if (!link) p.push('The linked records are not ones this module has.');
    else if (levelOf(v, link.module, 'view') === 'none') p.push('Your role cannot open the linked records this report uses.');
  }
  if (p.length) return p;
  const F = fieldMap(v, b);
  const gone = (what: string) => `${what} uses a field that was removed or that your role cannot see.`;
  b.conds.forEach((c, i) => {
    const f = F.get(c.f);
    if (!f) { p.push(gone(`Filter ${i + 1}`)); return; }
    if (!OPS_FOR[f.type].includes(c.op)) { p.push(`Filter ${i + 1}: that test does not fit ${f.label}.`); return; }
    if (NO_VALUE.includes(c.op)) return;
    const blank = Array.isArray(c.v) ? !c.v.length : !c.v.trim();
    if (blank) p.push(`Filter ${i + 1}: choose a value for ${f.label}.`);
    else if (['in', 'nin'].includes(c.op) && !Array.isArray(c.v)) p.push(`Filter ${i + 1}: pick from the list.`);
    else if (['gte', 'lte'].includes(c.op) && !Number.isFinite(Number(c.v))) p.push(`Filter ${i + 1}: ${f.label} needs a number.`);
    else if (c.op === 'period' && !REPORT_PERIODS.includes(c.v as never)) p.push(`Filter ${i + 1}: choose a period.`);
  });
  if (b.period !== 'all' && F.get(b.dateF)?.type !== 'date') p.push(gone('The period'));
  if (b.row && !isGroup(F.get(b.row))) p.push(gone('The rows'));
  if (b.col) {
    if (!b.row) p.push('Pick a group for the rows before the columns.');
    else if (b.col === b.row) p.push('Rows and columns need two different groups.');
    else if (!isGroup(F.get(b.col))) p.push(gone('The columns'));
  }
  b.ms.forEach((m, i) => {
    if (m.op === 'count') return;
    if (m.op === 'clink') { if (linkOf(mod, b.link)?.kind !== 'many') p.push(`Figure ${i + 1} counts linked records, but none are included.`); return; }
    const f = F.get(m.f);
    if (!f) p.push(m.f ? gone(`Figure ${i + 1}`) : `Figure ${i + 1}: choose a field.`);
    else if (m.op === 'rate') {
      if (f.type !== 'pick') p.push(`Figure ${i + 1}: a percentage needs a list field.`);
      else if (!m.v) p.push(`Figure ${i + 1}: choose the value the percentage counts.`);
    } else if (!isNumber(f)) p.push(`Figure ${i + 1}: ${f.label} is not a number.`);
  });
  if (!p.length) {
    if (b.show !== 'table' && !b.row) p.push('A chart needs a group. Pick one, or show the table only.');
    if (b.show === 'line' && F.get(b.row)?.type !== 'date') p.push('A line needs a date group.');
    if (b.show === 'donut' && (b.col || !['count', 'clink', 'sum'].includes(b.ms[0].op))) p.push('A donut needs one group and a figure that adds up.');
  }
  return p;
}

/** What is wrong with a report before it is saved, in plain words. */
export function reportProblems(b: ReportBody, selfId: string | null, owner: User, actor: User): string[] {
  const p: string[] = [];
  const lower = b.name.trim().toLowerCase();
  if (!lower) p.push('Give the report a name.');
  else if ((store.reports.all() as SavedReport[]).some((r) => r.id !== selfId && r.ownerId === owner.id && r.name.trim().toLowerCase() === lower)) p.push('You already have a report with this name.');
  p.push(...runProblems(b, viewerOf(actor)));
  if (b.share.mode === 'some' && !b.share.roles.length) p.push('Pick at least one role to share with.');
  if (b.share.mode !== 'me' && !isManager(actor)) p.push('Your role can keep reports only for yourself.');
  if (b.share.mode === 'all' && actor.role !== 'admin') p.push('Only admins can share a report with the whole bank.');
  return p;
}

export function reportLimit(b: ReportBody, ownerId: string, selfId: string | null): string | null {
  const others = (store.reports.all() as SavedReport[]).filter((r) => r.id !== selfId);
  if (b.share.mode === 'me') {
    if (others.filter((r) => r.ownerId === ownerId && r.share.mode === 'me').length >= REPORT_LIMITS.personal) return `You have ${REPORT_LIMITS.personal} private reports, the most allowed. Delete one first.`;
  } else if (others.filter((r) => r.share.mode !== 'me').length >= REPORT_LIMITS.shared) {
    return `The bank has ${REPORT_LIMITS.shared} shared reports, the most allowed. Delete one first or keep this one to yourself.`;
  }
  return null;
}

/* ---------- names ---------- */

export function branchName(id: string): string {
  return (store.orgUnits.get(id) as OrgUnit | undefined)?.name ?? 'Removed branch';
}
export function userNameOf(id: string): string {
  return (store.users.get(id) as User | undefined)?.name ?? 'Former user';
}
