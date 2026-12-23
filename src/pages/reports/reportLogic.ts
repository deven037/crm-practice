/**
 * Reports in the browser (design/v3/reports.html): how a report reads, which choices fit together and how its
 * numbers are written. The totals themselves are worked out on the server (server/src/reportEngine.ts), so a
 * person only ever receives figures from records and fields their role may see.
 */
import { getAllSync } from '../../data/store';
import type { OrgUnit, StatusCodeSet, User } from '../../types';
import { bankDate, bankMoney, bankMoneyShort, num } from '../../bankFormat';
import { stageKind } from '../deals/dealLogic';
import { MODS, Cond, ViewBody, ViewModule, blankView, fieldIn, viewFields } from '../views/viewLogic';

/* ---------- shapes (server/src/types.ts and reportModel.ts; keep in step) ---------- */

export type ReportModule = 'leads' | 'contacts' | 'accounts' | 'deals' | 'products' | 'tickets' | 'campaigns' | 'quotes';
export type By = 'month' | 'quarter' | 'fy';
export type Period = 'all' | 'month' | 'quarter' | 'fy' | 'lastfy' | 'd90';
export type ShowAs = 'bar' | 'column' | 'line' | 'donut' | 'table';
export type FigureOp = 'count' | 'clink' | 'sum' | 'avg' | 'min' | 'max' | 'rate';
export type CondOp = 'in' | 'nin' | 'me' | 'has' | 'gte' | 'lte' | 'period' | 'empty' | 'filled';
export interface RCond { f: string; op: CondOp; v: string | string[] }
export interface Figure { op: FigureOp; f: string; v: string }
export interface ReportBody {
  name: string; desc: string; mod: ReportModule; link: string; also: boolean; conds: RCond[];
  dateF: string; period: Period; cmp: boolean; row: string; rowBy: By; col: string; colBy: By;
  ms: Figure[]; sort: 'order' | 'big'; top: number; show: ShowAs;
  share: { mode: 'me' | 'some' | 'all'; roles: string[]; branches: string[] };
}
export interface Report extends ReportBody { id: string; ownerId: string; ownerName: string; ready?: boolean; createdAt: string; updatedAt: string }

export type FieldType = 'text' | 'pick' | 'multi' | 'user' | 'branch' | 'ref' | 'number' | 'money' | 'hours' | 'date';
export interface Field { key: string; label: string; type: FieldType; options?: string[]; target?: string; ahead?: boolean }
export interface ModuleInfo { key: ReportModule; canExport: boolean; links: { key: string; module: ReportModule; kind: 'one' | 'many' }[]; fields: Field[] }

export type Change = number | 'new' | null;
export interface Result {
  range: { a: string; b: string } | null;
  compared: { a: string; b: string; pa: string; pb: string } | null;
  count: number; groups: number; moreCols: number;
  cols: { key: string; label: string; v: number | null }[];
  rows: { key: string; label: string; n: number; v: (number | null)[]; chg?: Change; cells?: (number | null)[] }[];
  total: (number | null)[]; chg: Change[] | null;
}
export interface Behind { total: number; columns: { key: string; label: string; type: FieldType }[]; rows: { id: string; name: string; cells: unknown[] }[] }

export const LIMITS = { conds: 10, figures: 4 };
export const PERIODS: [Period, string][] = [['all', 'All time'], ['month', 'This month'], ['quarter', 'This quarter'], ['fy', 'This financial year'], ['lastfy', 'Last financial year'], ['d90', 'Last 90 days']];
export const periodName = (p: string) => PERIODS.find(([k]) => k === p)?.[1] ?? 'All time';
/** Finished periods and All time have nothing part-finished to compare with. */
export const canCompare = (p: Period) => ['month', 'quarter', 'fy', 'd90'].includes(p);
export const BYS: [By, string][] = [['month', 'month'], ['quarter', 'quarter'], ['fy', 'financial year']];
export const byName = (b: By) => BYS.find(([k]) => k === b)![1];
export const TYPES: [ShowAs, string][] = [['bar', 'Bars'], ['column', 'Columns'], ['line', 'Line'], ['donut', 'Donut'], ['table', 'Table only']];

/* ---------- fields ---------- */

export const infoOf = (modules: ModuleInfo[], mod: string) => modules.find((m) => m.key === mod);
export const modName = (mod: string) => MODS[mod as ViewModule]?.name ?? mod;
export const modOne = (mod: string) => MODS[mod as ViewModule]?.one ?? 'record';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Every field a report may use: its module's, then the linked module's as x.<key>, named "Account · Industry". */
export function fieldsOf(modules: ModuleInfo[], r: Pick<ReportBody, 'mod' | 'link'>): Field[] {
  const m = infoOf(modules, r.mod);
  if (!m) return [];
  const link = m.links.find((l) => l.key === r.link);
  const other = link && infoOf(modules, link.module);
  return [...m.fields, ...(other ? other.fields.map((f) => ({ ...f, key: `x.${f.key}`, label: `${cap(modOne(other.key))} · ${f.label}` })) : [])];
}
export const fieldBy = (fields: Field[], key: string) => fields.find((f) => f.key === key);
export const isNumber = (f: Field | undefined) => !!f && ['number', 'money', 'hours'].includes(f.type);
export const isGroup = (f: Field | undefined) => !!f && ['pick', 'user', 'branch', 'ref', 'date'].includes(f.type);
export function optionsOf(f: Field): [string, string][] {
  if (f.type === 'user') return getAllSync<User>('users').filter((u) => u.active !== false).map((u) => [u.id, u.name]);
  if (f.type === 'branch') return getAllSync<OrgUnit>('orgUnits').filter((u) => u.kind === 'branch').map((u) => [u.id, u.name]);
  return (f.options ?? []).map((o) => [o, o]);
}

export const COND_OPS: Record<FieldType, [CondOp, string][]> = {
  text: [['has', 'contains'], ['filled', 'is filled in'], ['empty', 'is empty']],
  pick: [['in', 'is any of'], ['nin', 'is not'], ['filled', 'is filled in'], ['empty', 'is empty']],
  multi: [['in', 'has any of'], ['nin', 'has none of'], ['filled', 'is filled in'], ['empty', 'is empty']],
  user: [['in', 'is any of'], ['nin', 'is not'], ['me', 'is whoever is looking'], ['filled', 'is filled in'], ['empty', 'is empty']],
  branch: [['in', 'is any of'], ['nin', 'is not'], ['filled', 'is filled in'], ['empty', 'is empty']],
  ref: [['filled', 'is filled in'], ['empty', 'is empty']],
  number: [['gte', 'is at least'], ['lte', 'is at most'], ['filled', 'is filled in'], ['empty', 'is empty']],
  money: [['gte', 'is at least'], ['lte', 'is at most'], ['filled', 'is filled in'], ['empty', 'is empty']],
  hours: [['gte', 'is at least'], ['lte', 'is at most'], ['filled', 'is filled in'], ['empty', 'is empty']],
  date: [['period', 'is in'], ['filled', 'is filled in'], ['empty', 'is empty']],
};
const NO_VALUE: CondOp[] = ['me', 'empty', 'filled'];
export const needsValue = (c: RCond) => !NO_VALUE.includes(c.op) && (Array.isArray(c.v) ? !c.v.length : !c.v.trim() || (['gte', 'lte'].includes(c.op) && !Number.isFinite(Number(c.v))));
export const valueFor = (op: CondOp): RCond['v'] => (op === 'in' || op === 'nin' ? [] : op === 'period' ? 'fy' : '');
export function newCond(fields: Field[], key: string): RCond {
  const op = COND_OPS[fieldBy(fields, key)?.type ?? 'text'][0][0];
  return { f: key, op, v: valueFor(op) };
}
export function condText(fields: Field[], c: RCond): string {
  const f = fieldBy(fields, c.f);
  if (!f) return 'A field you cannot see';
  const words = COND_OPS[f.type].find(([k]) => k === c.op)?.[1] ?? c.op;
  if (c.op === 'me') return `${f.label} is you`;
  if (NO_VALUE.includes(c.op)) return `${f.label} ${words}`;
  if (c.op === 'period') return `${f.label}: ${periodName(String(c.v)).toLowerCase()}`;
  if (Array.isArray(c.v)) { const o = new Map(optionsOf(f)); return `${f.label} ${c.op === 'nin' ? 'is not' : 'is'} ${c.v.map((x) => o.get(x) ?? x).join(' or ') || '…'}`; }
  return `${f.label} ${words} ${f.type === 'money' && c.v ? bankMoney(Number(c.v)) : c.v || '…'}`;
}

/* ---------- figures ---------- */

export const AGG: [FigureOp, string][] = [['sum', 'Total'], ['avg', 'Average'], ['min', 'Lowest'], ['max', 'Highest']];
export const isAgg = (op: FigureOp) => AGG.some(([k]) => k === op);
export const linkModule = (modules: ModuleInfo[], r: Pick<ReportBody, 'mod' | 'link'>) => infoOf(modules, r.mod)?.links.find((l) => l.key === r.link);
export function figureName(m: Figure, r: ReportBody, modules: ModuleInfo[]): string {
  if (m.op === 'count') return `Number of ${modName(r.mod).toLowerCase()}`;
  if (m.op === 'clink') return `Number of ${modName(linkModule(modules, r)?.module ?? 'linked').toLowerCase()}`;
  const f = fieldBy(fieldsOf(modules, r), m.f);
  if (m.op === 'rate') return `% ${(m.v || '…').toLowerCase()}`;
  return `${AGG.find(([k]) => k === m.op)![1]} ${(f?.label ?? 'of a field').replace(' · ', ' ').toLowerCase()}`;
}
/** A figure as people read it: ₹2.4L in a chart, the full amount when asked. */
export function figureText(m: Figure, v: number | null | undefined, fields: Field[], full = false): string {
  if (v === null || v === undefined) return '–';
  if (m.op === 'rate') return `${num(v, v > 0 && v < 10 ? 1 : 0)}%`;
  const type = m.op === 'count' || m.op === 'clink' ? 'count' : fieldBy(fields, m.f)?.type;
  if (type === 'money') return full ? bankMoney(v) : bankMoneyShort(v);
  if (type === 'hours') return `${num(v, v < 10 ? 1 : 0)} h`;
  return num(v, type === 'count' ? 0 : 1);
}
/** "▲ 12%", or points for a percentage. */
export function changeText(m: Figure, c: Change): { text: string; tone: 'up' | 'down' | 'same' } | null {
  if (c === null) return null;
  if (c === 'new') return { text: 'new', tone: 'same' };
  const n = Math.round(c);
  const unit = m.op === 'rate' ? (Math.abs(n) === 1 ? ' pt' : ' pts') : '%';
  return { text: `${n > 0 ? '▲ ' : n < 0 ? '▼ ' : ''}${num(Math.abs(n), 0)}${unit}`, tone: n > 0 ? 'up' : n < 0 ? 'down' : 'same' };
}
export const addsUp = (m: Figure) => ['sum', 'count', 'clink'].includes(m.op);

/* ---------- a report that holds together ---------- */

export function blankReport(modules: ModuleInfo[], mod: ReportModule): ReportBody {
  const r: ReportBody = {
    name: '', desc: '', mod, link: '', also: false, conds: [], dateF: 'createdAt',
    // Products, accounts and contacts are looked at as a whole; deals, leads and tickets by the year.
    period: ['products', 'accounts', 'contacts'].includes(mod) ? 'all' : 'fy', cmp: false, row: '', rowBy: 'month', col: '', colBy: 'month',
    ms: [{ op: 'count', f: '', v: '' }], sort: 'order', top: 0, show: 'bar', share: { mode: 'me', roles: [], branches: [] },
  };
  r.row = fieldsOf(modules, r).find((f) => f.type === 'pick')?.key ?? fieldsOf(modules, r).find(isGroup)?.key ?? '';
  return tidy(r, modules);
}
/** Why a chart type does not fit, or '' when it does. */
export function typeOff(r: ReportBody, k: ShowAs, fields: Field[]): string {
  if (k === 'table') return '';
  if (!r.row) return 'Needs a group';
  if (k === 'line' && fieldBy(fields, r.row)?.type !== 'date') return 'Needs a date group';
  if (k === 'donut' && (r.col || !addsUp(r.ms[0]))) return 'Needs one group and a figure that adds up';
  return '';
}
/** Keeps a report valid after its module, link, groups or figures change. */
export function tidy(from: ReportBody, modules: ModuleInfo[]): ReportBody {
  const r = structuredClone(from);
  const link = linkModule(modules, r);
  if (!link) r.link = '';
  if (link?.kind !== 'many') r.also = false;
  const F = fieldsOf(modules, r);
  if (!isGroup(fieldBy(F, r.row))) r.row = '';
  if (!r.row || r.col === r.row || !isGroup(fieldBy(F, r.col))) r.col = '';
  if (fieldBy(F, r.dateF)?.type !== 'date') r.dateF = F.find((f) => f.key === 'createdAt')?.key ?? F.find((f) => f.type === 'date')?.key ?? '';
  r.conds = r.conds.filter((c) => fieldBy(F, c.f));
  const nums = F.filter(isNumber); const picks = F.filter((f) => f.type === 'pick');
  r.ms = r.ms.filter((m) => m.op !== 'clink' || link?.kind === 'many').map((m) => {
    if (isAgg(m.op)) return isNumber(fieldBy(F, m.f)) ? { ...m, v: '' } : nums.length ? { op: m.op, f: nums[0].key, v: '' } : { op: 'count' as const, f: '', v: '' };
    if (m.op === 'rate') { const f = fieldBy(F, m.f)?.type === 'pick' ? fieldBy(F, m.f)! : picks[0]; return { op: m.op, f: f?.key ?? '', v: f?.options?.includes(m.v) ? m.v : '' }; }
    return { op: m.op, f: '', v: '' };
  });
  if (!r.ms.length) r.ms = [{ op: 'count', f: '', v: '' }];
  if (!canCompare(r.period)) r.cmp = false;
  if (typeOff(r, r.show, F)) r.show = r.row ? 'bar' : 'table';
  return r;
}
/** What the preview can already show: filters and percentages still waiting for a value are left out. */
export function previewOf(r: ReportBody): ReportBody {
  const ms = r.ms.filter((m) => m.op !== 'rate' || m.v);
  return { ...r, name: 'Preview', desc: '', show: 'table', share: { mode: 'me', roles: [], branches: [] }, conds: r.conds.filter((c) => !needsValue(c)), ms: ms.length ? ms : [{ op: 'count', f: '', v: '' }] };
}
export function problems(r: ReportBody, modules: ModuleInfo[], o: { selfId: string | null; mine: Report[] }): string[] {
  const p: string[] = [];
  const F = fieldsOf(modules, r);
  const name = r.name.trim().toLowerCase();
  if (!name) p.push('Give the report a name.');
  else if (o.mine.some((x) => x.id !== o.selfId && x.name.trim().toLowerCase() === name)) p.push('You already have a report with this name.');
  r.conds.forEach((c, i) => { if (needsValue(c)) p.push(`Filter ${i + 1}: choose a value for ${fieldBy(F, c.f)?.label ?? 'the field'}.`); });
  r.ms.forEach((m, i) => { if (m.op === 'rate' && !m.v) p.push(`Figure ${i + 1}: choose the value the percentage counts.`); });
  if (r.share.mode === 'some' && !r.share.roles.length) p.push('Pick at least one role to share with.');
  return p;
}
export const toBody = (r: ReportBody): ReportBody => ({
  name: r.name.trim(), desc: r.desc.trim(), mod: r.mod, link: r.link, also: r.also, conds: r.conds, dateF: r.dateF, period: r.period, cmp: r.cmp, row: r.row, rowBy: r.rowBy,
  col: r.col, colBy: r.colBy, ms: r.ms, sort: r.sort, top: r.top, show: r.show, share: r.share,
});

/* ---------- words ---------- */

export const niceDay = (d: string) => bankDate(d);
export function rowTitle(r: ReportBody, fields: Field[]): string {
  const f = fieldBy(fields, r.row);
  return f ? (f.type === 'date' ? `${f.label} (${byName(r.rowBy)})` : f.label) : '';
}
/** "Total amount by month and stage". */
export function chartTitle(r: ReportBody, m: Figure, modules: ModuleInfo[]): string {
  const F = fieldsOf(modules, r);
  const word = (key: string, by: By) => { const f = fieldBy(F, key); return !f ? '' : f.type === 'date' ? byName(by) : f.label.replace(' · ', ' ').toLowerCase(); };
  return `${figureName(m, r, modules)}${r.row ? ` by ${word(r.row, r.rowBy)}` : ''}${r.col && m === r.ms[0] ? ` and ${word(r.col, r.colBy)}` : ''}`;
}
export function shareText(r: Report, meId: string): string {
  if (r.ready) return 'Everyone';
  if (r.share.mode === 'all') return 'Whole bank';
  if (r.share.mode === 'me') return r.ownerId === meId ? 'Only you' : `Only ${r.ownerName}`;
  const roles = getAllSync<{ id: string; name: string }>('roleDefs');
  const units = getAllSync<OrgUnit>('orgUnits');
  const names = r.share.roles.map((x) => roles.find((q) => q.id === x)?.name ?? 'Removed role').join(', ');
  return r.share.branches.length ? `${names} in ${r.share.branches.map((x) => units.find((u) => u.id === x)?.name ?? 'a removed branch').join(', ')}` : names;
}
export const canEdit = (r: Report, me: { id: string; role: string }) => !r.ready && (r.ownerId === me.id || me.role === 'admin');

/* ---------- "Open in Deals": the same records as a list ---------- */

const shiftDay = (d: string, n: number) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10);
/** First and last day of a date group (2026-12, 2026-3 for a quarter of FY 2026-27, 2026 for that year). */
export function groupDays(key: string, by: By): [string, string] {
  const y = +key.slice(0, 4); const n = +key.slice(5) || 1;
  const from = by === 'month' ? [y, n - 1] : by === 'quarter' ? [y, 3 * n] : [y, 3];
  const len = by === 'month' ? 1 : by === 'quarter' ? 3 : 12;
  return [new Date(Date.UTC(from[0], from[1], 1)).toISOString().slice(0, 10), new Date(Date.UTC(from[0], from[1] + len, 0)).toISOString().slice(0, 10)];
}
function outcomeStages(outcomes: string[]): string[] {
  const set = getAllSync<StatusCodeSet>('statusCodeSets').find((s) => s.module === 'deals' && s.field === 'stage');
  const kind = (s: string) => { const m = set?.meanings?.[s]; return m === 'won' || m === 'lost' ? m : stageKind(s); };
  return (set?.options ?? []).filter((s) => outcomes.some((o) => o.toLowerCase() === kind(s)));
}
/**
 * The module's list with the same conditions, or null when the list cannot show them all (a linked record's
 * field, a branch): then the button is left out rather than opening a list that does not match the number.
 */
export function asView(r: ReportBody, res: Result, fields: Field[], row: string | null, col: string | null): ViewBody | null {
  const mod = r.mod as ViewModule;
  const known = viewFields(mod);
  if (r.link && linkIsMany(r)) return null;
  const conds: Cond[] = [];
  const days = (f: string, a: string, b: string) => { conds.push({ f, op: 'after', v: shiftDay(a, -1) }, { f, op: 'before', v: shiftDay(b, 1) }); return true; };
  const add = (key: string, op: Cond['op'], v: Cond['v']): boolean => {
    if (key === 'outcome' && Array.isArray(v)) { const stages = outcomeStages(v); if (!stages.length) return false; conds.push({ f: 'stage', op, v: stages }); return true; }
    if (!fieldIn(known, key) || (mod === 'quotes' && key === 'total')) return false;
    conds.push({ f: key, op, v });
    return true;
  };
  for (const c of r.conds) if (c.op === 'period' || !add(c.f, c.op as Cond['op'], c.v)) return null;
  if (r.period !== 'all' && res.range && !(fieldIn(known, r.dateF) && days(r.dateF, res.range.a, res.range.b))) return null;
  for (const [key, field, by] of [[row, r.row, r.rowBy], [col, r.col, r.colBy]] as const) {
    if (key === null || !field) continue;
    const f = fieldBy(fields, field);
    if (!f || field.startsWith('x.')) return null;
    if (key === '~none') { if (field === 'outcome' || !add(field, 'empty', '')) return null; continue; }
    if (f.type === 'date') { if (!fieldIn(known, field)) return null; days(field, ...groupDays(key, by)); continue; }
    if ((f.type !== 'pick' && f.type !== 'user') || !add(field, 'in', [key])) return null;
  }
  return { ...blankView(mod), show: 'table', conds };
}
const linkIsMany = (r: ReportBody) => r.link.includes('.');
