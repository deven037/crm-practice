/**
 * Saved views (Phase 4, design/v3/saved-views.html): what a view is and how it is worked out.
 * A view picks a module's records (by layout and conditions), orders them and says how to show them.
 * It is worked out here, in the browser, from the records this person already has: the server sends only
 * what their role may open, so a view can never show more. The server side is server/src/viewModel.ts.
 */
import { isIn, type ModuleIn, moduleOf, modulesNow } from '../../modules';
import { builtInSetting, opensAs, type OwnModule, ownCoreFields, ownModule } from '../../ownModule';
import { getAllSync } from '../../data/store';
import { fieldsOf, valueOf, show as showValue, daysFrom } from '../cards/cardLogic';
import { formatCurrency } from '../../utils';
import type { OrgUnit, PageLayout, User } from '../../types';

/* ---------- modules ---------- */

/** The modules that have views for this bank, its own included. */
export const viewModules = (): ViewModule[] => modulesNow('views') as ViewModule[];
export type ViewModule = ModuleIn<'views'>;

export interface ModuleMeta {
  name: string; one: string; path: string; title: string;
  /** The page's own look, in words ("table and triage"). */
  look: string;
  cols: string[]; sort: { f: string; dir: Dir };
  /** Has page layouts (Setup › Layouts). */
  layouts: boolean;
}
export type Dir = 'asc' | 'desc';
type Look = Pick<ModuleMeta, 'look' | 'cols' | 'sort'>;
const M = (_key: ViewModule, look: string, cols: string[], f: string, dir: Dir): Look => ({ look, cols, sort: { f, dir } });
const LOOKS: Record<ViewModule, Look> = {
  leads: M('leads', 'table and triage', ['name', 'company', 'status', 'source', 'value', 'ownerId', 'createdAt'], 'createdAt', 'desc'),
  contacts: M('contacts', 'cards and list', ['name', 'email', 'phone', 'accountId', 'createdAt'], 'name', 'asc'),
  accounts: M('accounts', 'map and ledger', ['name', 'industry', 'revenue', 'ownerId', 'createdAt'], 'name', 'asc'),
  deals: M('deals', 'board, list and runway', ['name', 'accountId', 'stage', 'amount', 'closeDate', 'ownerId'], 'closeDate', 'asc'),
  products: M('products', 'cards and list', ['name', 'sku', 'category', 'price', 'active'], 'name', 'asc'),
  tickets: M('tickets', 'queue and team', ['subject', 'contactId', 'priority', 'status', 'ownerId', 'createdAt'], 'createdAt', 'desc'),
  quotes: M('quotes', 'quote list', ['quoteNumber', 'accountId', 'status', 'total', 'validUntil'], 'validUntil', 'asc'),
  campaigns: M('campaigns', 'runway and scores', ['name', 'channel', 'status', 'budget', 'spent', 'startDate'], 'startDate', 'desc'),
  tasks: M('tasks', 'task list', ['title', 'dueDate', 'priority', 'completed', 'ownerId'], 'dueDate', 'asc'),
  activities: M('activities', 'timeline', ['text', 'type', 'when', 'userName'], 'when', 'desc'),
};
/** How a module the bank made starts: the columns and order picked in the builder (step 3 and Module page). */
function ownLook(m: OwnModule): Look {
  const defs = getAllSync<{ key: string; module: string }>('customFieldDefs').filter((d) => d.module === m.id).map((d) => d.key);
  const listed = defs.filter((k) => m.fields[k]?.list), core = ownCoreFields(m).map((f) => f.key);
  const by = m.cfg.sortKey;
  return {
    look: 'key figures, board and list',
    cols: ['name', ...listed.map((k) => `cf.${k}`), ...core.filter((k) => k === 'stage' || k === 'ownerId')],
    sort: by && core.includes(by) ? { f: by, dir: m.cfg.sortDir } : by && defs.includes(by) ? { f: `cf.${by}`, dir: m.cfg.sortDir } : { f: 'createdAt', dir: 'desc' },
  };
}
export const modOf = (key: string): ModuleMeta | undefined => {
  const e = moduleOf(key), own = ownModule(key), look = own ? ownLook(own) : LOOKS[key as ViewModule];
  return e && look ? { name: e.name, one: e.one, path: e.path, title: e.title, ...look, layouts: isIn('fields', key) } : undefined;
};
/** Each module's names and look, as the bank has it now. */
export const MODS: Readonly<Record<ViewModule, ModuleMeta>> = new Proxy({} as Record<ViewModule, ModuleMeta>, { get: (_t, key) => (typeof key === 'string' ? modOf(key) : undefined) });
export const isViewModule = (m: string | null | undefined): m is ViewModule => isIn('views', m);
/** The module a path belongs to (/leads/123 → leads), for keeping unsaved changes until the person leaves it. */
export const moduleOfPath = (path: string): ViewModule | null => viewModules().find((m) => path === MODS[m].path || path.startsWith(`${MODS[m].path}/`)) ?? null;

/** A record's own page, when it has one. */
export const recordLink = (mod: ViewModule, id: string): string | null => (mod === 'activities' ? null : mod === 'tasks' ? `/tasks/${id}/edit` : `${MODS[mod].path}/${id}`);

/* ---------- the view ---------- */

export type Op =
  | 'has' | 'is' | 'starts' | 'empty' | 'filled' | 'in' | 'nin' | 'me' | 'team'
  | 'gte' | 'gt' | 'lte' | 'lt' | 'eq' | 'btw' | 'last' | 'older' | 'next' | 'month' | 'quarter' | 'before' | 'after';
export interface Cond { f: string; op: Op; v: string | string[] }
export type Show = 'page' | 'table' | 'board';
export interface ViewBody {
  mod: ViewModule; name: string; desc: string; layouts: string[]; show: Show; group: string;
  logic: 'all' | 'any' | 'custom'; custom: string; conds: Cond[]; cols: string[];
  sort: { f: string; dir: Dir }; then: { f: string; dir: Dir }; totals: string[];
  share: { mode: 'me' | 'some' | 'all'; roles: string[]; branches: string[]; isDefault: boolean };
}
export interface SavedView extends ViewBody {
  id: string; ownerId: string; ownerName: string; createdAt: string; updatedAt: string;
  /** A standard view: built in, copied but never changed. */
  std?: boolean;
}
export const VIEW_LIMITS = { personal: 30, shared: 50, conds: 20, cols: 20, totals: 10 };
/** What "changed" compares: the parts of a view that decide what the list shows. */
export const LOOK_KEYS = ['layouts', 'show', 'group', 'logic', 'custom', 'conds', 'cols', 'sort', 'then', 'totals'] as const;
export const changed = (a: ViewBody, b: ViewBody) => LOOK_KEYS.some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
export const pickLook = (v: ViewBody) => Object.fromEntries(LOOK_KEYS.map((k) => [k, structuredClone(v[k])])) as Pick<ViewBody, (typeof LOOK_KEYS)[number]>;

export function blankView(mod: ViewModule): ViewBody {
  const m = MODS[mod];
  return {
    mod, name: '', desc: '', layouts: [], show: 'table', group: '', logic: 'all', custom: '', conds: [], cols: [...m.cols],
    sort: { ...m.sort }, then: { f: '', dir: 'asc' }, totals: [], share: { mode: 'me', roles: [], branches: [], isDefault: false },
  };
}

/* ---------- standard views (ids match server/src/viewModel.ts) ---------- */

const STD_AT = '2026-12-14T00:00:00.000Z';
function std(mod: ViewModule, key: string, name: string, desc: string, o: Partial<ViewBody> = {}): SavedView {
  return { ...blankView(mod), show: 'page', id: `std-${mod}-${key}`, name, desc, ownerId: '', ownerName: 'Harbor CRM', createdAt: STD_AT, updatedAt: STD_AT, std: true, ...o };
}
const mine: Cond = { f: 'ownerId', op: 'me', v: '' };
const STANDARD: SavedView[] = [
  std('leads', 'all', 'All leads', 'Every lead you can open.'),
  std('leads', 'mine', 'My leads', 'Leads you own.', { conds: [mine] }),
  std('leads', 'new', 'New this week', 'Leads made in the last 7 days.', { conds: [{ f: 'createdAt', op: 'last', v: '7' }] }),
  std('contacts', 'all', 'All contacts', 'Every contact you can open.'),
  std('contacts', 'new', 'Added this month', 'Contacts added in the last 30 days.', { conds: [{ f: 'createdAt', op: 'last', v: '30' }], sort: { f: 'createdAt', dir: 'desc' } }),
  std('accounts', 'all', 'All accounts', 'Every account you can open.'),
  std('accounts', 'mine', 'My accounts', 'Accounts you own.', { conds: [mine] }),
  std('deals', 'all', 'All deals', 'Every deal you can open.'),
  std('deals', 'mine', 'My deals', 'Deals you own.', { conds: [mine] }),
  std('deals', 'month', 'Closing this month', 'Deals with a close date this month.', { conds: [{ f: 'closeDate', op: 'month', v: '' }] }),
  std('products', 'all', 'All products', 'Every product in the catalogue.'),
  std('products', 'sale', 'On sale', 'Products customers can buy today.', { conds: [{ f: 'active', op: 'in', v: ['Yes'] }] }),
  std('tickets', 'all', 'All tickets', 'Every ticket you can open.'),
  std('tickets', 'mine', 'My tickets', 'Tickets you own.', { conds: [mine] }),
  std('tickets', 'open', 'Still open', 'Tickets not yet resolved or closed.', { conds: [{ f: 'status', op: 'nin', v: ['Resolved', 'Closed'] }] }),
  std('quotes', 'all', 'All quotes', 'Every quote you can open.'),
  std('quotes', 'soon', 'Ending soon', 'Quotes that stop being valid in the next 14 days.', { conds: [{ f: 'validUntil', op: 'next', v: '14' }] }),
  std('campaigns', 'all', 'All campaigns', 'Every campaign.'),
  std('campaigns', 'active', 'Running now', 'Campaigns that are active.', { conds: [{ f: 'status', op: 'in', v: ['Active'] }] }),
  std('tasks', 'all', 'All tasks', 'Every task you can open.'),
  std('tasks', 'mine', 'My tasks', 'Tasks you own.', { conds: [mine] }),
  std('tasks', 'open', 'Not done', 'Tasks still to do.', { conds: [{ f: 'completed', op: 'in', v: ['No'] }] }),
  std('activities', 'all', 'All activity', 'Everything logged that you can see.'),
  std('activities', 'week', 'This week', 'Activity from the last 7 days.', { conds: [{ f: 'when', op: 'last', v: '7' }] }),
];
/** A module's standard views. The bank's own modules get All, My and New this week, opening the way the builder says. */
export function standardViews(mod: string): SavedView[] {
  const own = ownModule(mod);
  if (!own) {
    const list = STANDARD.filter((v) => v.mod === mod), was = builtInSetting(mod), now = moduleOf(mod);
    if (!was || !now || (was.name === now.name && was.one === now.one)) return list;
    // The bank renamed this module: its standard views say the new name.
    const [w, o] = [was.name.toLowerCase(), was.one.toLowerCase()];
    const say = (t: string) => t.replace(new RegExp(`\\b(${w}|${o})\\b`, 'gi'), (x) => {
      const to = x.toLowerCase() === w ? now.name : now.one;
      return x[0] === x[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to.toLowerCase();
    });
    return list.map((v) => ({ ...v, name: say(v.name), desc: say(v.desc) }));
  }
  const key = mod as ViewModule, many = own.name.toLowerCase(), show = opensAs(own);
  const look: Partial<ViewBody> = { show, group: show === 'board' ? 'stage' : '' };
  return [
    std(key, 'all', `All ${many}`, `Every ${own.one.toLowerCase()} you can open.`, look),
    ...(own.cfg.owner === 'none' ? [] : [std(key, 'mine', `My ${many}`, `${own.name} you own.`, { ...look, conds: [mine] })]),
    std(key, 'new', 'New this week', `${own.name} made in the last 7 days.`, { ...look, conds: [{ f: 'createdAt', op: 'last', v: '7' }] }),
  ];
}

/* ---------- fields ---------- */

export type FType = 'text' | 'pick' | 'user' | 'number' | 'money' | 'date' | 'link';
export interface VField {
  key: string; label: string; type: FType; options?: string[];
  /** Layouts the field is on, when it is not on every layout of the module (a layout's own field). */
  layouts?: string[];
}
const typeOf = (key: string, t: string): FType => {
  if (key === 'ownerId') return 'user';
  if (t === 'dropdown' || t === 'multi' || t === 'checkbox') return 'pick';
  if (t === 'currency') return 'money';
  if (t === 'number' || t === 'rollup') return 'number';
  if (t === 'date') return 'date';
  if (t === 'lookup') return 'link';
  return 'text';
};

export function layoutsOf(mod: ViewModule): PageLayout[] {
  if (!MODS[mod].layouts) return [];
  return getAllSync<PageLayout>('pageLayouts').filter((l) => l.module === mod);
}
/** The layout a record was made with; records from before layouts count as the module's default layout. */
export function layoutOfRow(mod: ViewModule, r: Rec): string {
  const named = r.layoutName as string | null | undefined;
  if (named) return named;
  const all = layoutsOf(mod);
  return (all.find((l) => l.isDefault) ?? all[0])?.name ?? '';
}

export function viewFields(mod: ViewModule): VField[] {
  const layouts = layoutsOf(mod);
  const defs = getAllSync<{ id: string; key: string; module: string }>('customFieldDefs').filter((d) => d.module === mod);
  const out: VField[] = fieldsOf(mod).filter((f) => f.type !== 'file').map((f) => {
    const type = typeOf(f.key, f.type);
    const v: VField = { key: f.key, label: f.label, type };
    if (f.type === 'checkbox') v.options = ['Yes', 'No'];
    else if (type === 'pick') v.options = f.options ?? [];
    if (f.key.startsWith('cf.') && layouts.length > 1) {
      const def = defs.find((d) => `cf.${d.key}` === f.key);
      const on = layouts.filter((l) => l.tabs.some((t) => t.fieldKeys.includes(def?.id ?? '') || t.fieldKeys.includes(f.key.slice(3))));
      if (on.length && on.length < layouts.length) v.layouts = on.map((l) => l.name);
    }
    return v;
  });
  if (layouts.length) out.push({ key: 'layoutName', label: 'Layout', type: 'pick', options: layouts.map((l) => l.name) });
  return out;
}
export const fieldIn = (fields: VField[], key: string) => fields.find((f) => f.key === key);
export const fieldLabel = (fields: VField[], key: string) => fieldIn(fields, key)?.label ?? 'Field removed';

/* ---------- people ---------- */

export interface Me { id: string; role: string; roleId?: string; branchId?: string | null; teamId?: string | null }
export const roleIdOf = (u: Pick<Me, 'role' | 'roleId'>) => u.roleId ?? `role-${u.role}`;

/** "My team": me, the people in a team I share, and everyone under a region, branch or team I manage. */
export function teamOf(me: Me): string[] {
  const users = getAllSync<User & { teamId?: string | null }>('users');
  const units = getAllSync<OrgUnit>('orgUnits');
  const led = new Set(units.filter((u) => u.managerId === me.id).map((u) => u.id));
  let grew = true;
  while (grew) {
    grew = false;
    for (const u of units) if (u.parentId && led.has(u.parentId) && !led.has(u.id)) { led.add(u.id); grew = true; }
  }
  const teamId = me.teamId ?? users.find((u) => u.id === me.id)?.teamId ?? null;
  const out = new Set([me.id]);
  for (const u of users) {
    if ((teamId && u.teamId === teamId) || (u.teamId && led.has(u.teamId)) || (u.branchId && led.has(u.branchId))) out.add(u.id);
  }
  return [...out];
}

/* ---------- conditions ---------- */

export type Rec = Record<string, unknown> & { id: string };
export const OPS: Record<FType, [Op, string][]> = {
  text: [['has', 'contains'], ['is', 'is'], ['starts', 'starts with'], ['empty', 'is empty'], ['filled', 'is not empty']],
  link: [['has', 'contains'], ['is', 'is'], ['empty', 'is empty'], ['filled', 'is not empty']],
  pick: [['in', 'is any of'], ['nin', 'is none of'], ['empty', 'is empty'], ['filled', 'is not empty']],
  user: [['me', 'is me'], ['team', 'is in my team'], ['in', 'is any of'], ['empty', 'is empty']],
  number: [['gte', 'is at least'], ['gt', 'is more than'], ['lte', 'is at most'], ['lt', 'is less than'], ['eq', 'equals'], ['btw', 'is between'], ['empty', 'is empty']],
  money: [['gte', 'is at least'], ['gt', 'is more than'], ['lte', 'is at most'], ['lt', 'is less than'], ['eq', 'equals'], ['btw', 'is between'], ['empty', 'is empty']],
  date: [['last', 'is in the last'], ['older', 'is more than'], ['next', 'is in the next'], ['month', 'is this month'], ['quarter', 'is this quarter'], ['before', 'is before'], ['after', 'is after'], ['empty', 'is empty']],
};
export const NO_VALUE: Op[] = ['empty', 'filled', 'me', 'team', 'month', 'quarter'];
export const LIST_OPS: Op[] = ['in', 'nin'];
export const DAY_OPS: Op[] = ['last', 'older', 'next'];
export const opsFor = (f: VField | undefined) => OPS[f?.type ?? 'text'];
/** A fresh value when the field or operator changes. */
export function valueFor(op: Op): Cond['v'] {
  if (LIST_OPS.includes(op) || op === 'btw') return op === 'btw' ? ['', ''] : [];
  return DAY_OPS.includes(op) ? '7' : '';
}
export function newCond(fields: VField[], key?: string): Cond {
  const f = (key ? fieldIn(fields, key) : undefined) ?? fields.find((x) => x.type === 'pick' && x.key !== 'layoutName') ?? fields[0];
  const op = opsFor(f)[0][0];
  return { f: f?.key ?? '', op, v: f?.type === 'user' && op === 'in' ? [] : valueFor(op) };
}
export const needsValue = (c: Cond) => !NO_VALUE.includes(c.op) && (Array.isArray(c.v) ? !c.v.length || (c.op === 'btw' && c.v.some((x) => !String(x).trim())) : !String(c.v).trim());

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
/** The value a condition compares: picklists as their words, people as ids, links as the name shown. */
export function cellValue(mod: ViewModule, f: VField | undefined, r: Rec, key: string): unknown {
  if (key === 'layoutName') return layoutOfRow(mod, r);
  const v = valueOf(r, key);
  if (!f) return v;
  if (f.options?.[0] === 'Yes' && f.options[1] === 'No' && f.options.length === 2) return v === true || v === 'true' || v === 'Yes' ? 'Yes' : v === undefined || v === null || v === '' ? '' : 'No';
  if (f.type === 'link') return isEmpty(v) ? '' : showValue(mod, key, r);
  return v;
}
const num = (v: unknown) => (typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.-]/g, '')));
const day = (s: string) => { const d = new Date(s); d.setHours(0, 0, 0, 0); return d.getTime(); };

export interface Ctx { me: Me; team: string[] }
export function testCond(mod: ViewModule, fields: VField[], c: Cond, r: Rec, ctx: Ctx): boolean {
  const f = fieldIn(fields, c.f);
  if (!f) return true; // a removed field no longer narrows the list
  if (needsValue(c)) return true; // nor does a condition still waiting for its value
  const v = cellValue(mod, f, r, c.f);
  const vals = Array.isArray(c.v) ? c.v : [c.v];
  const text = (Array.isArray(v) ? v.join(', ') : String(v ?? '')).toLowerCase();
  const want = String(Array.isArray(c.v) ? c.v[0] ?? '' : c.v).trim().toLowerCase();
  switch (c.op) {
    case 'empty': return isEmpty(v);
    case 'filled': return !isEmpty(v);
    case 'has': return text.includes(want);
    case 'is': return text === want;
    case 'starts': return text.startsWith(want);
    case 'in': case 'nin': {
      const have = (Array.isArray(v) ? v : [v]).map((x) => String(x ?? '').toLowerCase());
      const hit = vals.some((x) => have.includes(String(x).toLowerCase()));
      return c.op === 'in' ? hit : !hit;
    }
    case 'me': return v === ctx.me.id;
    case 'team': return typeof v === 'string' && ctx.team.includes(v);
    case 'gte': case 'gt': case 'lte': case 'lt': case 'eq': case 'btw': {
      if (isEmpty(v)) return false;
      const n = num(v); const a = num(vals[0]); const b = num(vals[1]);
      if (isNaN(n)) return false;
      return c.op === 'gte' ? n >= a : c.op === 'gt' ? n > a : c.op === 'lte' ? n <= a : c.op === 'lt' ? n < a : c.op === 'eq' ? n === a : n >= Math.min(a, b) && n <= Math.max(a, b);
    }
    case 'last': case 'older': case 'next': {
      if (isEmpty(v)) return false;
      const d = daysFrom(v); const k = Number(want || 0);
      if (isNaN(d)) return false;
      return c.op === 'last' ? d <= 0 && d >= -k : c.op === 'older' ? d < -k : d >= 0 && d <= k;
    }
    case 'month': case 'quarter': {
      if (isEmpty(v)) return false;
      const t = new Date(String(v)); const n = new Date();
      if (isNaN(t.getTime())) return false;
      return t.getFullYear() === n.getFullYear() && (c.op === 'month' ? t.getMonth() === n.getMonth() : Math.floor(t.getMonth() / 3) === Math.floor(n.getMonth() / 3));
    }
    case 'before': case 'after': {
      if (isEmpty(v) || !want) return false;
      const t = day(String(v)); const w = day(want);
      if (isNaN(t) || isNaN(w)) return false;
      return c.op === 'before' ? t < w : t > w;
    }
  }
  return true;
}

/* ---------- custom logic: "1 AND (2 OR 3)" ---------- */

export type Node = { t: 'n'; k: number } | { t: 'and' | 'or'; a: Node; b: Node } | { t: 'not'; a: Node };
export function parseLogic(text: string, n: number): { node: Node } | { error: string } {
  const toks = text.toUpperCase().match(/\d+|AND|OR|NOT|\(|\)|\S/g) ?? [];
  if (!toks.length) return { error: 'Write how the conditions combine, for example 1 AND (2 OR 3).' };
  let i = 0;
  const fail = (m: string): never => { throw new Error(m); };
  const atom = (): Node => {
    const t = toks[i];
    if (t === undefined) return fail('The logic ends too early.');
    if (t === 'NOT') { i++; return { t: 'not', a: atom() }; }
    if (t === '(') { i++; const x = or(); if (toks[i] !== ')') fail('A bracket is not closed.'); i++; return x; }
    if (/^\d+$/.test(t)) { const k = Number(t); if (k < 1 || k > n) fail(`There is no condition ${k}.`); i++; return { t: 'n', k }; }
    return fail(`“${t}” is not expected here.`);
  };
  const and = (): Node => { let x = atom(); while (toks[i] === 'AND') { i++; x = { t: 'and', a: x, b: atom() }; } return x; };
  const or = (): Node => { let x = and(); while (toks[i] === 'OR') { i++; x = { t: 'or', a: x, b: and() }; } return x; };
  try {
    const node = or();
    if (i < toks.length) fail(toks[i] === ')' ? 'There is a closing bracket with no opening one.' : `“${toks[i]}” is not expected here. Join conditions with AND or OR.`);
    return { node };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
const run = (x: Node, hit: (k: number) => boolean): boolean =>
  x.t === 'n' ? hit(x.k) : x.t === 'not' ? !run(x.a, hit) : x.t === 'and' ? run(x.a, hit) && run(x.b, hit) : run(x.a, hit) || run(x.b, hit);
const used = (x: Node, out = new Set<number>()): Set<number> => { if (x.t === 'n') out.add(x.k); else { used(x.a, out); if ('b' in x) used(x.b, out); } return out; };

/* ---------- working a view out ---------- */

export function matcher(v: ViewBody, fields: VField[], ctx: Ctx): (r: Rec) => boolean {
  const layoutOk = (r: Rec) => !v.layouts.length || !MODS[v.mod].layouts || v.layouts.includes(layoutOfRow(v.mod, r));
  const tests = v.conds.map((c) => (r: Rec) => testCond(v.mod, fields, c, r, ctx));
  if (!tests.length) return layoutOk;
  if (v.logic === 'any') return (r) => layoutOk(r) && tests.some((t) => t(r));
  if (v.logic === 'custom') {
    const p = parseLogic(v.custom, tests.length);
    // Logic that does not read yet falls back to all conditions, so the list never empties by mistake.
    if ('node' in p) return (r) => layoutOk(r) && run(p.node, (k) => tests[k - 1](r));
  }
  return (r) => layoutOk(r) && tests.every((t) => t(r));
}

function compare(mod: ViewModule, f: VField | undefined, key: string, a: Rec, b: Rec): number {
  const x = cellValue(mod, f, a, key); const y = cellValue(mod, f, b, key);
  if (isEmpty(x) && isEmpty(y)) return 0;
  if (isEmpty(x)) return 1;
  if (isEmpty(y)) return -1;
  if (f?.type === 'user') return userName(String(x)).localeCompare(userName(String(y)));
  if (f?.type === 'number' || f?.type === 'money' || (typeof x === 'number' && typeof y === 'number')) return num(x) - num(y);
  if (f?.type === 'date') return new Date(String(x)).getTime() - new Date(String(y)).getTime();
  if (f?.type === 'pick' && f.options?.length) {
    const i = f.options.indexOf(String(x)); const j = f.options.indexOf(String(y));
    if (i >= 0 && j >= 0) return i - j;
  }
  return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
}
export function sortRows(v: Pick<ViewBody, 'mod' | 'sort' | 'then'>, fields: VField[], rows: Rec[]): Rec[] {
  const keys = [v.sort, v.then].filter((s) => s.f);
  if (!keys.length) return rows;
  return [...rows].sort((a, b) => {
    for (const s of keys) {
      const c = compare(v.mod, fieldIn(fields, s.f), s.f, a, b);
      // Empty values stay last whichever way the sort goes.
      const ea = isEmpty(cellValue(v.mod, fieldIn(fields, s.f), a, s.f)); const eb = isEmpty(cellValue(v.mod, fieldIn(fields, s.f), b, s.f));
      if (c !== 0) return ea !== eb ? c : s.dir === 'asc' ? c : -c;
    }
    return 0;
  });
}
export function applyView<T extends { id: string }>(v: ViewBody, fields: VField[], rows: T[], ctx: Ctx): T[] {
  const ok = matcher(v, fields, ctx);
  return sortRows(v, fields, (rows as unknown as Rec[]).filter(ok)) as unknown as T[];
}

/* ---------- showing values, groups and totals ---------- */

export function userName(id: string): string {
  return getAllSync<User>('users').find((u) => u.id === id)?.name ?? (id ? 'Someone else' : '');
}
export function cellText(mod: ViewModule, fields: VField[], key: string, r: Rec): string {
  if (key === 'layoutName') return layoutOfRow(mod, r) || '—';
  if (!fieldIn(fields, key)) return '—';
  if (key === 'ownerId') { const v = r.ownerId as string | undefined; return v ? userName(v) : '—'; }
  return showValue(mod, key, r);
}
export const groupable = (f: VField | undefined) => !!f && (f.type === 'pick' || f.type === 'user');
export interface Group { key: string; label: string; rows: Rec[]; sums: Record<string, number> }
export function sums(mod: ViewModule, fields: VField[], keys: string[], rows: Rec[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of keys) out[k] = rows.reduce((s, r) => { const n = num(cellValue(mod, fieldIn(fields, k), r, k)); return isNaN(n) ? s : s + n; }, 0);
  return out;
}
export function groupRows(v: ViewBody, fields: VField[], rows: Rec[], key = v.group): Group[] {
  const f = fieldIn(fields, key);
  if (!groupable(f)) return [];
  const by = new Map<string, Rec[]>();
  for (const r of rows) {
    const raw = cellValue(v.mod, f, r, key);
    const ks = Array.isArray(raw) && raw.length ? raw.map(String) : [isEmpty(raw) ? '' : String(raw)];
    for (const k of ks) by.set(k, [...(by.get(k) ?? []), r]);
  }
  const order = f!.type === 'pick' ? [...(f!.options ?? []), ...[...by.keys()].filter((k) => !(f!.options ?? []).includes(k))] : [...by.keys()].sort((a, b) => userName(a).localeCompare(userName(b)));
  const keys = order.filter((k, i) => order.indexOf(k) === i && (by.has(k) || (f!.type === 'pick' && k)));
  if (by.has('') && !keys.includes('')) keys.push('');
  return keys.map((k) => {
    const rs = by.get(k) ?? [];
    return { key: k, label: k === '' ? `No ${f!.label.toLowerCase()}` : f!.type === 'user' ? userName(k) : k, rows: rs, sums: sums(v.mod, fields, v.totals, rs) };
  });
}
export const numeric = (f: VField | undefined) => !!f && (f.type === 'number' || f.type === 'money');
export function sumText(f: VField | undefined, n: number): string {
  if (f?.type === 'money') return formatCurrency(n);
  return Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/* ---------- words ---------- */

const fmtDay = (s: string) => { const d = new Date(s); return isNaN(d.getTime()) ? s : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
export function valueWords(f: VField | undefined, c: Cond): string {
  const vals = Array.isArray(c.v) ? c.v : [c.v];
  if (NO_VALUE.includes(c.op)) return '';
  if (c.op === 'btw') return `${vals[0] || '…'} and ${vals[1] || '…'}`;
  if (DAY_OPS.includes(c.op)) return `${vals[0] || '…'} days${c.op === 'older' ? ' ago' : ''}`;
  if (c.op === 'before' || c.op === 'after') return vals[0] ? fmtDay(String(vals[0])) : '…';
  if (f?.type === 'user') return vals.length ? vals.map((x) => userName(String(x))).join(', ') : '…';
  return vals.filter((x) => String(x).trim()).join(', ') || '…';
}
export function condText(fields: VField[], c: Cond): string {
  const f = fieldIn(fields, c.f);
  if (!f) return 'Field removed';
  const op = (opsFor(f).find((o) => o[0] === c.op) ?? [c.op, c.op])[1];
  const val = valueWords(f, c);
  return `${f.label} ${op}${val ? ` ${val}` : ''}`;
}
export const showName = (v: Pick<ViewBody, 'mod' | 'show'>) => (v.show === 'page' ? `${MODS[v.mod].name} page` : v.show === 'table' ? 'Table' : 'Board');
export function logicWords(v: ViewBody): string {
  if (v.conds.length < 2) return '';
  return v.logic === 'all' ? 'Match all' : v.logic === 'any' ? 'Match any' : v.custom.toUpperCase();
}

/* ---------- checks before saving ---------- */

export interface Checks { errors: string[]; warnings: string[] }
export function viewChecks(d: ViewBody, fields: VField[], o: { selfId: string | null; mine: SavedView[]; canShare: boolean; canShareAll: boolean }): Checks {
  const errors: string[] = []; const warnings: string[] = [];
  const name = d.name.trim();
  if (!name) errors.push('Give the view a name.');
  else if (o.mine.some((v) => v.id !== o.selfId && v.mod === d.mod && v.name.trim().toLowerCase() === name.toLowerCase())) errors.push(`You already have a view called “${name}” here.`);
  d.conds.forEach((c, i) => {
    if (!fieldIn(fields, c.f)) warnings.push(`Condition ${i + 1}: its field was removed, so it is left out. Remove the condition.`);
    else if (needsValue(c)) errors.push(c.op === 'btw' ? `Condition ${i + 1} needs both ends of the range.` : `Condition ${i + 1} needs a value.`);
  });
  if (d.logic === 'custom' && d.conds.length) {
    const p = parseLogic(d.custom, d.conds.length);
    if ('error' in p) errors.push(`Logic: ${p.error}`);
    else {
      const u = used(p.node);
      const left = d.conds.map((_, i) => i + 1).filter((k) => !u.has(k));
      if (left.length) warnings.push(`Condition${left.length > 1 ? 's' : ''} ${left.join(', ')} ${left.length > 1 ? 'are' : 'is'} not in the logic, so ${left.length > 1 ? 'they do' : 'it does'} nothing.`);
    }
  }
  if (d.show === 'table' && !d.cols.length) errors.push('Pick at least one column.');
  if (d.show === 'board' && !groupable(fieldIn(fields, d.group))) errors.push('Pick the field the board’s columns come from.');
  if (d.share.mode === 'some' && !d.share.roles.length) errors.push('Pick at least one role to share with.');
  if (d.share.mode === 'some' && !o.canShare) errors.push('Your role can keep views only for yourself.');
  if (d.share.mode === 'all' && !o.canShareAll) errors.push('Only admins can share a view with the whole bank.');
  // Fields that only some layouts have.
  const seen = new Set<string>();
  for (const k of [...d.conds.map((c) => c.f), ...d.cols, d.sort.f, d.group]) {
    const f = fieldIn(fields, k);
    if (!f?.layouts || seen.has(k)) continue;
    seen.add(k);
    const outside = d.layouts.length ? d.layouts.filter((l) => !f.layouts!.includes(l)) : ['others'];
    if (outside.length) warnings.push(`${f.label} is only on the ${f.layouts.join(', ')} layout${f.layouts.length > 1 ? 's' : ''}; ${d.layouts.length ? outside.join(', ') : 'other'} records leave it blank.`);
  }
  for (const k of d.cols) if (!fieldIn(fields, k)) { warnings.push('A column’s field was removed. Take the column off.'); break; }
  return { errors, warnings };
}

/** The view the module opens on, in order: this session's last view, my default, a default shared with me, the first standard view. */
export function startView(list: SavedView[], o: { last?: string; mine?: string; meId: string }): SavedView {
  return list.find((v) => v.id === o.last) ?? list.find((v) => v.id === o.mine)
    ?? [...list].filter((v) => !v.std && v.ownerId !== o.meId && v.share.mode !== 'me' && v.share.isDefault).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
    ?? list.find((v) => v.std) ?? list[0];
}

/** The first field a board can make columns from (a picklist, else the owner). */
export const firstGroupField = (fields: VField[]) => (fields.find((f) => f.type === 'pick' && f.key !== 'layoutName') ?? fields.find(groupable))?.key ?? '';
/** Only what the server keeps for a view. */
export function toBody(v: ViewBody): ViewBody {
  const { mod, name, desc, layouts, show, group, logic, custom, conds, cols, sort, then, totals, share } = v;
  return structuredClone({ mod, name, desc, layouts, show, group, logic, custom, conds, cols, sort, then, totals, share });
}
