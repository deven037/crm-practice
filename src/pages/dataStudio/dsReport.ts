/**
 * Reading the report the pipeline's analysis.py sends back (title, summary, charts, tables, logs)
 * into what the report screen shows. The report is whatever the bank's script makes, so every
 * part is optional and unknown tables are still shown as they are.
 */

export interface ReportChart { title: string; type: 'bar' | 'line'; labels: string[]; values: number[] }
export interface ReportTable { title: string; columns: string[]; rows: (string | number | null)[][] }
export interface Report {
  title?: string;
  summary?: { label: string; value: string | number }[];
  charts?: ReportChart[];
  tables?: ReportTable[];
  logs?: string[];
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const toNum = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** A report made safe to draw: anything malformed is dropped. */
export function readReport(raw: unknown): Report {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    title: typeof r.title === 'string' ? r.title : undefined,
    summary: arr<any>(r.summary).filter((s) => s && typeof s.label === 'string').map((s) => ({ label: s.label, value: s.value })),
    charts: arr<any>(r.charts).filter((c) => c && Array.isArray(c.labels) && Array.isArray(c.values) && c.labels.length && c.labels.length === c.values.length)
      .map((c) => ({ title: String(c.title ?? 'Chart'), type: c.type === 'line' ? 'line' : 'bar', labels: c.labels.map(String), values: c.values.map((v: unknown) => toNum(v) ?? 0) })),
    tables: arr<any>(r.tables).filter((t) => t && Array.isArray(t.columns) && Array.isArray(t.rows))
      .map((t) => ({ title: String(t.title ?? 'Table'), columns: t.columns.map(String), rows: t.rows.filter(Array.isArray) })),
    logs: arr<unknown>(r.logs).map(String),
  };
}

/** Lower is better for these figures (a rise is shown red). */
export const lowerIsBetter = (label: string) => /missing|duplicate|removed|negative|outlier|error/i.test(label);

/** Whether a figure or chart is money: it names one of the dataset's currency fields. */
export function isMoney(label: string, moneyColumns: string[]): boolean {
  const l = label.toLowerCase();
  return moneyColumns.some((c) => {
    const m = c.toLowerCase();
    return l === m || l.startsWith(`${m} `) || l.endsWith(` ${m}`) || l.includes(` ${m} by `);
  });
}

export interface Delta { cls: 'up' | 'dn' | 'eq' | 'good-dn' | 'bad-up'; text: string }

/** How a figure moved since the last run of the same dataset. */
export function delta(now: unknown, before: unknown, label: string): Delta | null {
  const a = toNum(now);
  const b = toNum(before);
  if (a === null || b === null) return null;
  if (a === b) return { cls: 'eq', text: 'same as last run' };
  const up = a > b;
  const pct = b === 0 ? null : Math.abs(Math.round(((a - b) / Math.abs(b)) * 1000) / 10);
  const cls = lowerIsBetter(label) ? (up ? 'bad-up' : 'good-dn') : up ? 'up' : 'dn';
  return { cls, text: `${up ? '▲' : '▼'} ${pct === null ? 'new' : `${pct}%`} vs last run` };
}

export interface Tile { label: string; value: string | number; delta: Delta | null; money: boolean }
export function tiles(report: Report, previous: Report['summary'] | null, moneyColumns: string[]): Tile[] {
  const before = new Map((previous ?? []).map((s) => [s.label, s.value]));
  return (report.summary ?? []).map((s) => ({
    label: s.label,
    value: s.value,
    delta: previous ? delta(s.value, before.get(s.label), s.label) : null,
    money: isMoney(s.label, moneyColumns),
  }));
}

/* ---------- tables ---------- */

const find = (report: Report, re: RegExp) => (report.tables ?? []).find((t) => re.test(t.title));
const col = (t: ReportTable, re: RegExp) => t.columns.findIndex((c) => re.test(c));

export interface ReportParts {
  distribution: ReportTable[];
  central: ReportTable | undefined;
  spread: ReportTable | undefined;
  cleaning: ReportTable | undefined;
  missing: ReportTable | undefined;
  other: ReportTable[];
}

/** The tables sorted into the report's tabs. */
export function partsOf(report: Report): ReportParts {
  const distribution = (report.tables ?? []).filter((t) => /distribution$/i.test(t.title));
  const central = find(report, /central tendency/i);
  const spread = find(report, /spread/i);
  const cleaning = find(report, /cleaning/i);
  const missing = find(report, /missing value/i);
  const used = new Set([...distribution, central, spread, cleaning, missing].filter(Boolean));
  return { distribution, central, spread, cleaning, missing, other: (report.tables ?? []).filter((t) => !used.has(t)) };
}

/** A box plot's points for one column: min, Q1, median, Q3, max, read from the spread and central tables. */
export interface BoxPoints { min: number; q1: number; median: number; q3: number; max: number }
export function boxFor(column: string, spread: ReportTable, central?: ReportTable): BoxPoints | null {
  const row = spread.rows.find((r) => String(r[0]) === column);
  const crow = central?.rows.find((r) => String(r[0]) === column);
  if (!row) return null;
  const pick = (t: ReportTable | undefined, r: (string | number | null)[] | undefined, re: RegExp) => {
    if (!t || !r) return null;
    const i = col(t, re);
    return i >= 0 ? toNum(r[i]) : null;
  };
  const min = pick(spread, row, /^min/i);
  const max = pick(spread, row, /^max/i);
  const q1 = pick(central, crow, /^q1/i);
  const q3 = pick(central, crow, /^q3/i);
  const median = pick(central, crow, /^median|^q2/i);
  if ([min, max, q1, q3, median].some((v) => v === null)) return null;
  return { min: min!, q1: q1!, median: median!, q3: q3!, max: max! };
}

/** Where a value sits between min and max, 0..100. */
export const at = (b: BoxPoints, v: number) => (b.max === b.min ? 50 : Math.min(100, Math.max(0, ((v - b.min) / (b.max - b.min)) * 100)));

/** Rows before and after cleaning, from the cleaning table, else from the summary. */
export function rowsBeforeAfter(report: Report, parts: ReportParts): { before: number | null; after: number | null } {
  const value = (re: RegExp) => {
    const r = parts.cleaning?.rows.find((x) => re.test(String(x[0])));
    return r ? toNum(r[1]) : null;
  };
  const input = (report.summary ?? []).find((s) => /^input rows$/i.test(s.label));
  return { before: value(/^original rows$/i) ?? (input ? toNum(input.value) : null), after: value(/^final rows$/i) };
}

/** The share column of the missing values table as a number (accepts "12.5" or "12.5%"). */
export const percent = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v.replace('%', '')) : toNum(v);
  return n === null || !Number.isFinite(n) ? null : n;
};

/** Short number text: 12,345 or 12.35. */
export const numText = (v: unknown) => {
  const n = toNum(v);
  return n === null ? (v === null || v === undefined || v === '' ? '—' : String(v)) : n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
};
