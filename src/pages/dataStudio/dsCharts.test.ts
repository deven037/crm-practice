import { describe, expect, it } from 'vitest';
import { chartJson, fitText, isDrawn, niceScale, pythonFor, readChart, readCharts, ReportChart, short, slicesOf, tableOf, typeTag } from './dsCharts';
import { readReport } from './dsReport';

const ok = (raw: unknown) => {
  const r = readChart(raw);
  if ('error' in r) throw new Error(r.error);
  return r.chart;
};
const bad = (raw: unknown) => {
  const r = readChart(raw);
  return 'error' in r ? r.error : null;
};

describe('reading report charts', () => {
  it('keeps older bar and line charts as they were', () => {
    expect(ok({ title: 'Record count by Stage', type: 'bar', labels: ['Won', 'Lost'], values: [2, '1'] })).toEqual({ title: 'Record count by Stage', type: 'bar', labels: ['Won', 'Lost'], values: [2, 1] });
    expect(ok({ title: 'Trend', labels: ['a'], values: [1] }).type).toBe('bar');
    expect(ok({ title: 'Old pin', type: 'bar', labels: ['a'], values: [1], money: true }).format).toBe('money');
  });

  it('reads series, stacking, formats and labels', () => {
    const c = ok({ title: 'Won and lost', type: 'column', labels: ['Pune', 'Delhi'], series: [{ name: 'Won', values: [1, 2] }, { name: 'Lost', values: [3, 4] }], stacked: true, format: 'money', y_label: 'Deals', width: 'full', subtitle: 'This year' });
    expect(c.series).toHaveLength(2);
    expect(c).toMatchObject({ stacked: true, format: 'money', y_label: 'Deals', width: 'full', subtitle: 'This year' });
    expect(typeTag(c)).toBe('column · stacked');
    expect(typeTag({ ...c, stacked: undefined })).toBe('column · 2 series');
    expect(ok({ title: 'l', type: 'line', labels: ['a'], series: [{ name: 's', values: [1] }], stacked: true }).stacked).toBeUndefined();
  });

  it('lets lines and areas have gaps, but not bars', () => {
    expect(ok({ title: 'l', type: 'line', labels: ['a', 'b', 'c'], values: [1, null, 3] }).values).toEqual([1, null, 3]);
    expect(bad({ title: 'b', type: 'bar', labels: ['a', 'b'], values: [1, null] })).toMatch(/not a number/);
  });

  it('reads scatter, histogram, box and picture charts', () => {
    const s = ok({ title: 's', type: 'scatter', points: [{ x: 1, y: 2, label: 'Deal 1', group: 'Won' }, { x: '3', y: 4 }], x_format: 'money' });
    expect(s.points).toEqual([{ x: 1, y: 2, label: 'Deal 1', group: 'Won' }, { x: 3, y: 4 }]);
    expect(s.x_format).toBe('money');
    expect(ok({ title: 'h', type: 'histogram', bins: [0, 10, 20], values: [3, 4] }).bins).toEqual([0, 10, 20]);
    expect(ok({ title: 'b', type: 'box', boxes: [{ label: 'All', min: 1, q1: 2, median: 3, q3: 4, max: 5, outliers: [9, 'x'] }] }).boxes![0].outliers).toEqual([9]);
    const img = ok({ title: 'i', type: 'image', image: { format: 'svg', data: 'PHN2Zz4=\n', alt: 'A heat map' }, note: 'seaborn' });
    expect(img.image).toEqual({ format: 'svg', data: 'PHN2Zz4=', alt: 'A heat map' });
    expect(isDrawn(img)).toBe(false);
  });

  it('keeps a type the CRM does not draw, for the table', () => {
    const c = ok({ title: 'Funnel', type: 'Funnel', labels: ['a', 'b'], values: [2, 1] });
    expect(c.type).toBe('funnel');
    expect(isDrawn(c)).toBe(false);
  });

  it('refuses charts it cannot read, saying why', () => {
    expect(bad({ type: 'bar', labels: ['a'], values: [1] })).toBe('it has no title');
    expect(bad({ title: 'x', type: 'bar', labels: ['a', 'b'], values: [1] })).toBe('2 labels but 1 values');
    expect(bad({ title: 'x', type: 'bar', labels: [], values: [] })).toBe('labels is missing');
    expect(bad({ title: 'x', type: 'bar', labels: Array.from({ length: 61 }, String), values: Array(61).fill(1) })).toMatch(/61 labels/);
    expect(bad({ title: 'x', type: 'column', labels: ['a'], series: Array.from({ length: 9 }, (_, i) => ({ name: `s${i}`, values: [1] })) })).toMatch(/9 series/);
    expect(bad({ title: 'x', type: 'pie', labels: ['a'], values: [-1] })).toMatch(/negative/);
    expect(bad({ title: 'x', type: 'scatter', points: [{ x: 1 }] })).toMatch(/x or y/);
    expect(bad({ title: 'x', type: 'scatter', points: Array(2001).fill({ x: 1, y: 1 }) })).toMatch(/2001 points/);
    expect(bad({ title: 'x', type: 'histogram', bins: [0, 10], values: [1, 2] })).toMatch(/one more edge/);
    expect(bad({ title: 'x', type: 'histogram', bins: [0, 10, 5], values: [1, 2] })).toMatch(/go up/);
    expect(bad({ title: 'x', type: 'box', boxes: [{ label: 'a', min: 5, q1: 2, median: 3, q3: 4, max: 6 }] })).toMatch(/not in order/);
    expect(bad({ title: 'x', type: 'image', image: { format: 'gif', data: 'AAAA' } })).toMatch(/png, svg or jpeg/);
    expect(bad({ title: 'x', type: 'image', image: { format: 'png', data: '<script>' } })).toMatch(/base64/);
    expect(bad({ title: 'x', type: 'image', image: { format: 'png', data: 'A'.repeat(1_400_001) } })).toMatch(/1 MB/);
  });

  it('leaves bad charts out, logs them, and keeps titles unique', () => {
    const { charts, dropped } = readCharts([
      { title: 'Deals', type: 'bar', labels: ['a'], values: [1] },
      { title: 'Broken', type: 'bar', labels: ['a', 'b'], values: [1] },
      { title: 'Deals', type: 'line', labels: ['a'], values: [2] },
      'nonsense',
    ]);
    expect(charts.map((c) => c.title)).toEqual(['Deals', 'Deals (2)']);
    expect(dropped).toEqual(['Chart "Broken" was left out: 2 labels but 1 values.', 'Chart number 4 was left out: it is not an object.']);
    const report = readReport({ charts: [{ title: 'Broken', labels: [] }], logs: ['Analysed 3 rows.'] });
    expect(report.charts).toEqual([]);
    expect(report.logs).toEqual(['Analysed 3 rows.', 'Chart "Broken" was left out: labels is missing.']);
  });
});

describe('drawing maths', () => {
  it('makes round axis ticks', () => {
    expect(niceScale(7)).toEqual({ lo: 0, hi: 8, ticks: [0, 2, 4, 6, 8] });
    expect(niceScale(158000).ticks).toEqual([0, 50000, 100000, 150000, 200000]);
    expect(niceScale(100, 0).hi).toBe(100);
    const neg = niceScale(30, -12);
    expect(neg.lo).toBeLessThanOrEqual(-12);
    expect(neg.ticks).toContain(0);
    expect(niceScale(0, 0)).toMatchObject({ lo: 0, hi: 1 });
    expect(niceScale(5, 5).hi).toBeGreaterThan(5);
  });

  it('joins pie slices past eight as Other and skips empty ones', () => {
    const labels = Array.from({ length: 10 }, (_, i) => `S${i}`);
    const slices = slicesOf({ title: 'p', type: 'pie', labels, values: [10, 9, 8, 7, 6, 5, 4, 3, 2, 0] });
    expect(slices).toHaveLength(8);
    expect(slices[7]).toMatchObject({ label: 'Other', value: 5 });
    expect(Math.round(slices.reduce((a, s) => a + s.share, 0))).toBe(100);
  });

  it('shortens numbers and labels', () => {
    expect(short(250000)).toBe('2.5L');
    expect(short(12_000)).toBe('12k');
    expect(short(30_000_000)).toBe('3Cr');
    expect(short(38, 'percent')).toBe('38%');
    expect(fitText('Branch walk-in customers', 50)).toBe('Branch…');
    expect(fitText('Won', 50)).toBe('Won');
  });
});

describe('table view', () => {
  it('lists each series as a column', () => {
    const t = tableOf(ok({ title: 'w', type: 'column', labels: ['Pune'], series: [{ name: 'Won', values: [1] }, { name: 'Lost', values: [2] }], x_label: 'Branch' }));
    expect(t.head.map((h) => h.text)).toEqual(['Branch', 'Won', 'Lost']);
    expect(t.rows).toEqual([['Pune', '1', '2']]);
  });

  it('shows ranges, quartiles, shares and the first points', () => {
    expect(tableOf(ok({ title: 'h', type: 'histogram', bins: [0, 10, 20], values: [3, 4] })).rows).toEqual([['0 – 10', '3'], ['10 – 20', '4']]);
    expect(tableOf(ok({ title: 'b', type: 'box', boxes: [{ label: 'All', min: 1, q1: 2, median: 3, q3: 4, max: 5, outliers: [9] }] })).rows[0]).toEqual(['All', '1', '2', '3', '4', '5', '1']);
    expect(tableOf(ok({ title: 'p', type: 'donut', labels: ['a', 'b'], values: [1, 3] })).rows).toEqual([['a', '1', '25%'], ['b', '3', '75%']]);
    const many = tableOf(ok({ title: 's', type: 'scatter', points: Array.from({ length: 60 }, (_, i) => ({ x: i, y: i })) }));
    expect(many.rows).toHaveLength(50);
    expect(many.more).toBe(10);
  });
});

describe('how analysis.py sends a chart', () => {
  const won: ReportChart = ok({ title: 'Won and lost', type: 'column', labels: ['Pune'], series: [{ name: 'Won', values: [1] }, { name: 'Lost', values: [2] }], y_label: 'Deals' });

  it('shows the report item without what the CRM adds', () => {
    const json = chartJson(won);
    expect(JSON.parse(json)).toEqual({ title: 'Won and lost', type: 'column', labels: ['Pune'], series: [{ name: 'Won', values: [1] }, { name: 'Lost', values: [2] }], y_label: 'Deals' });
    const img = chartJson(ok({ title: 'i', type: 'image', image: { format: 'png', data: 'AAAA', alt: 'pic' } }));
    expect(img).toContain('(base64, 0 KB)');
    expect(img).not.toContain('AAAA');
    expect(chartJson(ok({ title: 's', type: 'scatter', points: Array.from({ length: 5 }, (_, i) => ({ x: i, y: i })) }))).toContain('… 2 more points');
  });

  it('names the methods.py helper', () => {
    expect(pythonFor(won).replace(/\s*\n\s*/g, ' ')).toBe('charts.append(column_chart("Won and lost", labels, series={"Won": ..., "Lost": ...}, y_label="Deals"))');
    expect(pythonFor(ok({ title: 'Deals by Source', type: 'donut', labels: ['a'], values: [1] }))).toBe('charts.append(pie_chart("Deals by Source", labels, values, donut=True))');
    expect(pythonFor(ok({ title: 'B', type: 'box', boxes: [{ label: 'a', min: 1, q1: 1, median: 1, q3: 1, max: 1 }, { label: 'b', min: 1, q1: 1, median: 1, q3: 1, max: 1 }] }))).toContain('by="Group"');
    expect(pythonFor(ok({ title: 'F', type: 'funnel', labels: ['a'], values: [1] }))).toMatch(/not a chart type the CRM draws/);
    const long = pythonFor(ok({ title: 'Amount against probability', type: 'scatter', points: [{ x: 1, y: 2, label: 'a', group: 'g' }], x_label: 'Amount', y_label: 'Probability', x_format: 'money', width: 'full' }));
    expect(long.split('\n').length).toBeGreaterThan(1);
    expect(long).toContain('x_format="money"');
  });
});
