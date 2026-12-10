import { describe, expect, it } from 'vitest';
import type { CustomFieldDef } from '../../types';
import {
  ago, canSend, cell, choicesOf, emptyLookups, fieldsFor, filterReady, matches, nameOk, opsFor, parseAmount, profile, sizeText, toName, took,
} from './dsLogic';
import { boxFor, delta, isMoney, partsOf, readReport, rowsBeforeAfter, tiles } from './dsReport';
import { stepsOf } from './RunPage';
import type { RunDetail } from './dsApi';

const L = emptyLookups();
L.users.set('u1', { id: 'u1', name: 'Riya Rep', branchId: 'b1' } as never);
L.units.set('b1', { id: 'b1', name: 'Baner' } as never);
L.accounts.set('a1', { id: 'a1', name: 'Shree Auto', industry: 'Manufacturing' } as never);

const deals = [
  { id: 'd1', name: 'Kapoor home', amount: 500000, stage: 'Won', probability: 100, ownerId: 'u1', accountId: 'a1', closeDate: '2026-11-03T00:00:00.000Z', createdAt: '2026-10-01T10:00:00.000Z' },
  { id: 'd2', name: 'Qureshi car', amount: 90000, stage: 'Lost', probability: 0, ownerId: 'u1', accountId: null, closeDate: null, createdAt: '2026-11-01T10:00:00.000Z' },
  { id: 'd3', name: 'Qureshi car', amount: 90000, stage: 'Lost', probability: 0, ownerId: 'u1', accountId: null, closeDate: null, createdAt: '2026-11-01T10:00:00.000Z' },
];
const field = (key: string) => fieldsFor('deals').find((f) => f.key === key)!;

describe('fields', () => {
  it('offers a module\'s own fields, custom fields and fields from related records', () => {
    const custom = [{ id: 'c1', module: 'deals', key: 'ltv', label: 'LTV %', type: 'number' }, { id: 'c2', module: 'deals', key: 'doc', label: 'Doc', type: 'file' }] as CustomFieldDef[];
    const all = fieldsFor('deals', custom);
    expect(all.map((f) => f.key)).toContain('cf.ltv');
    expect(all.map((f) => f.key)).not.toContain('cf.doc');
    expect(all.find((f) => f.key === 'cf.ltv')!.kind).toBe('n');
    expect(all.filter((f) => f.via).map((f) => f.label)).toEqual(['Account name', 'Account industry', 'Owner name', 'Owner branch', 'Campaign name']);
  });

  it('reads values as they go into the CSV', () => {
    expect(cell(field('amount'), deals[0], L)).toBe(500000);
    expect(cell(field('closeDate'), deals[0], L)).toBe('2026-11-03');
    expect(cell(field('closeDate'), deals[1], L)).toBeNull();
    expect(cell(field('owner.branch'), deals[0], L)).toBe('Baner');
    expect(cell(field('account.industry'), deals[1], L)).toBeNull();
    const yes = fieldsFor('products').find((f) => f.key === 'active')!;
    expect(cell(yes, { active: true }, L)).toBe('Yes');
    const total = fieldsFor('quotes').find((f) => f.key === 'total')!;
    expect(cell(total, { lineItems: [{ quantity: 2, unitPrice: 100, discountPct: 10 }] }, L)).toBe(180);
  });
});

describe('filters', () => {
  it('reads amounts in lakh and crore', () => {
    expect(parseAmount('50 lakh')).toBe(5_000_000);
    expect(parseAmount('2cr')).toBe(20_000_000);
    expect(parseAmount('1,20,000')).toBe(120000);
    expect(parseAmount('75k')).toBe(75000);
    expect(parseAmount('lots')).toBeNaN();
  });

  it('applies each test and skips unfinished filters', () => {
    expect(opsFor('m')).toContain('over');
    expect(matches({ field: 'amount', op: 'over', value: '1 lakh' }, field('amount'), deals[0], L)).toBe(true);
    expect(matches({ field: 'amount', op: 'over', value: '1 lakh' }, field('amount'), deals[1], L)).toBe(false);
    expect(matches({ field: 'stage', op: 'is', value: 'won' }, field('stage'), deals[0], L)).toBe(true);
    expect(matches({ field: 'stage', op: 'is not', value: 'Won' }, field('stage'), deals[1], L)).toBe(true);
    expect(matches({ field: 'closeDate', op: 'after', value: '2026-11-01' }, field('closeDate'), deals[0], L)).toBe(true);
    expect(matches({ field: 'closeDate', op: 'is empty', value: '' }, field('closeDate'), deals[1], L)).toBe(true);
    expect(matches({ field: 'name', op: 'contains', value: 'kap' }, field('name'), deals[0], L)).toBe(true);
    expect(filterReady({ field: 'amount', op: 'over', value: '' }, field('amount'))).toBe(false);
    expect(filterReady({ field: 'amount', op: 'over', value: 'abc' }, field('amount'))).toBe(false);
    expect(filterReady({ field: 'amount', op: 'contains', value: '1' }, field('amount'))).toBe(false);
    expect(choicesOf(field('stage'), deals, L)).toEqual(['Lost', 'Won']);
  });
});

describe('the dataset before it is sent', () => {
  it('counts rows, empty values and duplicates, and says what to fix', () => {
    const p = profile('deals', ['name', 'amount', 'stage', 'closeDate'], [], deals, L);
    expect(p.rows).toHaveLength(3);
    expect(p.table[0]).toEqual(['Kapoor home', 500000, 'Won', '2026-11-03']);
    expect(p.duplicates).toBe(1);
    expect(p.filled[3]).toBeCloseTo(1 / 3);
    expect(p.checks.map((c) => c.title)).toEqual(['Close date is empty in 67% of rows', '1 row looks the same']);
    expect(canSend(p)).toBe(true);
    expect(p.bytes).toBeGreaterThan(0);
  });

  it('blocks a dataset with no fields or no rows, and suggests number and picklist fields', () => {
    expect(canSend(profile('deals', [], [], deals, L))).toBe(false);
    const none = profile('deals', ['name'], [{ field: 'stage', op: 'is', value: 'Open' }], deals, L);
    expect(none.rows).toHaveLength(0);
    expect(canSend(none)).toBe(false);
    const titles = profile('deals', ['name'], [], deals.slice(0, 1), L).checks.map((c) => c.sub);
    expect(titles).toContain('Add one to get averages, spread and outliers in the report.');
    expect(titles).toContain('Add Stage to get counts by category.');
    const half = profile('deals', ['name'], [{ field: 'amount', op: 'over', value: '' }], deals, L);
    expect(half.skippedFilters).toBe(1);
    expect(half.rows).toHaveLength(3);
  });

  it('checks names the pipeline accepts', () => {
    expect(nameOk('home-loans_2')).toBe(true);
    expect(nameOk('-home')).toBe(false);
    expect(nameOk('home loans')).toBe(false);
    expect(toName(' Home loans Q4! ')).toBe('Home-loans-Q4');
  });

  it('writes sizes and times', () => {
    expect(sizeText(512)).toBe('1 KB');
    expect(sizeText(3 * 1048576)).toBe('3.0 MB');
    expect(took('2026-12-08T10:00:00Z', '2026-12-08T10:00:46Z')).toBe('46s');
    expect(took('2026-12-08T10:00:00Z', '2026-12-08T10:02:05Z')).toBe('2m 5s');
    expect(ago('2026-12-07T10:00:00Z', Date.parse('2026-12-08T10:00:00Z'))).toBe('yesterday');
  });
});

const REPORT = {
  title: 'Deals dataset analysis',
  summary: [{ label: 'Input rows', value: 210 }, { label: 'Missing values', value: 40 }, { label: 'Amount total', value: 900000 }, { label: 'Stage categories', value: 6 }],
  charts: [{ title: 'Record count by Stage', type: 'bar', labels: ['Won', 'Lost'], values: [120, 90] }, { title: 'Average Amount by Stage', type: 'bar', labels: ['Won'], values: [5] }, { title: 'bad', labels: ['a'], values: [] }],
  tables: [
    { title: 'Stage distribution', columns: ['Category', 'Count', 'Percentage of rows'], rows: [['Won', 120, 57.14]] },
    { title: 'Data cleaning summary', columns: ['Metric', 'Value'], rows: [['Original rows', 210], ['Final rows', 207], ['Removed rows', 3]] },
    { title: 'Central tendency and position', columns: ['Column', 'Count', 'Mean', 'Median', 'Mode', 'P10', 'Q1 / P25', 'Q2 / P50', 'Q3 / P75', 'P90'], rows: [['Amount', 207, 50, 40, 30, 10, 20, 40, 60, 90]] },
    { title: 'Spread and outliers', columns: ['Column', 'Minimum', 'Maximum', 'Range', 'Variance', 'Std dev', 'IQR', 'Lower fence', 'Upper fence', 'Outlier count'], rows: [['Amount', 0, 100, 100, 9, 3, 40, -40, 120, 2]] },
    { title: 'Missing Value Table', columns: ['Column', 'Missing Count', 'Missing Percentage'], rows: [['Close date', 40, 19.32]] },
    { title: 'Something new', columns: ['A'], rows: [[1]] },
  ],
  logs: ['Analyzed 210 rows across 9 columns.'],
};

describe('the report analysis.py sends back', () => {
  it('keeps what is well formed and sorts the tables into tabs', () => {
    const r = readReport(REPORT);
    expect(r.charts).toHaveLength(2);
    const parts = partsOf(r);
    expect(parts.distribution).toHaveLength(1);
    expect(parts.central?.title).toBe('Central tendency and position');
    expect(parts.cleaning?.title).toBe('Data cleaning summary');
    expect(parts.missing?.title).toBe('Missing Value Table');
    expect(parts.other.map((t) => t.title)).toEqual(['Something new']);
    expect(rowsBeforeAfter(r, parts)).toEqual({ before: 210, after: 207 });
    expect(boxFor('Amount', parts.spread!, parts.central)).toEqual({ min: 0, q1: 20, median: 40, q3: 60, max: 100 });
    expect(readReport(null)).toEqual({ title: undefined, summary: [], charts: [], tables: [], logs: [] });
  });

  it('compares figures with the last run, red when a lower-is-better figure rises', () => {
    expect(delta(110, 100, 'Input rows')).toEqual({ cls: 'up', text: '▲ 10% vs last run' });
    expect(delta(50, 40, 'Missing values')).toEqual({ cls: 'bad-up', text: '▲ 25% vs last run' });
    expect(delta(30, 40, 'Missing values')!.cls).toBe('good-dn');
    expect(delta(6, 6, 'Stage categories')!.text).toBe('same as last run');
    expect(delta(5, undefined, 'x')).toBeNull();
    const t = tiles(readReport(REPORT), [{ label: 'Input rows', value: 200 }], ['Amount']);
    expect(t[0].delta?.cls).toBe('up');
    expect(t[1].delta).toBeNull();
    expect(t[2].money).toBe(true);
    expect(tiles(readReport(REPORT), null, [])[0].delta).toBeNull();
  });

  it('knows which figures are money', () => {
    expect(isMoney('Amount total', ['Amount'])).toBe(true);
    expect(isMoney('Average Amount by Stage', ['Amount'])).toBe(true);
    expect(isMoney('Record count by Stage', ['Amount'])).toBe(false);
  });
});

describe('the steps of a run', () => {
  const run = (over: Partial<RunDetail>): RunDetail => ({
    id: 'r1', name: 'home', module: 'deals', datasetId: null, startedById: 'u1', startedBy: 'Riya', again: false, keep: true, rows: 10, cols: 3,
    moneyColumns: [], status: 'queued', createdAt: '2026-12-08T10:00:00Z', previous: null, workflow_url: '', ...over,
  });
  it('marks each step with when it was reached', () => {
    const s = stepsOf(run({ dispatchedAt: '2026-12-08T10:00:01Z' }), null);
    // Bank staff get no pipeline details, so the steps say what happens, not where (H4).
    expect(s.map((x) => x.title)).toEqual(['Queued in the CRM', 'Sent for analysis', 'Dataset fetched', 'Analysing', 'Report received', 'Cleaned dataset saved']);
    const admin = stepsOf(run({}), { script: 'analysis.py', ref: 'main', artifact_days: 90 });
    expect(admin.map((x) => x.title)).toEqual(['Queued in the CRM', 'Sent to GitHub Actions', 'Dataset fetched', 'Running analysis.py', 'Report received', 'Cleaned dataset saved']);
    expect(s.map((x) => Boolean(x.at))).toEqual([true, true, false, false, false, false]);
    const done = stepsOf(run({ status: 'complete', fetchedAt: 'x', dispatchedAt: 'x', completedAt: '2026-12-08T10:00:40Z', artifactId: 4 }), null);
    expect(done.every((x) => x.at)).toBe(true);
  });
  it('says nothing is sent when a saved file is analysed again, and saves nothing new', () => {
    const s = stepsOf(run({ again: true, keep: false }), null);
    expect(s).toHaveLength(5);
    expect(s[0].sub).toMatch(/Nothing is sent/);
    expect(s[2].title).toBe('Saved file opened');
  });
});
