/**
 * Works a report out for one person (design/v3/reports.html). Access comes first: the records their role may
 * open, then the fields it may see, and only then are they grouped and added up. Only totals leave the server;
 * the records behind a number are asked for when someone clicks it.
 */
import { Viewer, inScope, levelOf, visible } from './access.js';
import { RField, ReportModule, branchName, collection, fieldMap, linkOf, linkValue, userNameOf } from './reportModel.js';
import { ReportBody, ReportFigure } from './types.js';

type Rec = Record<string, unknown> & { id: string };
/** A record, with its linked one when the report includes linked records. */
interface Row { b: Rec; x: Rec | null }
type Field = RField & { linked: boolean };
type By = 'month' | 'quarter' | 'fy';

/* ---------- days ---------- */

const DAY = 86_400_000;
const num = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY;
const ymd = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const plus = (d: string, days: number) => ymd(num(d) + days);
const first = (y: number, m: number) => new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);

const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(tz: string): Intl.DateTimeFormat {
  let f = clocks.get(tz);
  if (!f) {
    const o = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
    try { f = new Intl.DateTimeFormat('en-CA', { ...o, timeZone: tz }); } catch { f = new Intl.DateTimeFormat('en-CA', { ...o, timeZone: 'UTC' }); }
    clocks.set(tz, f);
  }
  return f;
}
/** The calendar day a date falls on in the bank's time zone (plain dates keep their day). */
export function dayIn(tz: string, v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v as string);
  return Number.isNaN(d.getTime()) ? null : clock(tz).format(d);
}

export interface Range {
  /** The period, first to last day. */
  a: string; b: string;
  /** Up to today, and the same number of days one period back: what "change" compares. */
  sb?: string; pa?: string; pb?: string;
}
/** A period's days. `ahead`: the date can lie in the future, so the period runs to its end rather than to today. */
export function rangeOf(period: string, today: string, ahead = false): Range | null {
  const y = +today.slice(0, 4); const m = +today.slice(5, 7);
  const fy = m > 3 ? y : y - 1;
  const span = (a: string, end: string, pa: string): Range => {
    // A long month against a short one (31 March, February) stops at the shorter one's end.
    const back = plus(pa, num(today) - num(a));
    return { a, b: ahead ? end : today, sb: today, pa, pb: back < a ? back : plus(a, -1) };
  };
  switch (period) {
    case 'month': return span(first(y, m), plus(first(y, m + 1), -1), first(y, m - 1));
    case 'quarter': { const q = m - ((m - 1) % 3); return span(first(y, q), plus(first(y, q + 3), -1), first(y, q - 3)); }
    case 'fy': return span(first(fy, 4), first(fy + 1, 3).slice(0, 8) + '31', first(fy - 1, 4));
    case 'lastfy': return { a: first(fy - 1, 4), b: `${fy}-03-31` };
    case 'd90': return { a: plus(today, -89), b: today, sb: today, pa: plus(today, -179), pb: plus(today, -90) };
    default: return null;
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function bucket(d: string, by: By): [string, string] {
  const y = +d.slice(0, 4); const m = +d.slice(5, 7); const fy = m > 3 ? y : y - 1;
  if (by === 'fy') return [`${fy}`, `FY ${fy}-${String(fy + 1).slice(2)}`];
  if (by === 'quarter') { const q = Math.floor(((m + 8) % 12) / 3) + 1; return [`${fy}-${q}`, `Q${q} FY${String(fy + 1).slice(2)}`]; }
  return [d.slice(0, 7), `${MONTHS[m - 1]} ${y}`];
}

/* ---------- records ---------- */

function rowsFor(b: ReportBody, v: Viewer, forExport: boolean): Row[] {
  const mod = b.mod as ReportModule;
  const see = (m: string) => {
    const rows = visible(v, m, collection(m).all() as never[]) as unknown as Rec[];
    if (!forExport) return rows;
    const level = levelOf(v, m, 'export');
    return rows.filter((r) => inScope(v, m, level, r));
  };
  const base = see(mod);
  const link = b.link ? linkOf(mod, b.link) : undefined;
  if (!link) return base.map((r) => ({ b: r, x: null }));
  const byKey = new Map<string, Rec[]>();
  for (const r of see(link.module)) {
    const k = linkValue(r, link.other);
    if (!k) continue;
    const list = byKey.get(String(k));
    if (list) list.push(r); else byKey.set(String(k), [r]);
  }
  const out: Row[] = [];
  for (const r of base) {
    const id = linkValue(r, link.own);
    const hits = id ? byKey.get(String(id)) : undefined;
    if (hits) for (const x of hits) out.push({ b: r, x });
    else if (link.kind === 'one' || b.also) out.push({ b: r, x: null });
  }
  return out;
}

const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
const valueIn = (f: Field, r: Row) => (f.linked ? (r.x ? f.get(r.x) : null) : f.get(r.b));
const recIn = (f: Field, r: Row) => (f.linked ? r.x : r.b);
const number = (v: unknown) => { if (blank(v) || typeof v === 'boolean') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

/* ---------- groups ---------- */

interface Group { key: string; label: string; order: string; rows: Row[] }
const NONE_KEY = '~none';
const CLOSED_KEY = '~closed';

/** What a record's value is called and where it sorts. Names of records the person cannot open stay unsaid. */
function grouper(f: Field, by: By, tz: string, v: Viewer): (r: Row) => Omit<Group, 'rows'> {
  const none = { key: NONE_KEY, label: f.type === 'date' ? 'No date' : 'None', order: '~2' };
  const known = new Map<string, Omit<Group, 'rows'>>();
  const place = new Map((f.options ?? []).map((o, i) => [o.toLowerCase(), i]));
  return (r) => {
    const raw = valueIn(f, r);
    if (blank(raw)) return none;
    if (f.type === 'date') {
      const d = dayIn(tz, raw);
      if (!d) return none;
      const [key, label] = bucket(d, by);
      return { key, label, order: key };
    }
    const id = String(raw);
    const hit = known.get(id);
    if (hit) return hit;
    let g: Omit<Group, 'rows'>;
    if (f.type === 'user') { const n = userNameOf(id); g = { key: id, label: n, order: n.toLowerCase() }; }
    else if (f.type === 'branch') { const n = branchName(id); g = { key: id, label: n, order: n.toLowerCase() }; }
    else if (f.type === 'ref') {
      const t = f.target ? collection(f.target)?.get(id) : undefined;
      if (!t) g = { key: id, label: 'Deleted record', order: '~1' };
      else if (!visible(v, f.target!, [t as never]).length) g = { key: CLOSED_KEY, label: 'Not open to you', order: '~1' };
      else { const n = String(t.name ?? t.subject ?? t.quoteNumber ?? id); g = { key: id, label: n, order: n.toLowerCase() }; }
    } else {
      const i = place.get(id.toLowerCase());
      // A value the bank has since taken off its list comes after the ones still on it.
      g = i === undefined ? { key: id, label: id, order: `9${id.toLowerCase()}` } : { key: f.options![i], label: f.options![i], order: String(i).padStart(4, '0') };
    }
    known.set(id, g);
    return g;
  };
}
function split(rows: Row[], of: (r: Row) => Omit<Group, 'rows'>): Map<string, Group> {
  const m = new Map<string, Group>();
  for (const r of rows) {
    const g = of(r);
    const hit = m.get(g.key);
    if (hit) hit.rows.push(r); else m.set(g.key, { ...g, rows: [r] });
  }
  return m;
}
const inOrder = (a: Group, b: Group) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.key < b.key ? -1 : 1);

/** Months with nothing in them still show, so a chart over time has no hidden gaps. */
function fillDates(groups: Group[], by: By): Group[] {
  const real = groups.filter((g) => g.key !== NONE_KEY);
  if (real.length < 2) return groups;
  const start = (key: string) => (by === 'month' ? `${key}-01` : by === 'fy' ? `${key}-04-01` : first(+key.slice(0, 4), 1 + 3 * +key.slice(5)));
  const have = new Set(real.map((g) => g.key));
  const last = real[real.length - 1].key;
  const extra: Group[] = [];
  let d = start(real[0].key);
  for (let i = 0; i < 240; i++) {
    const [key, label] = bucket(d, by);
    if (key >= last) return [...groups, ...extra].sort(inOrder);
    if (!have.has(key)) extra.push({ key, label, order: key, rows: [] });
    d = first(+d.slice(0, 4), +d.slice(5, 7) + (by === 'month' ? 1 : by === 'quarter' ? 3 : 12));
  }
  return groups;
}

/* ---------- figures ---------- */

function figure(m: ReportFigure, rows: Row[], F: Map<string, Field>): number | null {
  if (m.op === 'count') return new Set(rows.map((r) => r.b.id)).size;
  if (m.op === 'clink') return new Set(rows.filter((r) => r.x).map((r) => r.x!.id)).size;
  const f = F.get(m.f)!;
  // A record that repeats (an account with three deals) counts once in each figure.
  const seen = new Set<string>();
  const vals: unknown[] = [];
  for (const r of rows) {
    const rec = recIn(f, r);
    if (!rec || seen.has(rec.id)) continue;
    seen.add(rec.id);
    const v = f.get(rec);
    if (!blank(v)) vals.push(v);
  }
  if (m.op === 'rate') return vals.length ? (100 * vals.filter((v) => String(v).toLowerCase() === m.v.toLowerCase()).length) / vals.length : null;
  const nums = vals.map(number).filter((n): n is number => n !== null);
  if (!nums.length) return m.op === 'sum' ? 0 : null;
  if (m.op === 'min' || m.op === 'max') return nums.reduce((a, b) => (m.op === 'min' ? Math.min(a, b) : Math.max(a, b)));
  const s = nums.reduce((a, b) => a + b, 0);
  return m.op === 'sum' ? s : s / nums.length;
}

/** Change in percent (points for a percentage). 'new' = nothing in the period before. */
function change(m: ReportFigure, now: number | null, was: number | null): number | 'new' | null {
  if (now === null || was === null) return null;
  if (m.op === 'rate') return now - was;
  if (!was) return now ? 'new' : null;
  return (100 * (now - was)) / Math.abs(was);
}

/* ---------- the report ---------- */

export interface RunContext { v: Viewer; tz: string; now?: Date; forExport?: boolean }
export const MAX_ROWS = 300;
export const MAX_COLS = 20;

function prepare(b: ReportBody, c: RunContext) {
  const F = fieldMap(c.v, b);
  const today = dayIn(c.tz, (c.now ?? new Date()).toISOString())!;
  const tests = b.conds.map((q) => {
    const f = F.get(q.f)!;
    const list = (Array.isArray(q.v) ? q.v : [q.v]).map((x) => x.toLowerCase());
    const range = q.op === 'period' ? rangeOf(String(q.v), today, f.ahead) : null;
    return (r: Row): boolean => {
      const v = valueIn(f, r);
      switch (q.op) {
        case 'empty': return blank(v);
        case 'filled': return !blank(v);
        case 'me': return v === c.v.id;
        case 'has': return String(v ?? '').toLowerCase().includes(list[0].trim());
        case 'in': case 'nin': {
          const hit = (Array.isArray(v) ? v : [v]).some((x) => !blank(x) && list.includes(String(x).toLowerCase()));
          return q.op === 'in' ? hit : !hit;
        }
        case 'gte': case 'lte': { const n = number(v); return n !== null && (q.op === 'gte' ? n >= Number(q.v) : n <= Number(q.v)); }
        case 'period': { const d = dayIn(c.tz, v); return !!d && (!range || (d >= range.a && d <= range.b)); }
        default: return false;
      }
    };
  });
  const all = rowsFor(b, c.v, !!c.forExport).filter((r) => tests.every((t) => t(r)));
  const dateF = F.get(b.dateF);
  const range = b.period === 'all' ? null : rangeOf(b.period, today, dateF?.ahead);
  const between = (from: string, to: string) => all.filter((r) => { const d = dayIn(c.tz, valueIn(dateF!, r)); return !!d && d >= from && d <= to; });
  const now = range ? between(range.a, range.b) : all;
  const cmp = b.cmp && !!range?.pa;
  return {
    F, range, now, cmp,
    same: cmp ? (range!.b === range!.sb ? now : between(range!.a, range!.sb!)) : [],
    was: cmp ? between(range!.pa!, range!.pb!) : [],
    rowOf: b.row ? grouper(F.get(b.row)!, b.rowBy, c.tz, c.v) : null,
    colOf: b.col ? grouper(F.get(b.col)!, b.colBy, c.tz, c.v) : null,
  };
}

export interface ReportResult {
  range: { a: string; b: string } | null;
  compared: { a: string; b: string; pa: string; pb: string } | null;
  /** Records counted, each once. */
  count: number;
  /** Groups before "first 5" or the row limit cut them. */
  groups: number;
  cols: { key: string; label: string; v: number | null }[];
  moreCols: number;
  rows: { key: string; label: string; n: number; v: (number | null)[]; chg?: number | 'new' | null; cells?: (number | null)[] }[];
  total: (number | null)[];
  chg: (number | 'new' | null)[] | null;
}

export function runReport(b: ReportBody, c: RunContext): ReportResult {
  const p = prepare(b, c);
  const rowIsDate = p.F.get(b.row)?.type === 'date';
  let cols = p.colOf ? [...split(p.now, p.colOf).values()].sort(inOrder) : [];
  if (p.F.get(b.col)?.type === 'date') cols = fillDates(cols, b.colBy);
  const shown = cols.slice(0, MAX_COLS);
  const before = p.cmp && p.rowOf && !rowIsDate ? { same: split(p.same, p.rowOf), was: split(p.was, p.rowOf) } : null;
  let groups = p.rowOf ? [...split(p.now, p.rowOf).values()].sort(inOrder) : [];
  if (rowIsDate) groups = fillDates(groups, b.rowBy);
  let rows = groups.map((g) => {
    const cells = p.colOf ? split(g.rows, p.colOf) : null;
    return {
      key: g.key, label: g.label, n: new Set(g.rows.map((r) => r.b.id)).size,
      v: b.ms.map((m) => figure(m, g.rows, p.F)),
      ...(before ? { chg: change(b.ms[0], figure(b.ms[0], before.same.get(g.key)?.rows ?? [], p.F), figure(b.ms[0], before.was.get(g.key)?.rows ?? [], p.F)) } : {}),
      ...(cells ? { cells: shown.map((k) => { const hit = cells.get(k.key); return hit ? figure(b.ms[0], hit.rows, p.F) : null; }) } : {}),
    };
  });
  if (!rowIsDate) {
    if (b.sort === 'big') rows.sort((x, y) => (y.v[0] ?? -Infinity) - (x.v[0] ?? -Infinity));
    if (b.top) rows = rows.slice(0, b.top);
  }
  return {
    range: p.range && { a: p.range.a, b: p.range.b },
    compared: p.cmp ? { a: p.range!.a, b: p.range!.sb!, pa: p.range!.pa!, pb: p.range!.pb! } : null,
    count: new Set(p.now.map((r) => r.b.id)).size,
    groups: groups.length,
    cols: shown.map((k) => ({ key: k.key, label: k.label, v: figure(b.ms[0], k.rows, p.F) })),
    moreCols: cols.length - shown.length,
    rows: rows.slice(0, MAX_ROWS),
    total: b.ms.map((m) => figure(m, p.now, p.F)),
    chg: p.cmp ? b.ms.map((m) => change(m, figure(m, p.same, p.F), figure(m, p.was, p.F))) : null,
  };
}

/** The records behind one number: a row, a column, a cell, or the whole report. Each once, newest first. */
export function recordsBehind(b: ReportBody, c: RunContext, row: string | null, col: string | null): Rec[] {
  const p = prepare(b, c);
  const seen = new Map<string, Rec>();
  for (const r of p.now) {
    if (row !== null && p.rowOf?.(r).key !== row) continue;
    if (col !== null && p.colOf?.(r).key !== col) continue;
    seen.set(r.b.id, r.b);
  }
  return [...seen.values()].sort((x, y) => String(y.createdAt ?? '').localeCompare(String(x.createdAt ?? '')));
}
