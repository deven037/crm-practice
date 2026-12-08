/**
 * The chart contract for the bank's pipeline repo (design/v3/data-studio-charts.html, "Pipeline
 * contract"): every chart type the CRM draws, the fields of a chart, the methods.py helpers and
 * the rules, with a drawn example of each type.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { ChartCard } from './ChartView';
import { readCharts, ReportChart } from './dsCharts';
import { ChartCode } from './ReportPage';
import { GitHubIcon } from './dsUi';
import '../../styles/data-studio.css';

const TYPES: [string, string][] = [
  ['bar', 'Bars across'], ['column', 'Bars up'], ['line', 'Trend over time'], ['area', 'Filled trend'], ['pie', 'Share of a whole'],
  ['donut', 'Share, with total'], ['scatter', 'Two measures'], ['histogram', 'Spread of one measure'], ['box', 'Quartiles by group'], ['image', 'Any picture'],
];

const FIELDS: [string, string, string][] = [
  ['title', 'all', 'Card heading. Unique in the report; it is also how a pin finds the chart again.'],
  ['type', 'all', 'bar, column, line, area, pie, donut, scatter, histogram, box or image. Anything else is shown as a table with a note.'],
  ['labels', 'bar, column, line, area, pie, donut', 'Category or x-axis names, in order. Up to 60.'],
  ['values', 'bar, column, line, area, pie, donut, histogram', 'One number per label (per bin for histogram). null leaves a gap in a line.'],
  ['series', 'bar, column, line, area', 'Several sets: [{"name": "Won", "values": [...]}, ...]. Use instead of values. Up to 8; each gets a legend button.'],
  ['stacked', 'bar, column, area', 'true stacks the series instead of placing them side by side.'],
  ['points', 'scatter', '[{"x": 120000, "y": 80, "label": "Deal 4", "group": "Negotiation"}]. group colours the points. Up to 2,000.'],
  ['bins', 'histogram', 'Bin edges, one more than values: [0, 50000, 100000, ...].'],
  ['boxes', 'box', '[{"label", "min", "q1", "median", "q3", "max", "outliers": [...]}] one per group.'],
  ['image', 'image', '{"format": "png" | "svg" | "jpeg", "data": base64, "alt": text}. Up to 1 MB each; the whole report stays under 2 MB.'],
  ['format', 'all but image', 'number (default), money (the bank\'s currency) or percent. x_format and y_format for scatter.'],
  ['x_label, y_label', 'cartesian charts', 'Axis titles.'],
  ['width', 'all', '"full" spans the whole row (good for long timelines and scatter).'],
  ['subtitle, note', 'all', 'Optional line under the title; note is shown under pictures.'],
];

const HELPERS: [string, string][] = [
  ['bar_chart', 'bars across, one or more series, stacked'], ['column_chart', 'bars up, one or more series, stacked'], ['line_chart', 'one or more lines'],
  ['area_chart', 'filled lines'], ['pie_chart', 'pie, donut=True for a ring'], ['scatter_chart', 'x against y from a DataFrame'],
  ['histogram_chart', 'counts per range from a column'], ['box_chart', 'quartiles per group from a DataFrame'], ['image_chart', 'a matplotlib / seaborn figure as a picture'],
];

const STAGES = ['Qualification', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost'];
const MONTHS = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A small heat map, as a pipeline would send it from seaborn. */
function samplePicture(): string {
  const names = ['Amount', 'Probability', 'Days open'];
  const r = [[1, 0.32, -0.41], [0.32, 1, -0.62], [-0.41, -0.62, 1]];
  const cells = r.map((row, i) => row.map((v, j) => {
    const fill = v >= 0 ? `rgba(180,4,38,${v})` : `rgba(59,76,192,${-v})`;
    return `<rect x="${110 + j * 80}" y="${20 + i * 60}" width="78" height="58" fill="${fill}"/><text x="${149 + j * 80}" y="${54 + i * 60}" text-anchor="middle" fill="${Math.abs(v) > 0.5 ? '#fff' : '#222'}">${v.toFixed(2)}</text>`;
  }).join('') + `<text x="104" y="${54 + i * 60}" text-anchor="end">${names[i]}</text>`).join('');
  const foot = names.map((n, j) => `<text x="${149 + j * 80}" y="216" text-anchor="middle">${n}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 230" font-family="Arial" font-size="11"><rect width="360" height="230" fill="#fff"/>${cells}${foot}</svg>`;
  return btoa(svg);
}

function examples(): ReportChart[] {
  let s = 7;
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  const points = STAGES.flatMap((g, gi) => Array.from({ length: 6 }, (_, i) => ({
    x: Math.round(40000 + rnd() * 200000), y: Math.max(0, Math.min(100, Math.round([20, 35, 55, 100, 0][gi] + (rnd() - 0.5) * 20))), label: `Deal ${gi * 6 + i + 1}`, group: g,
  })));
  return readCharts([
    { title: 'Record count by Stage', type: 'bar', labels: STAGES, values: [5, 3, 7, 5, 5], y_label: 'Deals' },
    { title: 'Average Amount by Stage', type: 'column', labels: STAGES, values: [134000, 146667, 119429, 77000, 158000], format: 'money', y_label: 'Average amount' },
    { title: 'Won and lost by branch', type: 'column', labels: ['Mumbai', 'Pune', 'Delhi', 'Bengaluru'], series: [{ name: 'Won', values: [6, 4, 5, 7] }, { name: 'Lost', values: [3, 5, 2, 4] }], y_label: 'Deals' },
    { title: 'Pipeline value by stage and branch', type: 'bar', stacked: true, labels: STAGES.slice(0, 4), series: [{ name: 'Mumbai', values: [420000, 210000, 380000, 260000] }, { name: 'Pune', values: [180000, 150000, 260000, 120000] }, { name: 'Delhi', values: [240000, 90000, 200000, 210000] }], format: 'money' },
    { title: 'Deals created and won by month', type: 'line', width: 'full', labels: MONTHS, series: [{ name: 'Created', values: [31, 44, 39, 58, 72, 66] }, { name: 'Won', values: [9, 12, 11, 17, 24, 22] }], x_label: 'Month', y_label: 'Deals' },
    { title: 'Open pipeline value', type: 'area', labels: MONTHS, values: [2.1e6, 2.4e6, 2.2e6, 2.9e6, 3.4e6, 3.1e6], format: 'money', x_label: 'Month' },
    { title: 'Deals by Source', type: 'donut', labels: ['Referral', 'Website', 'Branch walk-in', 'Campaign', 'Partner'], values: [9, 7, 5, 3, 1] },
    { title: 'Win rate by product line', type: 'pie', labels: ['Home loans', 'Personal loans', 'Credit cards', 'Deposits'], values: [38, 27, 21, 14], format: 'percent' },
    { title: 'Amount against probability', type: 'scatter', width: 'full', points, x_label: 'Amount', y_label: 'Probability %', x_format: 'money' },
    { title: 'Spread of deal amounts', type: 'histogram', bins: [0, 50000, 100000, 150000, 200000, 250000], values: [3, 8, 7, 5, 2], format: 'money', y_label: 'Deals' },
    { title: 'Amount by Stage', type: 'box', format: 'money', boxes: [
      { label: 'Qualification', min: 57000, q1: 96000, median: 114000, q3: 171000, max: 209000, outliers: [] },
      { label: 'Proposal', min: 71000, q1: 98000, median: 146000, q3: 190000, max: 222000, outliers: [] },
      { label: 'Negotiation', min: 17000, q1: 57000, median: 113000, q3: 164000, max: 244000, outliers: [] },
      { label: 'Closed Won', min: 34000, q1: 52000, median: 67000, q3: 98000, max: 121000, outliers: [212000] },
      { label: 'Closed Lost', min: 88000, q1: 132000, median: 158000, q3: 191000, max: 208000, outliers: [] }] },
    { title: 'Correlation of numeric fields', type: 'image', image: { format: 'svg', data: samplePicture(), alt: 'Heat map: Probability falls as Days open grows (-0.62).' }, note: 'Made with seaborn in analysis.py' },
    { title: 'Deals by stage, as a funnel', type: 'funnel', labels: STAGES.slice(0, 4), values: [25, 18, 12, 5] },
  ]).charts;
}

export function ChartContract() {
  const charts = useMemo(examples, []);
  const [code, setCode] = useState<ReportChart | null>(null);
  const goto = (type: string) => {
    const el = document.querySelector(`[data-testid="ds-example-${type}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  return (
    <div className="ds3" data-testid="ds-contract-page">
      <Link className="back" to="/data-studio"><ArrowLeft size={15} aria-hidden="true" />Data Studio</Link>
      <div className="rp-h">
        <div>
          <span className="eyebrow">For your pipeline repo</span>
          <h2>Pipeline chart contract</h2>
          <div className="rp-meta"><span><GitHubIcon size={13} />crm-data-science-lab · methods/methods.py</span></div>
        </div>
      </div>
      <div className="ref">
        <section className="ds-card">
          <h3>Chart types the CRM draws</h3>
          <p>Pick one and the report shows it in the bank's colours, in light and dark, with Chart / Table and pinning.</p>
          <div className="types">
            {TYPES.map(([t, d]) => <button key={t} type="button" onClick={() => goto(t)} data-testid={`ds-type-${t}`}><b>{t}</b><span>{d}</span></button>)}
          </div>
        </section>
        <section className="ds-card" style={{ padding: 0 }}>
          <div style={{ padding: '18px 20px 6px' }}><h3>Fields of a chart</h3><p>Each item of <b>charts</b> in the JSON that analysis.py prints.</p></div>
          <div className="tw"><table className="tbl"><thead><tr><th>Field</th><th>Used by</th><th>Meaning</th></tr></thead>
            <tbody>{FIELDS.map(([a, b, c]) => <tr key={a}><td>{a}</td><td className="muted">{b}</td><td>{c}</td></tr>)}</tbody></table></div>
        </section>
        <section className="ds-card">
          <h3>Helpers in methods.py</h3>
          <p>You build the data with pandas; the helper returns a checked chart. They refuse bad input (lengths that don't match, NaN) with a clear message naming the chart, instead of sending a broken one.</p>
          <div className="tw"><table className="tbl"><tbody>{HELPERS.map(([a, b]) => <tr key={a}><td>{a}()</td><td>{b}</td></tr>)}</tbody></table></div>
        </section>
        <section className="ds-card">
          <h3>Rules</h3>
          <ul className="rules">
            <li>A chart the CRM can't read (missing labels, lengths that don't match) is left out and named in the Log tab, so one bad chart never breaks the report.</li>
            <li>Pie and donut show at most 8 slices; the rest are joined as <b>Other</b>.</li>
            <li>Every drawn type can be pinned to the Dashboard. Pictures and types the CRM doesn't draw stay in the report.</li>
            <li>Older reports keep working: a chart with only labels and values and type bar or line looks exactly as before.</li>
          </ul>
        </section>
      </div>
      <div className="sec-t"><h3>Examples</h3><span className="muted">Sample data; press {'{ }'} on a chart to see what analysis.py sends.</span></div>
      <div className="charts" style={{ marginTop: 0 }}>
        {charts.map((c, i) => (
          <ChartCard key={c.title} chart={c} index={i} onCode={() => setCode(c)} testId={`ds-example-${c.type}${charts.findIndex((x) => x.type === c.type) === i ? '' : `-${i}`}`} />
        ))}
      </div>
      {code && <ChartCode chart={code} onClose={() => setCode(null)} />}
    </div>
  );
}
