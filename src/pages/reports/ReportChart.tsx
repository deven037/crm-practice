/** A report's chart: bars, columns, line or donut, sized to the space it has. The table beside it holds the same numbers as buttons. */
import { CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { Field, ReportBody, Result, addsUp, figureText } from './reportLogic';

export const COLORS = ['#2f6fe0', '#1f9d63', '#c98a12', '#6d4fd6', '#0f97a8', '#d33a3a', '#d9467a', '#7a8699'];
const color = (i: number) => COLORS[i % COLORS.length];
export type Pick = (row: string | null, col: string | null) => void;

function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setW(Math.floor(el.clientWidth));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);
/** Round steps from 0 to just past the largest value (and below 0 when there are losses). */
export function ticksFor(min: number, max: number, whole = false): number[] {
  const lo = Math.min(0, min); const hi = Math.max(0, max);
  const span = hi - lo;
  if (!(span > 0)) return [0, 1];
  const p = 10 ** Math.floor(Math.log10(span / 4));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => span / k <= 4 && (!whole || Number.isInteger(k))) ?? Math.ceil(span);
  const out: number[] = [];
  for (let i = Math.floor(lo / step + 1e-9); ; i++) { const v = +(i * step).toPrecision(12); out.push(v); if (v >= hi) return out; }
}

interface Props { report: ReportBody; res: Result; fields: Field[]; m?: number; small?: boolean; onPick?: Pick }

export function ReportChart({ report: r, res, fields, m: at = 0, small = false, onPick }: Props) {
  const [ref, W] = useWidth();
  const mi = Math.min(at, r.ms.length - 1);
  const m = r.ms[mi];
  const cols = r.col && mi === 0 ? res.cols : [];
  const rows = res.rows;
  const say = (v: number | null | undefined) => figureText(m, v, fields);
  const vals = rows.map((x) => x.v[mi] ?? 0);
  const click = (row: string, col: string | null = null) => (onPick ? () => onPick(row, col) : undefined);
  const legend = cols.length > 0 && !small && (
    <div className="rp-legend">{cols.map((c, i) => <span key={c.key}><i style={{ background: color(i) }} />{c.label}</span>)}{res.moreCols > 0 && <span>and {res.moreCols} more not drawn</span>}</div>
  );

  let body = null;
  if (!rows.length) {
    body = <div className="rp-none"><BarChart3 size={22} aria-hidden="true" /><b>{r.row ? 'No records match' : 'Pick a group to draw a chart'}</b><span>{r.row ? 'Change a filter or the period.' : 'Without a group, the report shows figures only.'}</span></div>;
  } else if (r.show === 'bar' || (r.show === 'table' && small)) {
    const max = Math.max(...vals, 0) || 1;
    const stack = cols.length > 0 && addsUp(m);
    body = (
      <>
        {(small ? rows.slice(0, 5) : rows).map((x) => {
          const i = rows.indexOf(x);
          const inner = (
            <>
              <span title={x.label}>{x.label}</span>
              <span className="t">
                {stack ? x.cells!.map((v, k) => (v && v > 0 ? <i key={k} style={{ width: `${(100 * v) / max}%`, background: color(k) }} title={`${cols[k].label}: ${say(v)}`} /> : null)) : <i style={{ width: `${Math.max(0, (100 * vals[i]) / max)}%`, background: color(0) }} />}
              </span>
              <b>{say(x.v[mi])}</b>
            </>
          );
          return onPick ? <button type="button" className="rp-hb" key={x.key} onClick={click(x.key)}>{inner}</button> : <div className="rp-hb" key={x.key}>{inner}</div>;
        })}
        {legend}
      </>
    );
  } else if (r.show === 'donut') {
    const sum = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    let parts: { label: string; v: number; key: string | null }[] = rows.map((x, i) => ({ label: x.label, v: vals[i], key: x.key }));
    if (parts.length > 8) parts = [...parts.slice(0, 7), { label: 'Other', v: parts.slice(7).reduce((a, b) => a + b.v, 0), key: null }];
    let a = -Math.PI / 2;
    const pt = (q: number, rad: number) => `${(95 + Math.cos(q) * rad).toFixed(2)},${(95 + Math.sin(q) * rad).toFixed(2)}`;
    body = (
      <div className="rp-donut">
        <svg viewBox="0 0 190 190" style={{ width: small ? 120 : 190 }} role="img" aria-label={r.name}>
          {parts.map((p, k) => {
            const turn = Math.min(Math.max(0, p.v) / sum, 0.9999) * 2 * Math.PI;
            const b = a + turn; const big = turn > Math.PI ? 1 : 0;
            const d = `M${pt(a, 90)}A90,90 0 ${big} 1 ${pt(b, 90)}L${pt(b, 58)}A58,58 0 ${big} 0 ${pt(a, 58)}Z`;
            a = b;
            return <path key={p.label + k} className={onPick && p.key !== null ? 'hit' : undefined} d={d} fill={color(k)} stroke="var(--surface)" strokeWidth={2} onClick={p.key === null ? undefined : click(p.key)}><title>{`${p.label}: ${say(p.v)}`}</title></path>;
          })}
          <text x={95} y={small ? 103 : 101} textAnchor="middle" className="mid" style={{ fontSize: small ? 26 : 22 }}>{say(res.total[mi])}</text>
        </svg>
        <div className="rp-legend">
          {(small ? parts.slice(0, 4) : parts).map((p, k) => {
            const inner = <><i style={{ background: color(k) }} /><span>{p.label}</span><b>{say(p.v)}</b></>;
            return onPick && p.key !== null ? <button type="button" key={p.label + k} onClick={click(p.key)}>{inner}</button> : <div key={p.label + k}>{inner}</div>;
          })}
        </div>
      </div>
    );
  } else if (W > 0) {
    const H = small ? 130 : 270; const L = small ? 4 : 66; const B = 24; const T = 16;
    const line = r.show === 'line';
    const cells = rows.flatMap((x) => (x.cells ?? []).map((c) => c ?? 0));
    const split = cols.length > 0 && (line || !addsUp(m));
    const tk = ticksFor(Math.min(...(split ? cells : vals), 0), Math.max(...(split ? cells : vals), 0), m.op === 'count' || m.op === 'clink');
    const lo = tk[0]; const hi = tk[tk.length - 1];
    const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    const st = (W - L - 4) / rows.length; const x0 = (i: number) => L + st * (i + 0.5);
    const every = Math.max(1, Math.ceil(56 / st));
    const bw = Math.min(54, st * 0.66);
    const bar = (v: number) => ({ y: Math.min(y(v), y(0)), height: Math.max(0.5, Math.abs(y(v) - y(0))) });
    body = (
      <>
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={r.name || 'Chart'}>
          {!small && tk.map((t) => <g key={t}><line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="var(--border)" /><text x={L - 8} y={y(t) + 4} textAnchor="end">{say(t)}</text></g>)}
          {rows.map((x, i) => (i % every ? null : <text key={x.key} x={x0(i)} y={H - 6} textAnchor="middle">{cut(small ? x.label.replace(/ 20\d\d$/, '') : x.label, Math.max(3, Math.floor((st * every) / 7.2)))}<title>{x.label}</title></text>))}
          {line && (cols.length ? cols.map((_, k) => rows.map((x) => x.cells![k] ?? 0)) : [vals]).map((v, k) => (
            <g key={k}>
              <polyline fill="none" stroke={color(k)} strokeWidth={2.5} strokeLinejoin="round" points={v.map((q, i) => `${x0(i)},${y(q)}`).join(' ')} />
              {(!small || rows.length < 2) && v.map((q, i) => <circle key={i} className={onPick ? 'hit' : undefined} cx={x0(i)} cy={y(q)} r={4.5} fill={color(k)} stroke="var(--surface)" strokeWidth={2} onClick={click(rows[i].key, cols.length ? cols[k].key : null)}><title>{`${rows[i].label}${cols.length ? `, ${cols[k].label}` : ''}: ${say(q)}`}</title></circle>)}
            </g>
          ))}
          {!line && rows.map((x, i) => {
            if (!cols.length) {
              return (
                <g key={x.key}>
                  <rect className={onPick ? 'hit' : undefined} x={x0(i) - bw / 2} width={bw} {...bar(vals[i])} rx={4} fill={color(0)} onClick={click(x.key)}><title>{`${x.label}: ${say(x.v[mi])}`}</title></rect>
                  {!small && st > 58 && x.v[mi] !== null && <text className="v" x={x0(i)} y={y(Math.max(0, vals[i])) - 5} textAnchor="middle">{say(vals[i])}</text>}
                </g>
              );
            }
            let sum = 0;
            return (
              <g key={x.key}>
                {x.cells!.map((c, k) => {
                  if (!c) return null;
                  const w = bw / cols.length;
                  const box = split ? { x: x0(i) - bw / 2 + k * w, width: Math.max(1, w - 1), ...bar(c) } : { x: x0(i) - bw / 2, width: bw, y: y(sum + c), height: Math.max(0.5, y(sum) - y(sum + c) - 1.5) };
                  sum += c;
                  return <rect key={k} className={onPick ? 'hit' : undefined} rx={2} fill={color(k)} {...box} onClick={click(x.key, cols[k].key)}><title>{`${x.label}, ${cols[k].label}: ${say(c)}`}</title></rect>;
                })}
              </g>
            );
          })}
        </svg>
        {legend}
      </>
    );
  }
  return <div className="rp-plot" ref={ref} style={{ '--h': small ? '130px' : '60px' } as CSSProperties}>{body}</div>;
}
