/**
 * Card Builder (Phase 4, design/v3/card-builder.html): what a card reads and how it is worked out.
 * Cards are made in Setup › Cards and worked out here, in the browser, from the records this person already
 * has: the server sends only the records their role may open, with hidden fields left out and masked ones
 * masked, so a card can never show more than its viewer may see.
 * Sources and field keys follow server/src/cardModel.ts; keep the two in step.
 */
import { isIn, isOwnKey, LINK_FIELDS, moduleOf, modulesNow, oneOf, oneTitle } from '../../modules';
import { featureOn, ownCoreFields, ownModule } from '../../ownModule';
import { getAllSync } from '../../data/store';
import { formatCurrency, formatDate } from '../../utils';
import { moneyShort } from '../quotes/quoteLogic';
import { moduleName, stagesOf } from '../setup/setupLogic';
import type { CustomFieldDef, CustomFieldModule, StatusCodeSet, User } from '../../types';

/* ---------- the card, as the server keeps it ---------- */

export const CARD_TYPES = ['list', 'figures', 'alert', 'fields', 'checklist', 'actions', 'timeline', 'chart'] as const;
export type CardType = (typeof CARD_TYPES)[number];
export const RECORD_ONLY: CardType[] = ['fields', 'checklist', 'timeline'];
export type CardOp = 'is' | 'not' | 'in' | 'notin' | 'empty' | 'filled' | 'gt' | 'lt' | 'next' | 'last' | 'past' | 'future' | 'yes' | 'no';
export interface CardCond { field: string; op: CardOp; value: string }
export interface CardMetric { label: string; source: string; conds: CardCond[]; measure: 'count' | 'sum' | 'avg' | 'max' | 'min' | 'latest'; field: string }
export interface CardAction { label: string; kind: 'new' | 'log' | 'link'; module: string; prefill: string; url: string }
export interface CardBody {
  name: string; description: string; place: 'record' | 'dashboard'; module: CustomFieldModule | null; type: CardType; icon: string; color: string;
  source: string; filters: CardCond[]; columns: string[]; sort: { field: string; dir: 'asc' | 'desc' } | null; limit: number; viewAll: boolean; empty: string;
  metrics: CardMetric[];
  alert: { scope: string; conds: CardCond[]; message: string; tone: 'info' | 'ok' | 'warn' | 'danger'; button: string };
  fields: { keys: string[]; columns: number; hideEmpty: boolean };
  items: (CardCond & { label: string })[]; progress: boolean;
  timeline: { sources: string[]; limit: number; who: boolean };
  chart: { group: string; measure: 'count' | 'sum'; field: string; kind: 'bar' | 'donut' };
  actions: CardAction[];
  who: { roles: string[]; branches: 'all' | string[] };
  when: CardCond | null; hideEmpty: boolean; size: number; phone: 'show' | 'collapse' | 'hide';
}
export interface CardVersion { version: number; at: string; by: string; note: string; body: CardBody }
export interface CardDef {
  id: string; draft: CardBody; published: CardBody | null; version: number; versions: CardVersion[]; createdAt: string; updatedAt: string; updatedBy: string;
  usage?: { layouts: { id: string; name: string; module: string }[]; bankDashboard: boolean; dashboards: number };
}
/** What everyone gets in /bootstrap: a published card. */
export type LiveCard = CardBody & { id: string; kind: string; version: number };

export const CARD_PREFIX = 'card:';
export const isCardKind = (kind: string) => kind.startsWith(CARD_PREFIX);
export const cardIdOf = (kind: string) => kind.slice(CARD_PREFIX.length);
export const liveCards = (): LiveCard[] => getAllSync<LiveCard>('cardDefs');
export const liveCard = (kindOrId: string) => liveCards().find((c) => c.kind === kindOrId || c.id === kindOrId);

export const TYPES: Record<CardType, { name: string; text: string; eg: string }> = {
  list: { name: 'List', text: 'Records that match a filter, with the columns you pick.', eg: 'Products held · Open complaints · Renewals due' },
  figures: { name: 'Figures', text: 'Up to four numbers counted or added up from records.', eg: 'Relationship value · Service health' },
  alert: { name: 'Alert', text: 'A coloured banner that shows only while its condition is true.', eg: 'KYC due · Do not contact · Complaint overdue' },
  fields: { name: 'Field group', text: 'Chosen fields of the record under one heading.', eg: 'Customer profile · Loan terms · Collateral' },
  checklist: { name: 'Checklist', text: 'Items that tick themselves when the record meets them.', eg: 'KYC documents · Onboarding · Ready to disburse' },
  actions: { name: 'Quick actions', text: 'Buttons that open a form already filled in, or a link.', eg: 'Log a call · New ticket · WhatsApp' },
  timeline: { name: 'Timeline', text: 'Activity, tasks and linked records together, newest first.', eg: 'Customer timeline · Service history' },
  chart: { name: 'Small chart', text: 'A bar or donut chart of records, grouped by a field.', eg: 'Book by product · Tickets by status' },
};
export const LIMITS = { rows: 10, figures: 4, buttons: 4, headerButtons: 2, items: 10, conds: 6, columns: 4 };

/* ---------- fields (mirror of server/src/setupModel.ts CORE_FIELDS) ---------- */

export interface CField { key: string; label: string; type: string; options?: string[] }
const F = (key: string, label: string, type: string): CField => ({ key, label, type });
const CORE: Record<string, CField[]> = {
  leads: [F('name', 'Name', 'text'), F('company', 'Company', 'text'), F('email', 'Email', 'text'), F('phone', 'Phone', 'text'), F('status', 'Status', 'dropdown'), F('source', 'Source', 'dropdown'), F('value', 'Value', 'currency'), F('ownerId', 'Owner', 'lookup'), F('createdAt', 'Created', 'date')],
  contacts: [F('name', 'Name', 'text'), F('email', 'Email', 'text'), F('phone', 'Phone', 'text'), F('title', 'Title', 'text'), F('accountId', 'Account', 'lookup'), F('createdAt', 'Created', 'date')],
  accounts: [F('name', 'Name', 'text'), F('industry', 'Industry', 'dropdown'), F('employees', 'Employees', 'number'), F('revenue', 'Revenue', 'currency'), F('website', 'Website', 'text'), F('phone', 'Phone', 'text'), F('ownerId', 'Owner', 'lookup'), F('createdAt', 'Created', 'date')],
  deals: [F('name', 'Deal name', 'text'), F('accountId', 'Account', 'lookup'), F('amount', 'Amount', 'currency'), F('stage', 'Stage', 'dropdown'), F('probability', 'Probability', 'number'), F('closeDate', 'Close date', 'date'), F('ownerId', 'Owner', 'lookup'), F('campaignId', 'Campaign', 'lookup'), F('nextStep', 'Next step', 'text'), F('createdAt', 'Created', 'date')],
  products: [F('name', 'Name', 'text'), F('sku', 'SKU', 'text'), F('category', 'Family', 'dropdown'), F('price', 'Price', 'currency'), F('description', 'Description', 'text'), F('active', 'On sale', 'checkbox')],
  tickets: [F('subject', 'Subject', 'text'), F('requester', 'Requester', 'text'), F('contactId', 'Contact', 'lookup'), F('accountId', 'Account', 'lookup'), F('priority', 'Priority', 'dropdown'), F('status', 'Status', 'dropdown'), F('description', 'Description', 'text'), F('channel', 'Channel', 'dropdown'), F('category', 'Category', 'dropdown'), F('ownerId', 'Owner', 'lookup'), F('createdAt', 'Created', 'date')],
  campaigns: [F('name', 'Name', 'text'), F('channel', 'Channel', 'dropdown'), F('budget', 'Budget', 'currency'), F('spent', 'Spent', 'currency'), F('status', 'Status', 'dropdown'), F('startDate', 'Start date', 'date'), F('endDate', 'End date', 'date'), F('targetLeads', 'Target leads', 'number')],
  quotes: [F('quoteNumber', 'Quote number', 'text'), F('accountId', 'Account', 'lookup'), F('dealId', 'Deal', 'lookup'), F('status', 'Status', 'dropdown'), F('validUntil', 'Valid until', 'date'), F('total', 'Total', 'currency')],
  tasks: [F('title', 'Task', 'text'), F('dueDate', 'Due', 'date'), F('priority', 'Priority', 'dropdown'), F('completed', 'Done', 'checkbox'), F('ownerId', 'Owner', 'lookup')],
  activities: [F('text', 'What happened', 'text'), F('type', 'Type', 'dropdown'), F('when', 'When', 'date'), F('userName', 'By', 'text'), F('outcome', 'Outcome', 'text')],
};
/** Modules a card may read, the bank's own ones included (server/src/cardModel.ts cardModules). */
const cardModules = (): string[] => modulesNow('fields', true).filter((m) => featureOn(m, 'cards'));
const coreOf = (collection: string): CField[] => { const m = ownModule(collection); return m ? ownCoreFields(m) : CORE[collection] ?? []; };
const LOOKUP_TARGET: Record<string, string> = { ...LINK_FIELDS, ownerId: 'users' };
/** The module a link field points at: a built-in one by its name, one made in Setup by what was picked there. */
function targetOf(collection: string, key: string): string | undefined {
  if (!key.startsWith('cf.')) return LOOKUP_TARGET[key];
  return getAllSync<CustomFieldDef>('customFieldDefs').find((d) => d.module === collection && d.type === 'lookup' && `cf.${d.key}` === key)?.target;
}

export const collectionName = (c: string) => (c === 'activities' ? 'Activity' : c === 'tasks' ? 'Tasks' : moduleName(c));
const singular = oneOf;

/** Fields a collection has: its own, then those made in Setup (keys cf.<key>), with picklist options. */
export function fieldsOf(collection: string): CField[] {
  const defs = getAllSync<CustomFieldDef>('customFieldDefs').filter((d) => d.module === collection);
  const sets = getAllSync<StatusCodeSet>('statusCodeSets');
  const core = coreOf(collection).map((f) => {
    if (f.type !== 'dropdown') return f;
    const options = isIn('fields', collection) ? listOptions(collection, f.key, sets) : [];
    return { ...f, options: options.length ? options : distinct(collection, f.key) };
  });
  return [...core, ...defs.map((d) => ({ key: `cf.${d.key}`, label: d.label, type: String(d.type), options: d.options?.length ? d.options : undefined }))];
}
function listOptions(module: CustomFieldModule, field: string, sets: StatusCodeSet[]): string[] {
  const set = sets.find((s) => s.module === module && s.field === field);
  if (set) return set.options;
  return field === 'stage' || field === 'status' ? stagesOf(module, sets) : [];
}
function distinct(collection: string, key: string): string[] {
  return [...new Set(getAllSync<Rec>(collection).map((r) => r[key]).filter((v) => v !== undefined && v !== null && v !== '').map(String))].sort().slice(0, 50);
}
export const fieldOf = (collection: string, key: string): CField =>
  fieldsOf(collection).find((f) => f.key === key) ?? { key, label: key.replace(/^cf\./, '').replace(/([a-z])([A-Z])/g, '$1 $2'), type: 'text' };
/** Links a card can follow: the built-in ones, and those to or from a module the bank made. */
const lookupsOf = (c: string): string[] => [
  ...(CORE[c] ?? []).filter((f) => f.type === 'lookup' && LOOKUP_TARGET[f.key] && f.key !== 'ownerId').map((f) => f.key),
  ...getAllSync<CustomFieldDef>('customFieldDefs').filter((d) => d.module === c && d.type === 'lookup' && d.target && d.target !== 'users' && (isOwnKey(c) || isOwnKey(d.target))).map((d) => `cf.${d.key}`),
];
/** x_lockers.cf.contact → the module and the rest. */
const cut = (source: string): [string, string] => { const i = source.indexOf('.'); return i < 0 ? [source, ''] : [source.slice(0, i), source.slice(i + 1)]; };

/* ---------- sources ---------- */

export function recordSources(module: CustomFieldModule): string[] {
  const out = ['self'];
  for (const c of cardModules()) for (const f of lookupsOf(c)) if (targetOf(c, f) === module) out.push(`${c}.${f}`);
  out.push('tasks.record', 'activities.record');
  for (const own of lookupsOf(module)) for (const c of cardModules()) for (const f of lookupsOf(c)) if (targetOf(c, f) === targetOf(module, own)) out.push(`${c}.${f}@${own}`);
  return out;
}
export const dashboardSources = () => [...cardModules(), 'tasks', 'activities'];
export const sourcesFor = (b: Pick<CardBody, 'place' | 'module'>) => (b.place === 'dashboard' ? dashboardSources() : b.module ? recordSources(b.module) : []);
export const collectionOf = (source: string, module: CustomFieldModule | null) => (source === 'self' ? module ?? '' : source.split('.')[0]);

/** How a source reads in the builder: "Deals of the contact's account", "Tickets in view". */
export function sourceName(source: string, b: Pick<CardBody, 'place' | 'module'>): string {
  const m = b.module ?? '';
  if (b.place === 'dashboard') return `${collectionName(source)} in view`;
  if (source === 'self') return `This ${singular(m)}`;
  const [c, rest] = cut(source);
  const [link, own] = rest.split('@');
  const coll = collectionName(c);
  if (link === 'record') return `${coll} on this ${singular(m)}`;
  if (own) return `${coll} of the ${singular(m)}’s ${fieldOf(m, own).label.toLowerCase()}`;
  const viaOthers = lookupsOf(c).filter((f) => targetOf(c, f) === m).length > 1;
  return `${coll} of this ${singular(m)}${viaOthers ? ` (by ${fieldOf(c, link).label.toLowerCase()})` : ''}`;
}
export const isTwoSteps = (source: string) => source.includes('@');

/* ---------- reading records ---------- */

export type Rec = Record<string, unknown> & { id: string };
export interface CardContext {
  /** The record on the page (record cards). */
  record?: Rec;
  module: CustomFieldModule | null;
  /** The Dashboard's view: my records or the whole bank (dashboard cards). */
  scope?: 'mine' | 'bank';
  me?: Pick<User, 'id' | 'role' | 'roleId' | 'branchId'> | null;
}

const ownerOf = (r: Rec) => (r.ownerId ?? r.userId ?? null) as string | null;
export function rowsFor(source: string, ctx: CardContext): Rec[] {
  if (!source) return [];
  const all = (c: string) => getAllSync<Rec>(c);
  if (!ctx.record) {
    // The Dashboard: every record in view, as the Dashboard counts them (records with no owner count for everyone).
    const rows = all(source);
    return ctx.scope === 'mine' ? rows.filter((r) => { const o = ownerOf(r); return !o || o === ctx.me?.id; }) : rows;
  }
  const rec = ctx.record;
  if (source === 'self') return [rec];
  const [c, rest] = cut(source);
  const [link, own] = rest.split('@');
  if (link === 'record') return all(c).filter((r) => r.recordModule === ctx.module && r.recordId === rec.id);
  const target = own ? valueOf(rec, own) : rec.id;
  return target ? all(c).filter((r) => valueOf(r, link) === target) : [];
}

export function valueOf(row: Rec, key: string): unknown {
  if (key.startsWith('cf.')) return (row.customFields as Record<string, unknown> | undefined)?.[key.slice(3)];
  return row[key];
}
const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
const DAY = 86_400_000;
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Whole days from today to a date (negative: in the past). */
export const daysFrom = (v: unknown) => { const t = new Date(String(v)); if (isNaN(t.getTime())) return NaN; t.setHours(0, 0, 0, 0); return Math.round((t.getTime() - today()) / DAY); };
const words = (s: string) => s.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const text = (v: unknown) => (Array.isArray(v) ? v.map(String).join(', ') : String(v ?? '')).toLowerCase();

export function test(c: CardCond, row: Rec): boolean {
  if (!c.field) return true;
  const v = valueOf(row, c.field);
  const s = text(v); const want = c.value.trim().toLowerCase();
  switch (c.op) {
    case 'is': return Array.isArray(v) ? v.map((x) => String(x).toLowerCase()).includes(want) : s === want;
    case 'not': return Array.isArray(v) ? !v.map((x) => String(x).toLowerCase()).includes(want) : s !== want;
    case 'in': return words(c.value).includes(s);
    case 'notin': return !words(c.value).includes(s);
    case 'empty': return empty(v);
    case 'filled': return !empty(v);
    case 'gt': return !empty(v) && Number(v) > Number(c.value);
    case 'lt': return !empty(v) && Number(v) < Number(c.value);
    case 'next': { const d = daysFrom(v); return d >= 0 && d <= Number(c.value || 0); }
    case 'last': { const d = daysFrom(v); return d <= 0 && d >= -Number(c.value || 0); }
    case 'past': return daysFrom(v) < 0;
    case 'future': return daysFrom(v) > 0;
    case 'yes': return v === true || s === 'yes' || s === 'true';
    case 'no': return !(v === true || s === 'yes' || s === 'true');
  }
  return true;
}

export const OPS: Record<string, [CardOp, string][]> = {
  text: [['is', 'is'], ['not', 'is not'], ['empty', 'is empty'], ['filled', 'is not empty']],
  dropdown: [['is', 'is'], ['not', 'is not'], ['in', 'is one of'], ['notin', 'is none of'], ['empty', 'is empty'], ['filled', 'is not empty']],
  number: [['gt', 'is more than'], ['lt', 'is less than'], ['empty', 'is empty'], ['filled', 'is not empty']],
  date: [['next', 'is in the next'], ['last', 'was in the last'], ['past', 'is before today'], ['future', 'is after today'], ['empty', 'is empty'], ['filled', 'is not empty']],
  checkbox: [['yes', 'is yes'], ['no', 'is no']],
};
export const NO_VALUE: CardOp[] = ['empty', 'filled', 'past', 'future', 'yes', 'no'];
export const opsFor = (type: string) => OPS[type === 'currency' ? 'number' : type === 'multi' ? 'dropdown' : type] ?? OPS.text;
export const needsValue = (c: CardCond) => !!c.field && !NO_VALUE.includes(c.op) && !c.value.trim();
export function condText(collection: string, c: CardCond): string {
  const f = fieldOf(collection, c.field);
  const op = (opsFor(f.type).find((o) => o[0] === c.op) ?? ['', c.op])[1];
  if (NO_VALUE.includes(c.op)) return `${f.label} ${op}`;
  return `${f.label} ${op} ${c.op === 'next' || c.op === 'last' ? `${c.value || '…'} days` : c.value || '…'}`;
}
export function newCond(collection: string): CardCond {
  const f = fieldsOf(collection).find((x) => x.type === 'dropdown') ?? fieldsOf(collection)[0];
  return { field: f?.key ?? '', op: opsFor(f?.type ?? 'text')[0][0], value: '' };
}

/* ---------- values on screen ---------- */

export function show(collection: string, key: string, row: Rec): string {
  const v = valueOf(row, key);
  if (empty(v)) return '—';
  const f = fieldOf(collection, key);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.map(String).join(', ');
  if (f.type === 'currency' && typeof v === 'number') return formatCurrency(v);
  if (f.type === 'date') return formatDate(String(v));
  const coll = f.type === 'lookup' ? targetOf(collection, key) : undefined;
  if (coll) {
    const hit = getAllSync<Rec>(coll).find((r) => r.id === v);
    return hit ? String(hit[moduleOf(coll)?.title ?? 'name'] ?? v) : String(v);
  }
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return formatDate(v);
  return String(v);
}
/** A link to a row's own page, when it has one. */
export function linkOf(collection: string, row: Rec): string | null {
  return isIn('fields', collection) ? `${moduleOf(collection)!.path}/${row.id}` : null;
}
export function ago(v: unknown): string {
  const n = daysFrom(v);
  if (isNaN(n)) return '—';
  if (n === 0) return 'Today';
  if (n === -1) return 'Yesterday';
  if (n === 1) return 'Tomorrow';
  if (n < 0) { const a = -n; return a < 31 ? `${a} days ago` : a < 365 ? `${Math.round(a / 30)} months ago` : `${Math.round(a / 365)} years ago`; }
  return n < 31 ? `In ${n} days` : `In ${Math.round(n / 30)} months`;
}

/* ---------- working a card out for one record (or the Dashboard) and one person ---------- */

const roleIdOf = (u: CardContext['me']) => (u ? u.roleId ?? `role-${u.role}` : '');

export type CardResult =
  | { hidden: string }
  | { hidden?: undefined; empty: boolean; count?: string; body: CardBodyResult };
export type CardBodyResult =
  | { type: 'list'; collection: string; columns: CField[]; rows: Rec[]; total: number }
  | { type: 'figures'; figures: { label: string; value: string; sub?: string }[] }
  | { type: 'alert'; message: string }
  | { type: 'fields'; items: { label: string; value: string }[]; columns: number }
  | { type: 'checklist'; items: { label: string; done: boolean }[]; done: number; progress: boolean }
  | { type: 'actions' }
  | { type: 'timeline'; events: { at: string; text: string; by: string; to: string | null }[]; total: number }
  | { type: 'chart'; kind: 'bar' | 'donut'; parts: { label: string; value: number }[]; money: boolean };

function measure(m: CardMetric, ctx: CardContext, module: CustomFieldModule | null): { value: string; sub?: string; n: number } {
  const coll = collectionOf(m.source, module);
  const rows = rowsFor(m.source, ctx).filter((r) => m.conds.every((c) => test(c, r)));
  if (m.measure === 'count') return { value: String(rows.length), n: rows.length };
  if (!m.field) return { value: '—', n: 0 };
  const vals = rows.map((r) => valueOf(r, m.field)).filter((v) => !empty(v));
  if (!vals.length) return { value: '—', n: 0 };
  if (m.measure === 'latest') { const d = vals.map(String).sort().reverse()[0]; return { value: ago(d), sub: formatDate(d), n: 1 }; }
  const nums = vals.map(Number).filter((x) => !isNaN(x));
  if (!nums.length) return { value: '—', n: 0 };
  const tot = nums.reduce((a, b) => a + b, 0);
  const n = m.measure === 'sum' ? tot : m.measure === 'avg' ? tot / nums.length : m.measure === 'max' ? Math.max(...nums) : Math.min(...nums);
  return { value: fieldOf(coll, m.field).type === 'currency' ? moneyShort(n) : String(+n.toFixed(2)), n };
}

function fill(message: string, ctx: CardContext, module: CustomFieldModule | null, extra: Record<string, string>): string {
  return message.replace(/\{([\w.]+)\}/g, (m0, k: string) => {
    if (k in extra) return extra[k];
    if (!ctx.record || !module) return m0;
    return show(module, k, ctx.record);
  });
}

export function evaluate(b: CardBody, ctx: CardContext, o: { phone?: boolean } = {}): CardResult {
  const role = roleIdOf(ctx.me);
  if (ctx.me && !b.who.roles.includes(role)) return { hidden: '“Who sees it” leaves this role out.' };
  if (b.who.branches !== 'all') {
    const branch = (ctx.record ? ctx.record.branchId : ctx.me?.branchId) as string | null | undefined;
    if (!branch || !b.who.branches.includes(branch)) return { hidden: ctx.record ? 'The card is set to other branches than this record’s.' : 'The card is set to other branches.' };
  }
  if (ctx.record && b.when?.field && !test(b.when, ctx.record)) return { hidden: `Shows only when ${condText(b.module ?? '', b.when)}.` };
  if (o.phone && b.phone === 'hide') return { hidden: 'Set to stay off phones.' };
  const module = b.module;
  const coll = collectionOf(b.source, module);
  const r = ((): CardResult => {
    switch (b.type) {
      case 'list': {
        const fields = fieldsOf(coll);
        const columns = b.columns.map((k) => fields.find((f) => f.key === k)).filter((f): f is CField => !!f);
        let all = rowsFor(b.source, ctx).filter((row) => b.filters.every((c) => test(c, row)));
        if (b.sort?.field) {
          const t = fieldOf(coll, b.sort.field).type; const k = b.sort.field; const dir = b.sort.dir === 'desc' ? -1 : 1;
          all = [...all].sort((x, y) => {
            const a = valueOf(x, k), c = valueOf(y, k);
            if (empty(a)) return 1; if (empty(c)) return -1;
            return dir * (t === 'currency' || t === 'number' ? Number(a) - Number(c) : String(a).localeCompare(String(c)));
          });
        }
        return { empty: !all.length, count: String(all.length), body: { type: 'list', collection: coll, columns, rows: all.slice(0, b.limit), total: all.length } };
      }
      case 'figures': {
        const figs = b.metrics.map((m) => ({ m, r: measure(m, ctx, module) }));
        return { empty: figs.every((x) => !x.r.n), body: { type: 'figures', figures: figs.map(({ m, r }) => ({ label: m.label || 'Untitled', value: r.value, sub: r.sub })) } };
      }
      case 'alert': {
        const conds = b.alert.conds.filter((c) => c.field);
        let on: boolean; const extra: Record<string, string> = {};
        if (b.alert.scope === 'self') on = !!ctx.record && conds.length > 0 && conds.every((c) => test(c, ctx.record!));
        else { const rows = rowsFor(b.alert.scope, ctx).filter((row) => conds.every((c) => test(c, row))); on = rows.length > 0; extra.count = String(rows.length); }
        if (!on) return { hidden: 'Its condition is not true here.' };
        return { empty: false, body: { type: 'alert', message: fill(b.alert.message, ctx, module, extra) } };
      }
      case 'fields': {
        if (!ctx.record || !module) return { hidden: 'Needs a record.' };
        // A field hidden from this person never reaches the browser, so it shows as empty.
        const items = b.fields.keys
          .map((k) => ({ label: fieldOf(module, k).label, value: show(module, k, ctx.record!) }))
          .filter((x) => !(b.fields.hideEmpty && x.value === '—'));
        return { empty: !items.length, body: { type: 'fields', items, columns: b.fields.columns } };
      }
      case 'checklist': {
        if (!ctx.record || !module) return { hidden: 'Needs a record.' };
        const items = b.items.filter((x) => x.field).map((x) => ({ label: x.label || condText(module, x), done: test(x, ctx.record!) }));
        const done = items.filter((x) => x.done).length;
        return { empty: done === items.length, count: `${done}/${items.length}`, body: { type: 'checklist', items, done, progress: b.progress } };
      }
      case 'actions':
        return { empty: !b.actions.length, body: { type: 'actions' } };
      case 'timeline': {
        if (!ctx.record || !module) return { hidden: 'Needs a record.' };
        const events = b.timeline.sources.flatMap((s) => {
          const c = collectionOf(s, module);
          const fs = fieldsOf(c);
          const title = fs[0]?.key ?? 'name';
          const date = fs.find((f) => f.type === 'date')?.key ?? 'createdAt';
          return rowsFor(s, ctx).map((row) => ({
            at: String(valueOf(row, date) ?? row.createdAt ?? ''),
            text: c === 'activities' ? String(row.text ?? '') : `${oneTitle(c)}: ${show(c, title, row)}`,
            by: String(row.userName ?? (row.ownerId ? show(c, 'ownerId', row) : '') ?? ''),
            to: linkOf(c, row),
          }));
        }).filter((e) => e.at).sort((x, y) => y.at.localeCompare(x.at));
        return { empty: !events.length, count: String(events.length), body: { type: 'timeline', events: events.slice(0, b.timeline.limit), total: events.length } };
      }
      case 'chart': {
        const rows = rowsFor(b.source, ctx).filter((row) => b.filters.every((c) => test(c, row)));
        const sum = b.chart.measure === 'sum' && !!b.chart.field;
        const g = new Map<string, number>();
        for (const row of rows) {
          const k = show(coll, b.chart.group, row);
          g.set(k, (g.get(k) ?? 0) + (sum ? Number(valueOf(row, b.chart.field)) || 0 : 1));
        }
        const parts = [...g.entries()].map(([label, value]) => ({ label, value })).sort((x, y) => y.value - x.value);
        return { empty: !parts.length, body: { type: 'chart', kind: b.chart.kind, parts, money: sum && fieldOf(coll, b.chart.field).type === 'currency' } };
      }
    }
  })();
  if ('hidden' in r && r.hidden) return r;
  if (!('hidden' in r && r.hidden) && (r as { empty: boolean }).empty && b.hideEmpty) {
    return { hidden: b.type === 'checklist' ? 'Every item is done, and it hides when complete.' : 'Nothing to show, and it hides when empty.' };
  }
  return r;
}

/** Where a button takes people, in words (for its title) and as a route. */
export function actionTarget(a: CardAction, ctx: CardContext): { to: string | null; href: string | null } {
  if (a.kind === 'link') {
    const href = a.url.replace(/\{([\w.]+)\}/g, (_m, k: string) => (ctx.record ? String(valueOf(ctx.record, k) ?? '').replace(/\s+/g, '') : ''));
    return { to: null, href: /^https:\/\//i.test(href) ? href : null };
  }
  if (a.kind === 'log') return { to: `/activity/new${ctx.record && ctx.module ? `?record=${ctx.module}:${ctx.record.id}` : ''}`, href: null };
  const base = `${moduleOf(a.module)?.path ?? `/${a.module}`}/new`;
  const params = new URLSearchParams();
  if (ctx.record && ctx.module) { params.set('fromModule', ctx.module); params.set('fromId', ctx.record.id); }
  return { to: `${base}${params.toString() ? `?${params}` : ''}`, href: null };
}

/* ---------- a new card, and the checks the builder shows ---------- */

export function blankBody(type: CardType, place: 'record' | 'dashboard', module: CustomFieldModule | null, roles: string[]): CardBody {
  const dash = place === 'dashboard';
  const m = dash ? null : module ?? 'contacts';
  const src = dash ? 'deals' : recordSources(m!).find((s) => s !== 'self') ?? 'self';
  const coll = collectionOf(src, m);
  const fs = fieldsOf(coll);
  const date = fs.find((f) => f.type === 'date')?.key ?? '';
  const pick = fs.find((f) => f.type === 'dropdown')?.key ?? fs[0]?.key ?? '';
  const money = fs.find((f) => f.type === 'currency')?.key ?? '';
  return {
    name: '', description: '', place, module: m, type, icon: type === 'alert' ? 'warn' : type === 'figures' ? 'chart' : type === 'actions' ? 'bolt' : type === 'timeline' ? 'history' : type === 'checklist' ? 'checksq' : type === 'chart' ? 'pie' : 'box',
    color: '#2f6fe0', source: src, filters: [], columns: fs.slice(0, 3).map((f) => f.key), sort: date ? { field: date, dir: 'desc' } : null, limit: 5, viewAll: true, empty: 'Nothing here yet.',
    metrics: type === 'figures' ? [{ label: dash ? `${collectionName(coll)} in view` : `${collectionName(coll)}`, source: src, conds: [], measure: 'count', field: '' }] : [],
    alert: { scope: dash ? src : 'self', conds: [newCond(dash ? coll : m!)], message: '', tone: 'warn', button: '' },
    fields: { keys: type === 'fields' ? fieldsOf(m ?? '').slice(0, 3).map((f) => f.key) : [], columns: 2, hideEmpty: true },
    items: type === 'checklist' ? [{ ...newCond(m ?? ''), op: 'filled', label: '' }] : [], progress: true,
    timeline: { sources: dash ? [] : recordSources(m!).filter((s) => s.endsWith('.record')), limit: 6, who: true },
    chart: { group: pick, measure: money ? 'sum' : 'count', field: money, kind: 'bar' },
    actions: type === 'actions' ? [{ label: dash ? 'New lead' : 'Log a call', kind: dash ? 'new' : 'log', module: dash ? 'leads' : '', prefill: '', url: '' }] : [],
    who: { roles, branches: 'all' }, when: null, hideEmpty: false, size: type === 'alert' || type === 'figures' ? 12 : 6, phone: 'show',
  };
}

export interface Check { level: 'block' | 'warn' | 'info'; step: Step; message: string }
export type Step = 'basics' | 'data' | 'show' | 'actions' | 'who' | 'size' | 'review';
export const STEPS: [Step, string, string][] = [
  ['basics', 'Basics', 'Name, place and kind'], ['data', 'Data', 'What it reads'], ['show', 'Show', 'What people see'], ['actions', 'Buttons', 'What people can do'],
  ['who', 'Who and when', 'Who sees it, and when'], ['size', 'Size and phone', 'How much room it takes'], ['review', 'Review', 'Check and publish'],
];

/** What the builder shows under Checks. Blocks match the server's own checks; warnings explain what some people will see. */
export function checks(b: CardBody, others: { id: string; name: string }[], roles: { id: string; name: string }[], usedOn: string[]): Check[] {
  const out: Check[] = [];
  const B = (step: Step, m: string) => out.push({ level: 'block', step, message: m });
  const W = (step: Step, m: string) => out.push({ level: 'warn', step, message: m });
  const N = (step: Step, m: string) => out.push({ level: 'info', step, message: m });
  const dash = b.place === 'dashboard';
  const nm = b.name.trim();
  if (!nm) B('basics', 'Give the card a name.');
  else if (others.some((o) => o.name.trim().toLowerCase() === nm.toLowerCase())) B('basics', `Another card is already called “${nm}”.`);
  if (dash && RECORD_ONLY.includes(b.type)) B('basics', `A ${TYPES[b.type].name.toLowerCase()} needs one record, so it can’t go on the Dashboard.`);
  const cond = (coll: string, c: CardCond, step: Step) => { if (needsValue(c)) B(step, `Fill in the value of “${condText(coll, c)}”.`); };
  const coll = collectionOf(b.source, b.module);
  if (b.type === 'list' || b.type === 'chart') b.filters.forEach((c) => cond(coll, c, 'data'));
  if (b.type === 'list' && !b.columns.length) B('show', 'Pick at least one column.');
  if (b.type === 'chart' && !b.chart.group) B('show', 'Pick what the chart groups by.');
  if (b.type === 'chart' && b.chart.measure === 'sum' && !b.chart.field) B('show', 'Pick the amount the chart adds up.');
  if (b.type === 'figures') {
    if (!b.metrics.length) B('data', 'Add at least one figure.');
    b.metrics.forEach((m, i) => {
      if (!m.label.trim()) B('data', `Figure ${i + 1} needs a label.`);
      if (m.measure !== 'count' && !m.field) B('data', `“${m.label || `Figure ${i + 1}`}” needs a field to work from.`);
      m.conds.forEach((c) => cond(collectionOf(m.source, b.module), c, 'data'));
    });
  }
  if (b.type === 'alert') {
    if (!b.alert.conds.some((c) => c.field)) B('data', 'Set when the alert shows.');
    b.alert.conds.forEach((c) => cond(collectionOf(b.alert.scope, b.module), c, 'data'));
    if (!b.alert.message.trim()) B('show', 'Write the message the alert shows.');
    const keys = (b.alert.message.match(/\{([\w.]+)\}/g) ?? []).map((x) => x.slice(1, -1));
    for (const k of keys) {
      if (k === 'count' && b.alert.scope !== 'self') continue;
      if (dash) W('show', `{${k}} can’t be filled in on the Dashboard (there is no one record), so it shows as typed. Use {count}.`);
      else if (!fieldsOf(b.module ?? '').some((f) => f.key === k)) W('show', `{${k}} is not a field here, so it shows as typed.`);
    }
  }
  if (b.type === 'fields' && !b.fields.keys.length) B('data', 'Pick the fields to show.');
  if (b.type === 'checklist') { if (!b.items.some((x) => x.field)) B('data', 'Add at least one item.'); b.items.forEach((x) => cond(b.module ?? '', x, 'data')); }
  if (b.type === 'timeline' && !b.timeline.sources.length) B('data', 'Pick at least one kind of event.');
  if (b.type === 'actions' && !b.actions.length) B('actions', 'Add at least one button.');
  b.actions.forEach((a, i) => {
    const n = a.label.trim() || `Button ${i + 1}`;
    if (!a.label.trim()) B('actions', `Button ${i + 1} needs a label.`);
    if (a.kind === 'link' && !/^https:\/\/\S+$/i.test(a.url.trim())) B('actions', `“${n}” needs a link starting with https://.`);
    if (a.kind === 'new' && !a.module) B('actions', `“${n}” needs the form it opens.`);
  });
  if (!b.who.roles.length) B('who', 'Nobody can see it: pick at least one role.');
  if (b.who.branches !== 'all' && !b.who.branches.length) B('who', 'Pick at least one branch, or All branches.');
  if (b.when) cond(b.module ?? '', b.when, 'who');
  // What each role will see: fields hidden from a role are simply left out for them.
  const defs = getAllSync<CustomFieldDef>('customFieldDefs');
  const used: [string, string][] = [];
  if (b.type === 'list') b.columns.forEach((k) => used.push([coll, k]));
  if (b.type === 'fields') b.fields.keys.forEach((k) => used.push([b.module ?? '', k]));
  if (b.type === 'figures') b.metrics.forEach((m) => m.field && used.push([collectionOf(m.source, b.module), m.field]));
  if (b.type === 'chart' && b.chart.measure === 'sum') used.push([coll, b.chart.field]);
  for (const [c, k] of used) {
    if (!k.startsWith('cf.')) continue;
    const d = defs.find((x) => x.module === c && x.key === k.slice(3));
    for (const r of b.who.roles) {
      const a = d?.access?.[r];
      if (a === 'hidden' || a === 'masked') W('who', `${roles.find((x) => x.id === r)?.name ?? r} ${a === 'hidden' ? 'does not see' : 'sees a masked'} ${d!.label}: ${a === 'hidden' ? 'it is left out for them' : 'only the last characters show'}.`);
    }
  }
  if ((b.type === 'list' || b.type === 'chart') && isTwoSteps(b.source)) N('data', 'Reads two steps away from the record: still only records the person may open.');
  if (b.type === 'list' && b.limit >= 10 && b.phone === 'show') W('size', 'Ten rows is long on a phone. Fold it on phones?');
  if (b.type === 'alert' && b.size < 12) N('size', 'Alerts read best across the full width.');
  if (dash) N('review', usedOn.length ? 'On Dashboards already: they show the new version on the next page load.' : 'On no Dashboard yet. After publishing, people add it from + Add card on their Dashboard, if their role may see it.');
  else N('review', usedOn.length ? `On ${usedOn.join(', ')}: they show the new version on the next page load.` : `On no layout yet. After publishing, place it in ${moduleName(b.module ?? '')} › Customise page layout.`);
  return out;
}

/** The card in plain words, for Review. */
export function summary(b: CardBody, roles: { id: string; name: string }[], branches: { id: string; name: string }[]): [string, string][] {
  const L: [string, string][] = [];
  const coll = collectionOf(b.source, b.module);
  const where = (c: string, cs: CardCond[]) => (cs.some((x) => x.field) ? ` where ${cs.filter((x) => x.field).map((x) => condText(c, x)).join(' and ')}` : '');
  L.push(['Goes on', b.place === 'dashboard' ? 'The Dashboard, counting the records in each person’s view.' : `${moduleName(b.module ?? '')} record pages, placed on layouts in Customise page layout.`]);
  if (b.type === 'list') {
    L.push(['Reads', `${sourceName(b.source, b)}${where(coll, b.filters)}, ${b.sort?.field ? `by ${fieldOf(coll, b.sort.field).label.toLowerCase()}, ${b.sort.dir === 'desc' ? 'newest or largest' : 'soonest or smallest'} first` : 'in any order'}, up to ${b.limit}.`]);
    L.push(['Shows', `${b.columns.map((k) => fieldOf(coll, k).label).join(', ') || 'no columns yet'}${b.viewAll ? ', with a link to the full list' : ''}.`]);
  }
  if (b.type === 'figures') L.push(['Shows', `${b.metrics.map((m) => `${m.label || 'Untitled'}: ${m.measure === 'count' ? 'how many' : `${m.measure} of ${fieldOf(collectionOf(m.source, b.module), m.field).label.toLowerCase()}`} in ${sourceName(m.source, b).toLowerCase()}${where(collectionOf(m.source, b.module), m.conds)}`).join('; ')}.`]);
  if (b.type === 'alert') L.push(['Shows when', `${b.alert.scope === 'self' ? where(b.module ?? '', b.alert.conds).replace(/^ where /, '') : `any of ${sourceName(b.alert.scope, b).toLowerCase()}${where(collectionOf(b.alert.scope, b.module), b.alert.conds)}`}.`], ['Says', `“${b.alert.message}”`]);
  if (b.type === 'fields') L.push(['Shows', `${b.fields.keys.map((k) => fieldOf(b.module ?? '', k).label).join(', ')} in ${b.fields.columns} column${b.fields.columns > 1 ? 's' : ''}.`]);
  if (b.type === 'checklist') L.push(['Ticks', `${b.items.filter((x) => x.field).map((x) => x.label || condText(b.module ?? '', x)).join('; ')}.`]);
  if (b.type === 'timeline') L.push(['Shows', `${b.timeline.sources.map((s) => sourceName(s, b).toLowerCase()).join(', ')}, newest ${b.timeline.limit}.`]);
  if (b.type === 'chart') L.push(['Draws', `a ${b.chart.kind} chart of ${b.chart.measure === 'sum' ? fieldOf(coll, b.chart.field).label.toLowerCase() : 'how many'} by ${fieldOf(coll, b.chart.group).label.toLowerCase()}, from ${sourceName(b.source, b).toLowerCase()}${where(coll, b.filters)}.`]);
  if (b.actions.length) L.push(['Buttons', `${b.actions.map((a) => a.label || 'Untitled').join(', ')}.`]);
  const rn = b.who.roles.map((r) => roles.find((x) => x.id === r)?.name ?? r);
  L.push(['Who sees it', `${b.who.roles.length && b.who.roles.length === roles.length ? 'Everyone' : rn.join(', ') || 'Nobody'}${b.who.branches === 'all' ? ', in every branch' : ` in ${b.who.branches.map((x) => branches.find((y) => y.id === x)?.name ?? x).join(', ') || 'no branch'}`}.`]);
  L.push(['When', `${b.place === 'dashboard' ? 'Whenever someone has it on their Dashboard' : b.when?.field ? `Only when ${condText(b.module ?? '', b.when)}` : `On every ${singular(b.module ?? '')}`}${b.type === 'alert' ? ', while its condition is true' : b.hideEmpty ? (b.type === 'checklist' ? ', until everything is done' : ', unless it has nothing to show') : ''}.`]);
  L.push(['Size', `${b.size} of 12 columns; on phones ${({ show: 'in full', collapse: 'folded until tapped', hide: 'not shown' } as const)[b.phone]}.`]);
  return L;
}
