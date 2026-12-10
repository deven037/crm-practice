/**
 * Draws one report chart (design/v3/data-studio-charts.html): bar, column, line, area, pie, donut,
 * scatter, histogram, box, a picture, or a table for types the CRM doesn't draw. Charts are SVG
 * sized to the card's own width, so text stays the same size on a phone and a wide screen.
 */
import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Code, Image as ImageIcon, Pin, TriangleAlert } from 'lucide-react';
import {
  colorOf, fitText, fmt, isDrawn, isKnown, multi, niceScale, ReportChart, seriesOf, short, slicesOf, tableOf, typeTag,
} from './dsCharts';
import { cssVars } from './dsUi';
import { bankLocale } from '../../bankFormat';

/** The width the chart has to draw in (it follows the card as the window changes). */
function useWidth(fallback = 400): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { const now = Math.round(el.clientWidth); if (now > 0) setW(now); };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, Math.max(260, w)];
}

interface Margins { l: number; r: number; t: number; b: number }
type Scale = ReturnType<typeof niceScale>;

/** Grid lines, y ticks and axis titles. */
function Frame({ W, H, m, y, yText, chart }: { W: number; H: number; m: Margins; y: Scale; yText: (v: number) => string; chart: ReportChart }) {
  const ph = H - m.t - m.b;
  const yAt = (v: number) => m.t + ph * (1 - (v - y.lo) / (y.hi - y.lo || 1));
  return (
    <g>
      {y.ticks.map((t) => (
        <g key={t}>
          <line className={t === y.lo || (t === 0 && y.lo < 0) ? 'base' : 'grid'} x1={m.l} x2={W - m.r} y1={yAt(t)} y2={yAt(t)} />
          <text className="mono" x={m.l - 8} y={yAt(t) + 4} textAnchor="end">{yText(t)}</text>
        </g>
      ))}
      {chart.y_label && <text className="axt" transform={`translate(12 ${m.t + ph / 2}) rotate(-90)`} textAnchor="middle">{chart.y_label}</text>}
      {chart.x_label && <text className="axt" x={m.l + (W - m.l - m.r) / 2} y={H - 4} textAnchor="middle">{chart.x_label}</text>}
    </g>
  );
}
const yAtOf = (H: number, m: Margins, y: Scale) => (v: number) => m.t + (H - m.t - m.b) * (1 - (v - y.lo) / (y.hi - y.lo || 1));

type Hidden = string[];
const visible = (c: ReportChart, hidden: Hidden) => seriesOf(c).map((s, i) => ({ ...s, i })).filter((s) => !hidden.includes(s.name));

function Legend({ names, hidden, onToggle }: { names: string[]; hidden: Hidden; onToggle: (name: string) => void }) {
  if (names.length < 2) return null;
  return (
    <div className="lg">
      {names.map((n, i) => (
        <button key={n} type="button" aria-pressed={!hidden.includes(n)} onClick={() => onToggle(n)} title={hidden.includes(n) ? `Show ${n}` : `Hide ${n}`}>
          <i style={cssVars({ '--c': colorOf(i) })} />{n}
        </button>
      ))}
    </div>
  );
}

function ColumnChart({ c, W, hidden }: { c: ReportChart; W: number; hidden: Hidden }) {
  const H = 250;
  const m = { l: c.y_label ? 64 : 52, r: 10, t: 12, b: c.x_label ? 46 : 30 };
  const ss = visible(c, hidden);
  const f = c.format ?? 'number';
  const n = c.labels.length;
  let hi = 0, lo = 0;
  c.labels.forEach((_, j) => {
    if (c.stacked) {
      let pos = 0, neg = 0;
      ss.forEach((s) => { const v = s.values[j] ?? 0; if (v >= 0) pos += v; else neg += v; });
      hi = Math.max(hi, pos); lo = Math.min(lo, neg);
    } else ss.forEach((s) => { const v = s.values[j] ?? 0; hi = Math.max(hi, v); lo = Math.min(lo, v); });
  });
  const y = niceScale(hi || (lo < 0 ? 0 : 1), lo);
  const yAt = yAtOf(H, m, y);
  const band = (W - m.l - m.r) / n;
  const gw = band * 0.68;
  const bw = c.stacked ? gw : gw / Math.max(ss.length, 1);
  const every = Math.max(1, Math.ceil(36 / band));
  const color = (s: { i: number }, j: number) => (c.series?.length ? colorOf(s.i) : colorOf(j));
  return (
    <svg className="cv" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={c.title}>
      <Frame W={W} H={H} m={m} y={y} yText={(t) => short(t, f)} chart={c} />
      {c.labels.map((l, j) => {
        let pos = 0, neg = 0;
        const x0 = m.l + band * j + (band - gw) / 2;
        return (
          <g key={j}>
            {ss.map((s, k) => {
              const v = s.values[j] ?? 0;
              let a: number, b: number;
              if (c.stacked) { if (v >= 0) { a = pos; b = pos + v; pos = b; } else { a = neg + v; b = neg; neg = a; } } else { a = Math.min(0, v); b = Math.max(0, v); }
              const top = yAt(b), bot = yAt(a);
              const x = c.stacked ? x0 : x0 + k * bw;
              return (
                <rect key={s.name} className="bar" x={x + 1} y={top} width={Math.max(bw - 2, 2)} height={Math.max(bot - top, 0)} rx={4} fill={color(s, j)} style={cssVars({ '--d': `${(j * ss.length + k) * 35}ms` })}>
                  <title>{`${l}${multi(c) ? ` · ${s.name}` : ''}: ${fmt(s.values[j], f)}`}</title>
                </rect>
              );
            })}
            {j % every === 0 && <text x={m.l + band * j + band / 2} y={H - m.b + 16} textAnchor="middle"><title>{l}</title>{fitText(l, band * every)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function BarChart({ c, hidden }: { c: ReportChart; hidden: Hidden }) {
  const f = c.format ?? 'number';
  if (!c.series?.length) {
    const max = Math.max(...c.values.map((v) => Math.abs(v ?? 0)), 0) || 1;
    return (
      <div className="hb" role="img" aria-label={c.title}>
        {c.labels.map((l, j) => (
          <div key={j} className="hb-r" title={`${l}: ${fmt(c.values[j], f)}`}>
            <span className="l">{l}</span>
            <span className="b"><i style={cssVars({ '--w': `${(Math.abs(c.values[j] ?? 0) / max) * 100}%`, '--c': colorOf(j), '--d': `${j * 50}ms` })} /></span>
            <span className="v">{fmt(c.values[j], f)}</span>
          </div>
        ))}
      </div>
    );
  }
  const ss = visible(c, hidden);
  if (c.stacked) {
    const tot = c.labels.map((_, j) => ss.reduce((a, s) => a + Math.max(0, s.values[j] ?? 0), 0));
    const max = Math.max(...tot, 0) || 1;
    return (
      <div className="hs" role="img" aria-label={c.title}>
        {c.labels.map((l, j) => (
          <div key={j} className="hs-r">
            <span className="l" title={l}>{l}</span>
            <span className="b" style={{ width: `${(tot[j] / max) * 100}%` }}>
              {ss.map((s, k) => (
                <i key={s.name} title={`${l} · ${s.name}: ${fmt(s.values[j], f)}`} style={cssVars({ '--w': `${tot[j] ? (Math.max(0, s.values[j] ?? 0) / tot[j]) * 100 : 0}%`, '--c': colorOf(s.i), '--d': `${(j * 3 + k) * 40}ms` })} />
              ))}
            </span>
            <span className="v">{fmt(tot[j], f)}</span>
          </div>
        ))}
      </div>
    );
  }
  const max = Math.max(...ss.flatMap((s) => s.values.map((v) => Math.abs(v ?? 0))), 0) || 1;
  return (
    <div className="hs" role="img" aria-label={c.title}>
      {c.labels.map((l, j) => (
        <div key={j} className="hs-r">
          <span className="l" title={l}>{l}</span>
          <span className="hg">
            {ss.map((s, k) => <i key={s.name} title={`${l} · ${s.name}: ${fmt(s.values[j], f)}`} style={cssVars({ '--w': `${(Math.abs(s.values[j] ?? 0) / max) * 100}%`, '--c': colorOf(s.i), '--d': `${(j * 3 + k) * 40}ms` })} />)}
          </span>
          <span className="v" />
        </div>
      ))}
    </div>
  );
}

function LineChart({ c, W, hidden, area }: { c: ReportChart; W: number; hidden: Hidden; area: boolean }) {
  const H = 240;
  const m = { l: c.y_label ? 64 : 54, r: 14, t: 14, b: c.x_label ? 46 : 30 };
  const f = c.format ?? 'number';
  const ss = visible(c, hidden);
  const n = c.labels.length;
  // Stacked areas draw each series on top of the ones before it.
  const stack = area && c.stacked;
  const tops = ss.map((_, k) => c.labels.map((__, j) => (stack ? ss.slice(0, k + 1).reduce((a, s) => a + (s.values[j] ?? 0), 0) : ss[k].values[j])));
  const all = tops.flat().filter((v): v is number => v !== null && v !== undefined);
  const y = niceScale(Math.max(...all, 0) || 1, Math.min(0, ...all));
  const yAt = yAtOf(H, m, y);
  const xAt = (i: number) => m.l + (n === 1 ? (W - m.l - m.r) / 2 : (i * (W - m.l - m.r)) / (n - 1));
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - m.l - m.r) / 64))));
  const base = yAt(Math.max(y.lo, 0));
  return (
    <svg className="cv" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={c.title}>
      <Frame W={W} H={H} m={m} y={y} yText={(t) => short(t, f)} chart={c} />
      {c.labels.map((l, i) => (i % every ? null : <text key={i} x={xAt(i)} y={H - m.b + 16} textAnchor="middle"><title>{l}</title>{fitText(l, 64 * every)}</text>))}
      {ss.map((s, k) => {
        const col = colorOf(c.series?.length ? s.i : 0);
        const pts = tops[k].map((v, i) => (v === null || v === undefined ? null : [xAt(i), yAt(v)] as [number, number]));
        const segs: [number, number][][] = [];
        let cur: [number, number][] = [];
        pts.forEach((p) => { if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } });
        if (cur.length) segs.push(cur);
        const below = (i: number) => (stack && k > 0 ? yAt(tops[k - 1][i] ?? 0) : base);
        return (
          <g key={s.name}>
            {area && segs.map((g, gi) => {
              const idx = g.map((p) => pts.indexOf(p));
              const back = idx.slice().reverse().map((i) => `L${xAt(i)},${below(i)}`).join(' ');
              return <path key={`a${gi}`} className="ar" fill={col} d={`M${g[0][0]},${g[0][1]} ${g.slice(1).map((p) => `L${p[0]},${p[1]}`).join(' ')} ${back} Z`} />;
            })}
            {segs.map((g, gi) => <polyline key={`l${gi}`} className="ln" stroke={col} points={g.map((p) => p.join(',')).join(' ')} />)}
            {pts.map((p, i) => p && (
              <circle key={i} className="dot" stroke={col} cx={p[0]} cy={p[1]} r={n > 40 ? 2.5 : 4}>
                <title>{`${c.labels[i]}${multi(c) ? ` · ${s.name}` : ''}: ${fmt(s.values[i], f)}`}</title>
              </circle>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function PieChart({ c, donut }: { c: ReportChart; donut: boolean }) {
  const f = c.format ?? 'number';
  const slices = slicesOf(c);
  const total = slices.reduce((a, s) => a + s.value, 0);
  const R = 90, r = donut ? 54 : 0, cx = 100, cy = 100;
  let a0 = -Math.PI / 2;
  const at = (ang: number, rad: number) => [cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)];
  return (
    <div className="pie-wrap">
      <svg className="cv" viewBox="0 0 200 200" role="img" aria-label={c.title}>
        {slices.map((s, i) => {
          const a1 = a0 + (s.share / 100) * Math.PI * 2;
          const big = a1 - a0 > Math.PI ? 1 : 0;
          const [x0, y0] = at(a0, R), [x1, y1] = at(a1, R), [x2, y2] = at(a1, r), [x3, y3] = at(a0, r);
          const whole = slices.length === 1;
          const d = whole
            ? (r ? `M${cx - R},${cy} a${R},${R} 0 1,0 ${2 * R},0 a${R},${R} 0 1,0 ${-2 * R},0 M${cx - r},${cy} a${r},${r} 0 1,1 ${2 * r},0 a${r},${r} 0 1,1 ${-2 * r},0` : `M${cx - R},${cy} a${R},${R} 0 1,0 ${2 * R},0 a${R},${R} 0 1,0 ${-2 * R},0`)
            : r ? `M${x0},${y0} A${R},${R} 0 ${big} 1 ${x1},${y1} L${x2},${y2} A${r},${r} 0 ${big} 0 ${x3},${y3} Z` : `M${cx},${cy} L${x0},${y0} A${R},${R} 0 ${big} 1 ${x1},${y1} Z`;
          a0 = a1;
          return <path key={s.label} className="sl" d={d} fillRule="evenodd" fill={colorOf(i)} style={cssVars({ '--d': `${i * 70}ms` })}><title>{`${s.label}: ${fmt(s.value, f)} (${Math.round(s.share * 10) / 10}%)`}</title></path>;
        })}
        {donut && f !== 'percent' && <><text className="tot" x={cx} y={cy + 4} textAnchor="middle">{short(total, f)}</text><text x={cx} y={cy + 22} textAnchor="middle">total</text></>}
      </svg>
      <div className="lg col">
        {slices.map((s, i) => (
          <div key={s.label}><i style={cssVars({ '--c': colorOf(i) })} /><span title={s.label}>{s.label}</span><b>{fmt(s.value, f)}</b><small>{f === 'percent' ? '' : `${Math.round(s.share)}%`}</small></div>
        ))}
      </div>
    </div>
  );
}

function ScatterChart({ c, W, hidden, onToggle }: { c: ReportChart; W: number; hidden: Hidden; onToggle: (n: string) => void }) {
  const H = 280;
  const m = { l: 64, r: 14, t: 14, b: 46 };
  const points = c.points ?? [];
  const groups = [...new Set(points.map((p) => p.group ?? ''))];
  const shown = points.filter((p) => !hidden.includes(p.group ?? ''));
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x = niceScale(Math.max(...xs), Math.min(0, ...xs));
  const y = niceScale(Math.max(...ys), Math.min(0, ...ys));
  const yAt = yAtOf(H, m, y);
  const xAt = (v: number) => m.l + ((v - x.lo) / (x.hi - x.lo || 1)) * (W - m.l - m.r);
  const xEvery = Math.max(1, Math.ceil(x.ticks.length / Math.max(2, Math.floor((W - m.l - m.r) / 60))));
  return (
    <>
      <svg className="cv" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={c.title}>
        <Frame W={W} H={H} m={m} y={y} yText={(t) => short(t, c.y_format)} chart={c} />
        {x.ticks.map((t, i) => (i % xEvery ? null : <text key={t} className="mono" x={xAt(t)} y={H - m.b + 16} textAnchor="middle">{short(t, c.x_format)}</text>))}
        {shown.map((p, i) => (
          <circle key={i} className="pt" cx={xAt(p.x)} cy={yAt(p.y)} r={points.length > 500 ? 3 : 5.5} fill={colorOf(groups.indexOf(p.group ?? ''))} style={cssVars({ '--d': `${Math.min(i * 12, 600)}ms` })}>
            <title>{`${p.label ?? ''}${p.group ? `${p.label ? ' · ' : ''}${p.group}` : ''}\n${c.x_label ?? 'x'}: ${fmt(p.x, c.x_format)}\n${c.y_label ?? 'y'}: ${fmt(p.y, c.y_format)}`.trim()}</title>
          </circle>
        ))}
      </svg>
      {groups.length > 1 && <Legend names={groups.map((g) => g || 'No group')} hidden={hidden.map((h) => h || 'No group')} onToggle={(n) => onToggle(n === 'No group' ? '' : n)} />}
    </>
  );
}

function HistogramChart({ c, W }: { c: ReportChart; W: number }) {
  const H = 240;
  const m = { l: c.y_label ? 64 : 50, r: 14, t: 12, b: c.x_label ? 46 : 34 };
  const f = c.format ?? 'number';
  const bins = c.bins ?? [];
  const y = niceScale(Math.max(...c.values.map((v) => v ?? 0)) || 1);
  const yAt = yAtOf(H, m, y);
  const lo = bins[0], hi = bins[bins.length - 1];
  const xAt = (v: number) => m.l + ((v - lo) / (hi - lo || 1)) * (W - m.l - m.r);
  const every = Math.max(1, Math.ceil(bins.length / Math.max(2, Math.floor((W - m.l - m.r) / 56))));
  return (
    <svg className="cv" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={c.title}>
      <Frame W={W} H={H} m={m} y={y} yText={(t) => short(t)} chart={c} />
      {c.values.map((v, i) => (
        <rect key={i} className="bar" x={xAt(bins[i]) + 1} y={yAt(v ?? 0)} width={Math.max(xAt(bins[i + 1]) - xAt(bins[i]) - 2, 1)} height={yAt(0) - yAt(v ?? 0)} rx={3} fill={colorOf(0)} style={cssVars({ '--d': `${i * 50}ms` })}>
          <title>{`${fmt(bins[i], f)} – ${fmt(bins[i + 1], f)}: ${fmt(v)}`}</title>
        </rect>
      ))}
      {bins.map((b, i) => (i % every && i !== bins.length - 1 ? null : <text key={i} className="mono" x={xAt(b)} y={H - m.b + 16} textAnchor="middle">{short(b, f)}</text>))}
    </svg>
  );
}

function BoxChart({ c, W }: { c: ReportChart; W: number }) {
  const H = 250;
  const m = { l: c.y_label ? 70 : 64, r: 10, t: 12, b: 30 };
  const f = c.format ?? 'number';
  const boxes = c.boxes ?? [];
  const all = boxes.flatMap((b) => [b.min, b.max, ...b.outliers]);
  const y = niceScale(Math.max(...all), Math.min(0, ...all));
  const yAt = yAtOf(H, m, y);
  const band = (W - m.l - m.r) / boxes.length;
  const bw = Math.min(band * 0.42, 54);
  const every = Math.max(1, Math.ceil(40 / band));
  return (
    <svg className="cv" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={c.title}>
      <Frame W={W} H={H} m={m} y={y} yText={(t) => short(t, f)} chart={c} />
      {boxes.map((b, i) => {
        const cx = m.l + band * i + band / 2;
        return (
          <g key={i} style={cssVars({ '--c': colorOf(i), '--d': `${i * 60}ms` })}>
            <title>{`${b.label}\nMin ${fmt(b.min, f)} · Q1 ${fmt(b.q1, f)} · Median ${fmt(b.median, f)} · Q3 ${fmt(b.q3, f)} · Max ${fmt(b.max, f)}`}</title>
            <line className="wh" x1={cx} x2={cx} y1={yAt(b.max)} y2={yAt(b.q3)} />
            <line className="wh" x1={cx} x2={cx} y1={yAt(b.q1)} y2={yAt(b.min)} />
            <line className="wh" x1={cx - bw / 4} x2={cx + bw / 4} y1={yAt(b.max)} y2={yAt(b.max)} />
            <line className="wh" x1={cx - bw / 4} x2={cx + bw / 4} y1={yAt(b.min)} y2={yAt(b.min)} />
            <rect className="bx" x={cx - bw / 2} y={yAt(b.q3)} width={bw} height={Math.max(yAt(b.q1) - yAt(b.q3), 1)} rx={5} />
            <line className="md" x1={cx - bw / 2} x2={cx + bw / 2} y1={yAt(b.median)} y2={yAt(b.median)} />
            {b.outliers.map((o, k) => <circle key={k} className="ol" cx={cx} cy={yAt(o)} r={4}><title>{`Outlier: ${fmt(o, f)}`}</title></circle>)}
            {i % every === 0 && <text x={cx} y={H - m.b + 16} textAnchor="middle"><title>{b.label}</title>{fitText(b.label, band * every)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

/** The chart's numbers as a table. */
export function ChartTableView({ chart }: { chart: ReportChart }) {
  const t = tableOf(chart);
  return (
    <div className="tw">
      <table className="tbl">
        <thead><tr>{t.head.map((h, i) => <th key={i} className={h.num ? 'n' : undefined}>{h.text}</th>)}</tr></thead>
        <tbody>
          {t.rows.map((r, k) => <tr key={k}>{r.map((v, j) => <td key={j} className={t.head[j]?.num ? 'n' : undefined}>{v}</td>)}</tr>)}
          {t.more > 0 && <tr><td colSpan={t.head.length} className="muted">and {t.more.toLocaleString(bankLocale())} more points</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

/** A picture the pipeline made, shown as sent. */
function ImageChart({ c }: { c: ReportChart }) {
  const img = c.image!;
  const mime = img.format === 'svg' ? 'image/svg+xml' : `image/${img.format}`;
  return (
    <>
      <div className="img-chart"><img src={`data:${mime};base64,${img.data}`} alt={img.alt} loading="lazy" /></div>
      <div className="img-note"><ImageIcon size={14} aria-hidden="true" /><span>Picture made by the pipeline{c.note ? ` (${c.note})` : ''}. It is shown as sent: it won't change with dark mode and has no table view.</span></div>
    </>
  );
}

/** The drawing (or table) for a chart. */
export function ChartBody({ chart, view = 'chart', hidden: given, onToggle: toggleGiven }: { chart: ReportChart; view?: 'chart' | 'table'; hidden?: Hidden; onToggle?: (name: string) => void }) {
  const [ref, W] = useWidth();
  // On the Dashboard nobody above keeps the legend's state, so the chart keeps it.
  const [own, setOwn] = useState<Hidden>([]);
  const hidden = given ?? own;
  const onToggle = toggleGiven ?? ((name: string) => setOwn((h) => (h.includes(name) ? h.filter((x) => x !== name) : [...h, name])));
  let body: ReactNode;
  if (chart.type === 'image' && chart.image) body = <ImageChart c={chart} />;
  else if (!isKnown(chart)) {
    body = (
      <>
        <div className="fallback" data-testid="ds-chart-fallback"><TriangleAlert size={15} aria-hidden="true" /><span>The CRM doesn't draw <b>{chart.type}</b> charts, so the numbers are shown as a table. Use a supported type or send it as a picture.</span></div>
        <ChartTableView chart={chart} />
      </>
    );
  } else if (view === 'table') body = <ChartTableView chart={chart} />;
  else {
    const legend = multi(chart) && chart.type !== 'pie' && chart.type !== 'donut' ? <Legend names={chart.series!.map((s) => s.name)} hidden={hidden} onToggle={onToggle} /> : null;
    switch (chart.type) {
      case 'column': body = <><ColumnChart c={chart} W={W} hidden={hidden} />{legend}</>; break;
      case 'line': body = <><LineChart c={chart} W={W} hidden={hidden} area={false} />{legend}</>; break;
      case 'area': body = <><LineChart c={chart} W={W} hidden={hidden} area />{legend}</>; break;
      case 'pie': body = <PieChart c={chart} donut={false} />; break;
      case 'donut': body = <PieChart c={chart} donut />; break;
      case 'scatter': body = <ScatterChart c={chart} W={W} hidden={hidden} onToggle={onToggle} />; break;
      case 'histogram': body = <HistogramChart c={chart} W={W} />; break;
      case 'box': body = <BoxChart c={chart} W={W} />; break;
      default: body = <><BarChart c={chart} hidden={hidden} />{legend}</>;
    }
  }
  return <div ref={ref} className="chart-body">{body}</div>;
}

/** One chart card of a report: title, type, Chart / Table, how it was sent, pin. */
export function ChartCard({ chart, index, pinned, onPin, onCode, testId }: {
  chart: ReportChart; index: number; pinned?: boolean; onPin?: () => void; onCode?: () => void; testId?: string;
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [hidden, setHidden] = useState<Hidden>([]);
  useEffect(() => setHidden([]), [chart]);
  const drawn = isDrawn(chart);
  const toggle = (name: string) => setHidden((h) => (h.includes(name) ? h.filter((x) => x !== name) : [...h, name]));
  return (
    <section className={`ds-card chart${chart.width === 'full' ? ' full' : ''}`} style={cssVars({ '--d': `${index * 50}ms` })} data-testid={testId ?? `ds-chart-${index}`} data-type={chart.type}>
      <div className="chart-h">
        <div className="tt"><h3>{chart.title}</h3><span className="ty" title="Type in the report">{typeTag(chart)}</span></div>
        {drawn && (
          <div className="mini-seg">
            <button type="button" aria-pressed={view === 'chart'} onClick={() => setView('chart')}>Chart</button>
            <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}>Table</button>
          </div>
        )}
        {onCode && (
          <button type="button" className="btn btn-ghost sq" style={{ width: 32, height: 32, minHeight: 32 }} aria-label="How analysis.py sends this chart" title="How analysis.py sends this chart" onClick={onCode} data-testid={`ds-code-${index}`}>
            <Code size={15} aria-hidden="true" />
          </button>
        )}
        {drawn && onPin && (
          <button type="button" className={`btn btn-ghost sq${pinned ? ' pinned' : ''}`} style={{ width: 32, height: 32, minHeight: 32 }} aria-label={pinned ? 'Pinned to Dashboard: take it off' : 'Pin to Dashboard'} title={pinned ? 'Pinned to Dashboard' : 'Pin to Dashboard'} onClick={onPin} data-testid={`ds-pin-${index}`}>
            {pinned ? <Check size={15} aria-hidden="true" /> : <Pin size={15} aria-hidden="true" />}
          </button>
        )}
      </div>
      {chart.subtitle && <p className="chart-sub">{chart.subtitle}</p>}
      <ChartBody chart={chart} view={view} hidden={hidden} onToggle={toggle} />
    </section>
  );
}

