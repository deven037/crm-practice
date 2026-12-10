/**
 * Report charts (design/v3/data-studio-charts.html). analysis.py says what each chart is; this
 * file reads it into a checked shape the screens can draw, and holds the pure maths (axis ticks,
 * pie slices, table rows). A chart that can't be read is left out and named in the Log tab;
 * a type the CRM doesn't draw is kept and shown as a table.
 */
import { money, moneyShort } from '../quotes/quoteLogic';
import { bankLocale } from '../../bankFormat';

export const CHART_TYPES = ['bar', 'column', 'line', 'area', 'pie', 'donut', 'scatter', 'histogram', 'box', 'image'] as const;
export type ChartType = (typeof CHART_TYPES)[number];
/** Types drawn from numbers: they have a table view and can be pinned. */
export const DRAWN: readonly ChartType[] = CHART_TYPES.filter((t) => t !== 'image');
export type Format = 'number' | 'money' | 'percent';

export interface Series { name: string; values: (number | null)[] }
export interface Point { x: number; y: number; label?: string; group?: string }
export interface Box { label: string; min: number; q1: number; median: number; q3: number; max: number; outliers: number[] }
export interface ChartImage { format: 'png' | 'svg' | 'jpeg'; data: string; alt: string }

export interface ReportChart {
  title: string;
  /** A type the CRM doesn't draw keeps its own name here and is shown as a table. */
  type: ChartType | string;
  labels: string[];
  /** One value per label: the only series of a simple chart (kept for older reports and pins). */
  values: (number | null)[];
  series?: Series[];
  stacked?: boolean;
  format?: Format;
  x_format?: Format;
  y_format?: Format;
  x_label?: string;
  y_label?: string;
  width?: 'full';
  subtitle?: string;
  note?: string;
  points?: Point[];
  bins?: number[];
  boxes?: Box[];
  image?: ChartImage;
  /** Older pins only: the figures are money. */
  money?: boolean;
}

export const MAX_LABELS = 60;
export const MAX_SERIES = 8;
export const MAX_POINTS = 2000;
export const MAX_SLICES = 8;
/** 1 MB of picture is about 1.37 M characters of base64. */
export const MAX_IMAGE_CHARS = 1_400_000;

/** Eight hues that read on light and dark surfaces (the design's palette). */
export const PALETTE = ['#2f6fe0', '#1f9d63', '#c98a12', '#6d4fd6', '#0f97a8', '#d33a3a', '#d9467a', '#7a8699'];
export const colorOf = (i: number) => PALETTE[((i % PALETTE.length) + PALETTE.length) % PALETTE.length];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown): number | null => (isNum(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined);
const fmtOf = (v: unknown): Format | undefined => (v === 'money' || v === 'percent' || v === 'number' ? v : undefined);

/** Why a chart could not be read, or null when it is fine. */
type Read = { chart: ReportChart } | { error: string };

function numbers(raw: unknown, n: number, gaps: boolean, what: string): (number | null)[] | string {
  if (!Array.isArray(raw)) return `${what} is missing`;
  if (raw.length !== n) return `${n} labels but ${raw.length} ${what}`;
  const out = raw.map((v) => (v === null && gaps ? null : num(v)));
  if (out.some((v, i) => v === null && !(gaps && raw[i] === null))) return `${what} has an item that is not a number`;
  return out;
}

/** One item of the report's charts, checked. */
export function readChart(raw: unknown): Read {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'it is not an object' };
  const c = raw as Record<string, any>;
  const title = str(c.title);
  if (!title) return { error: 'it has no title' };
  const type = typeof c.type === 'string' && c.type.trim() ? c.type.trim().toLowerCase().slice(0, 40) : 'bar';
  const base: ReportChart = { title, type, labels: [], values: [] };
  const fmt = fmtOf(c.format) ?? (c.money === true ? 'money' : undefined);
  if (fmt && fmt !== 'number') base.format = fmt;
  for (const k of ['x_label', 'y_label', 'subtitle', 'note'] as const) { const v = str(c[k]); if (v) base[k] = v; }
  if (c.width === 'full') base.width = 'full';
  const fail = (error: string): Read => ({ error });

  if (type === 'image') {
    const img = c.image as Record<string, unknown> | undefined;
    const format = img?.format === 'svg' || img?.format === 'jpeg' || img?.format === 'png' ? img.format : null;
    if (!img || !format || typeof img.data !== 'string' || !img.data) return fail('image needs format (png, svg or jpeg) and data');
    if (!/^[A-Za-z0-9+/=\s]+$/.test(img.data)) return fail('image data is not base64');
    if (img.data.length > MAX_IMAGE_CHARS) return fail('the picture is over 1 MB');
    return { chart: { ...base, image: { format, data: img.data.replace(/\s/g, ''), alt: str(img.alt) ?? title } } };
  }

  if (type === 'scatter') {
    if (!Array.isArray(c.points) || !c.points.length) return fail('points is missing');
    if (c.points.length > MAX_POINTS) return fail(`${c.points.length} points; up to ${MAX_POINTS} are drawn`);
    const points: Point[] = [];
    for (const p of c.points) {
      const x = num(p?.x), y = num(p?.y);
      if (x === null || y === null) return fail('a point has no x or y number');
      const point: Point = { x, y };
      if (p.label !== undefined && p.label !== null) point.label = String(p.label).slice(0, 200);
      if (p.group !== undefined && p.group !== null) point.group = String(p.group).slice(0, 200);
      points.push(point);
    }
    const out: ReportChart = { ...base, points };
    const xf = fmtOf(c.x_format), yf = fmtOf(c.y_format);
    if (xf && xf !== 'number') out.x_format = xf;
    if (yf && yf !== 'number') out.y_format = yf;
    return { chart: out };
  }

  if (type === 'histogram') {
    if (!Array.isArray(c.values) || !c.values.length) return fail('values is missing');
    if (c.values.length > MAX_LABELS) return fail(`${c.values.length} bins; up to ${MAX_LABELS} are drawn`);
    const values = numbers(c.values, c.values.length, false, 'values');
    if (typeof values === 'string') return fail(values);
    const bins = Array.isArray(c.bins) ? c.bins.map(num) : [];
    if (bins.length !== values.length + 1 || bins.some((b) => b === null)) return fail('bins needs one more edge than values');
    if (bins.some((b, i) => i > 0 && b! <= bins[i - 1]!)) return fail('bins must go up');
    return { chart: { ...base, values, bins: bins as number[] } };
  }

  if (type === 'box') {
    if (!Array.isArray(c.boxes) || !c.boxes.length) return fail('boxes is missing');
    if (c.boxes.length > MAX_LABELS) return fail(`${c.boxes.length} boxes; up to ${MAX_LABELS} are drawn`);
    const boxes: Box[] = [];
    for (const b of c.boxes) {
      const [min, q1, median, q3, max] = ['min', 'q1', 'median', 'q3', 'max'].map((k) => num(b?.[k]));
      if ([min, q1, median, q3, max].some((v) => v === null)) return fail('a box needs min, q1, median, q3 and max');
      if (!(min! <= q1! && q1! <= median! && median! <= q3! && q3! <= max!)) return fail(`box "${b.label}" is not in order (min ≤ q1 ≤ median ≤ q3 ≤ max)`);
      const outliers = Array.isArray(b.outliers) ? b.outliers.map(num).filter(isNum).slice(0, 200) : [];
      boxes.push({ label: String(b.label ?? '').slice(0, 200), min: min!, q1: q1!, median: median!, q3: q3!, max: max!, outliers });
    }
    return { chart: { ...base, boxes } };
  }

  // Everything else has labels and values (or series): bar, column, line, area, pie, donut, and
  // types the CRM doesn't draw (shown as a table).
  if (!Array.isArray(c.labels) || !c.labels.length) return fail('labels is missing');
  if (c.labels.length > MAX_LABELS) return fail(`${c.labels.length} labels; up to ${MAX_LABELS} are drawn`);
  const labels = c.labels.map((l: unknown) => (l === null || l === undefined ? 'Missing' : String(l).slice(0, 200)));
  const gaps = type === 'line' || type === 'area';
  const pie = type === 'pie' || type === 'donut';
  if (Array.isArray(c.series) && c.series.length && !pie) {
    if (c.series.length > MAX_SERIES) return fail(`${c.series.length} series; up to ${MAX_SERIES} are drawn`);
    const series: Series[] = [];
    for (const [i, s] of c.series.entries()) {
      const values = numbers(s?.values, labels.length, gaps, `values in series ${s?.name ?? i + 1}`);
      if (typeof values === 'string') return fail(values);
      series.push({ name: String(s?.name ?? `Series ${i + 1}`).slice(0, 200), values });
    }
    const out: ReportChart = { ...base, labels, values: series.length === 1 ? series[0].values : [], series };
    if (c.stacked === true && type !== 'line') out.stacked = true;
    return { chart: out };
  }
  const values = numbers(c.values, labels.length, gaps, 'values');
  if (typeof values === 'string') return fail(values);
  if (pie && values.some((v) => (v ?? 0) < 0)) return fail('a pie cannot show negative values');
  return { chart: { ...base, labels, values } };
}

/** All the report's charts that can be read, and a log line for each that can't. */
export function readCharts(raw: unknown): { charts: ReportChart[]; dropped: string[] } {
  const charts: ReportChart[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();
  (Array.isArray(raw) ? raw : []).forEach((item, i) => {
    const r = readChart(item);
    if ('error' in r) {
      const name = item && typeof item === 'object' && typeof (item as any).title === 'string' ? `"${(item as any).title}"` : `number ${i + 1}`;
      dropped.push(`Chart ${name} was left out: ${r.error}.`);
      return;
    }
    // Titles are how pins find a chart again, so they stay unique.
    let title = r.chart.title;
    for (let n = 2; seen.has(title); n++) title = `${r.chart.title} (${n})`;
    seen.add(title);
    charts.push({ ...r.chart, title });
  });
  return { charts, dropped };
}

export const isDrawn = (c: ReportChart) => (DRAWN as readonly string[]).includes(c.type);
export const isKnown = (c: ReportChart) => (CHART_TYPES as readonly string[]).includes(c.type);

/** The chart's series: several, or its values as one. */
export const seriesOf = (c: ReportChart): Series[] => (c.series?.length ? c.series : [{ name: c.y_label ?? 'Value', values: c.values }]);
export const multi = (c: ReportChart) => (c.series?.length ?? 0) > 1;

/* ---------- numbers as text ---------- */

const plain = (n: number) => n.toLocaleString(bankLocale(), { maximumFractionDigits: 2 });
/** A value in full: ₹1,20,000 · 38% · 1,234.5 */
export function fmt(v: number | null | undefined, f: Format = 'number'): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return f === 'money' ? money(v) : f === 'percent' ? `${plain(v)}%` : plain(v);
}
/** A value short enough for an axis: ₹2.4L · 38% · 12k */
export function short(v: number, f: Format = 'number'): string {
  if (f === 'money') return moneyShort(v);
  if (f === 'percent') return `${plain(v)}%`;
  const a = Math.abs(v);
  const cut = (d: number, s: string) => `${Number((v / d).toFixed(1)).toLocaleString(bankLocale())}${s}`;
  return a >= 1e7 ? cut(1e7, 'Cr') : a >= 1e5 ? cut(1e5, 'L') : a >= 1e3 ? cut(1e3, 'k') : plain(v);
}

/* ---------- drawing maths ---------- */

/** Round axis ticks covering min..max: about four steps of 1, 2, 2.5 or 5 × a power of ten. */
export function niceScale(max: number, min = 0): { lo: number; hi: number; ticks: number[] } {
  if (!Number.isFinite(max)) max = 1;
  if (!Number.isFinite(min)) min = 0;
  if (max === min) { max = min === 0 ? 1 : min + Math.abs(min) * 0.5; }
  const span = max - min;
  const p = 10 ** Math.floor(Math.log10(span / 4));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => span / s <= 5) ?? 10 * p;
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { lo, hi, ticks };
}

/** Pie slices: at most 8, the rest joined as Other; empty slices left out. */
export function slicesOf(c: ReportChart): { label: string; value: number; share: number }[] {
  let rows = c.labels.map((label, i) => ({ label, value: Math.max(0, c.values[i] ?? 0) })).filter((r) => r.value > 0);
  if (rows.length > MAX_SLICES) {
    const rest = rows.slice(MAX_SLICES - 1).reduce((a, r) => a + r.value, 0);
    rows = [...rows.slice(0, MAX_SLICES - 1), { label: 'Other', value: rest }];
  }
  const total = rows.reduce((a, r) => a + r.value, 0) || 1;
  return rows.map((r) => ({ ...r, share: (r.value / total) * 100 }));
}

/** Short label text that fits in px (about 6.6 px a character). */
export const fitText = (label: string, px: number) => {
  const n = Math.max(3, Math.floor(px / 6.6));
  return label.length > n ? `${label.slice(0, n - 1)}…` : label;
};

/* ---------- table view ---------- */

export interface ChartTable { head: { text: string; num?: boolean }[]; rows: string[][]; more: number }

/** The chart's numbers as a table (the Chart / Table switch, and types the CRM doesn't draw). */
export function tableOf(c: ReportChart, limit = 50): ChartTable {
  const f = c.format ?? 'number';
  if (c.type === 'scatter' && c.points) {
    return {
      head: [{ text: 'Label' }, { text: 'Group' }, { text: c.x_label ?? 'x', num: true }, { text: c.y_label ?? 'y', num: true }],
      rows: c.points.slice(0, limit).map((p) => [p.label ?? '', p.group ?? '', fmt(p.x, c.x_format), fmt(p.y, c.y_format)]),
      more: Math.max(0, c.points.length - limit),
    };
  }
  if (c.type === 'histogram' && c.bins) {
    return { head: [{ text: c.x_label ?? 'Range' }, { text: c.y_label ?? 'Count', num: true }], rows: c.values.map((v, i) => [`${fmt(c.bins![i], f)} – ${fmt(c.bins![i + 1], f)}`, fmt(v)]), more: 0 };
  }
  if (c.type === 'box' && c.boxes) {
    return {
      head: [{ text: 'Group' }, ...['Min', 'Q1', 'Median', 'Q3', 'Max', 'Outliers'].map((text) => ({ text, num: true }))],
      rows: c.boxes.map((b) => [b.label, ...[b.min, b.q1, b.median, b.q3, b.max].map((v) => fmt(v, f)), String(b.outliers.length)]),
      more: 0,
    };
  }
  if (c.type === 'pie' || c.type === 'donut') {
    const total = c.values.reduce<number>((a, v) => a + Math.max(0, v ?? 0), 0) || 1;
    return { head: [{ text: 'Label' }, { text: 'Value', num: true }, { text: 'Share', num: true }], rows: c.labels.map((l, i) => [l, fmt(c.values[i], f), `${plain(Math.round((Math.max(0, c.values[i] ?? 0) / total) * 1000) / 10)}%`]), more: 0 };
  }
  const ss = seriesOf(c);
  return {
    head: [{ text: c.x_label ?? 'Label' }, ...ss.map((s) => ({ text: s.name, num: true }))],
    rows: c.labels.map((l, j) => [l, ...ss.map((s) => fmt(s.values[j], f))]),
    more: 0,
  };
}

/** What the type tag on a card says: "column · 2 series", "bar · stacked". */
export const typeTag = (c: ReportChart) => `${c.type}${c.stacked ? ' · stacked' : multi(c) ? ` · ${c.series!.length} series` : ''}`;

/* ---------- how analysis.py sends it (the { } dialog) ---------- */

/** The chart as it sits in the report, laid out to read (long point lists cut short). */
export function chartJson(c: ReportChart): string {
  const { money: _m, ...rest } = c;
  const j: Record<string, unknown> = { ...rest };
  if (c.series?.length || ['scatter', 'box', 'image'].includes(c.type)) delete j.values;
  if (['scatter', 'box', 'image', 'histogram'].includes(c.type)) delete j.labels;
  if (c.points && c.points.length > 3) j.points = [...c.points.slice(0, 3), `… ${c.points.length - 3} more points`];
  if (c.image) j.image = { ...c.image, data: `(base64, ${Math.round((c.image.data.length * 0.75) / 1024)} KB)` };
  return pretty(j);
}

function pretty(v: unknown, ind = ''): string {
  const flatArr = (a: unknown[]) => a.every((x) => x === null || typeof x !== 'object');
  if (Array.isArray(v)) {
    if (flatArr(v)) return `[${v.map((x) => JSON.stringify(x)).join(', ')}]`;
    return `[\n${v.map((x) => `${ind}  ${pretty(x, `${ind}  `)}`).join(',\n')}\n${ind}]`;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const ks = Object.keys(o).filter((k) => o[k] !== undefined);
    const one = `{ ${ks.map((k) => `${JSON.stringify(k)}: ${pretty(o[k])}`).join(', ')} }`;
    if (one.length < 90 && !one.includes('\n')) return one;
    return `{\n${ks.map((k) => `${ind}  ${JSON.stringify(k)}: ${pretty(o[k], `${ind}  `)}`).join(',\n')}\n${ind}}`;
  }
  return JSON.stringify(v);
}

const py = (v: string) => JSON.stringify(v);
/** The methods.py helper call that makes a chart of this shape (names are placeholders for the person's own data). */
export function pythonFor(c: ReportChart): string {
  const opts: string[] = [];
  const add = (k: string, v: string | undefined) => v && opts.push(`${k}=${py(v)}`);
  if (c.format && c.format !== 'number' && c.type !== 'scatter' && c.type !== 'image') add('format', c.format);
  const label = (k: 'x_label' | 'y_label') => add(k, c[k]);
  const helper = (name: string, args: string[]) => {
    if (c.width) add('width', c.width);
    if (c.subtitle) add('subtitle', c.subtitle);
    const all = [py(c.title), ...args, ...opts];
    const one = `charts.append(${name}(${all.join(', ')}))`;
    if (one.length <= 88) return one;
    const pad = ' '.repeat(`charts.append(${name}(`.length);
    return `charts.append(${name}(${all.map((a, i) => (i ? pad : '') + a).join(',\n')}))`;
  };
  switch (c.type) {
    case 'bar': case 'column': case 'line': case 'area': {
      label('x_label'); label('y_label');
      if (c.stacked) opts.unshift('stacked=True');
      const name = `${c.type}_chart`;
      if (c.series?.length) return helper(name, ['labels', `series={${c.series.map((s) => `${py(s.name)}: ...`).join(', ')}}`]);
      return helper(name, ['labels', 'values']);
    }
    case 'pie': case 'donut':
      if (c.type === 'donut') opts.unshift('donut=True');
      return helper('pie_chart', ['labels', 'values']);
    case 'scatter': {
      const groups = new Set((c.points ?? []).map((p) => p.group).filter(Boolean)).size;
      const args = ['df', `x=${py(c.x_label ?? 'x')}`, `y=${py(c.y_label ?? 'y')}`];
      if (c.points?.some((p) => p.label)) args.push('label="Name"');
      if (groups) args.push('group="Group"');
      if (c.x_format) add('x_format', c.x_format);
      if (c.y_format) add('y_format', c.y_format);
      return helper('scatter_chart', args);
    }
    case 'histogram':
      label('x_label'); label('y_label');
      return helper('histogram_chart', ['df["Column"]', `bins=${c.values.length}`]);
    case 'box':
      label('y_label');
      return helper('box_chart', ['df', 'column="Column"', ...(c.boxes && c.boxes.length > 1 ? ['by="Group"'] : [])]);
    case 'image':
      if (c.note) add('note', c.note);
      return `fig, ax = plt.subplots(figsize=(6, 4))\n# ... draw with matplotlib or seaborn ...\n${helper('image_chart', ['fig', `alt=${py(c.image?.alt ?? c.title)}`])}`;
    default:
      return `# "${c.type}" is not a chart type the CRM draws, so it is shown as a table.\n# Use one of: ${CHART_TYPES.join(', ')}.\ncharts.append({"title": ${py(c.title)}, "type": ${py(c.type)}, "labels": labels, "values": values})`;
  }
}
