import { describe, expect, it } from 'vitest';
import { cleanLayout } from '../dashboard/dashLogic';
import { ticksFor } from './ReportChart';
import { asView, blankReport, changeText, chartTitle, condText, Field, fieldsOf, figureName, figureText, groupDays, ModuleInfo, needsValue, newCond, previewOf, problems, Report, ReportBody, Result, tidy, typeOff } from './reportLogic';
import { pinnedIn } from './reportStore';

const f = (key: string, label: string, type: Field['type'], options?: string[]): Field => ({ key, label, type, options });
const MODULES: ModuleInfo[] = [
  { key: 'deals', canExport: true, links: [{ key: 'accountId', module: 'accounts', kind: 'one' }], fields: [f('stage', 'Stage', 'pick', ['Qualification', 'Closed Won']), f('amount', 'Amount', 'money'), f('ownerId', 'Owner', 'user'), f('branch', 'Branch', 'branch'), f('closeDate', 'Close date', 'date'), f('createdAt', 'Created', 'date')] },
  { key: 'accounts', canExport: false, links: [{ key: 'deals.accountId', module: 'deals', kind: 'many' }], fields: [f('industry', 'Industry', 'pick', ['Energy', 'Retail']), f('employees', 'Employees', 'number'), f('createdAt', 'Created', 'date')] },
];
const deals = (o: Partial<ReportBody> = {}): ReportBody => ({ ...blankReport(MODULES, 'deals'), name: 'R', ...o });
const res = (o: Partial<Result> = {}): Result => ({ range: { a: '2026-04-01', b: '2026-12-23' }, compared: null, count: 1, groups: 1, moreCols: 0, cols: [], rows: [], total: [1], chg: null, ...o });

describe('a report that holds together', () => {
  it('starts with something to look at', () => {
    expect(blankReport(MODULES, 'deals')).toMatchObject({ row: 'stage', dateF: 'createdAt', period: 'fy', show: 'bar', ms: [{ op: 'count' }], share: { mode: 'me' } });
    expect(blankReport(MODULES, 'accounts').period).toBe('all');
  });
  it('drops what a removed link leaves behind', () => {
    const r = tidy(deals({ link: '', row: 'x.industry', col: 'stage', conds: [{ f: 'x.industry', op: 'in', v: ['Energy'] }], ms: [{ op: 'sum', f: 'x.employees', v: '' }, { op: 'clink', f: '', v: '' }] }), MODULES);
    expect(r).toMatchObject({ row: '', col: '', conds: [], show: 'table', ms: [{ op: 'sum', f: 'amount' }] });
  });
  it('names linked fields after their record', () => {
    expect(fieldsOf(MODULES, { mod: 'deals', link: 'accountId' }).find((x) => x.key === 'x.industry')?.label).toBe('Account · Industry');
  });
  it('keeps comparing and records without links only where they fit', () => {
    expect(tidy(deals({ period: 'lastfy', cmp: true }), MODULES).cmp).toBe(false);
    expect(tidy(deals({ link: 'accountId', also: true }), MODULES).also).toBe(false);
  });
  it('says why a chart does not fit', () => {
    const F = fieldsOf(MODULES, { mod: 'deals', link: '' });
    expect(typeOff(deals(), 'line', F)).toBe('Needs a date group');
    expect(typeOff(deals({ row: 'closeDate' }), 'line', F)).toBe('');
    expect(typeOff(deals({ ms: [{ op: 'avg', f: 'amount', v: '' }] }), 'donut', F)).not.toBe('');
    expect(typeOff(deals({ row: '' }), 'bar', F)).toBe('Needs a group');
    expect(typeOff(deals({ row: '' }), 'table', F)).toBe('');
  });
});

describe('before saving', () => {
  const none = { selfId: null, mine: [] };
  it('lists what is missing', () => {
    const p = problems(deals({ name: ' ', conds: [{ f: 'stage', op: 'in', v: [] }], ms: [{ op: 'rate', f: 'stage', v: '' }], share: { mode: 'some', roles: [], branches: [] } }), MODULES, none);
    expect(p).toHaveLength(4);
    expect(p[1]).toBe('Filter 1: choose a value for Stage.');
  });
  it('refuses a name the person already uses, but not the report’s own', () => {
    const mine = [{ ...deals({ name: 'Pipeline' }), id: 'a' } as Report];
    expect(problems(deals({ name: 'pipeline ' }), MODULES, { selfId: null, mine })).toEqual(['You already have a report with this name.']);
    expect(problems(deals({ name: 'Pipeline' }), MODULES, { selfId: 'a', mine })).toEqual([]);
  });
  it('previews without the unfinished parts', () => {
    const p = previewOf(deals({ conds: [{ f: 'stage', op: 'in', v: [] }, { f: 'amount', op: 'gte', v: '5' }], ms: [{ op: 'rate', f: 'stage', v: '' }] }));
    expect(p.conds.map((c) => c.f)).toEqual(['amount']);
    expect(p.ms).toEqual([{ op: 'count', f: '', v: '' }]);
  });
  it('asks for a value only where the test needs one', () => {
    expect(needsValue({ f: 'amount', op: 'gte', v: 'abc' })).toBe(true);
    expect(needsValue({ f: 'amount', op: 'empty', v: '' })).toBe(false);
    expect(newCond(MODULES[0].fields, 'closeDate')).toEqual({ f: 'closeDate', op: 'period', v: 'fy' });
  });
});

describe('words and numbers', () => {
  it('names figures and charts', () => {
    const r = deals({ row: 'closeDate', col: 'stage', ms: [{ op: 'sum', f: 'amount', v: '' }, { op: 'rate', f: 'stage', v: 'Closed Won' }] });
    expect(chartTitle(r, r.ms[0], MODULES)).toBe('Total amount by month and stage');
    expect(figureName(r.ms[1], r, MODULES)).toBe('% closed won');
    expect(condText(MODULES[0].fields, { f: 'stage', op: 'nin', v: ['Qualification', 'Closed Won'] })).toBe('Stage is not Qualification or Closed Won');
  });
  it('shows a missing figure as a dash and a change with its direction', () => {
    expect(figureText({ op: 'avg', f: 'amount', v: '' }, null, MODULES[0].fields)).toBe('–');
    expect(changeText({ op: 'count', f: '', v: '' }, 12.4)).toEqual({ text: '▲ 12%', tone: 'up' });
    expect(changeText({ op: 'rate', f: 'stage', v: 'x' }, -1)).toEqual({ text: '▼ 1 pt', tone: 'down' });
    expect(changeText({ op: 'count', f: '', v: '' }, null)).toBeNull();
  });
  it('gives counts a scale of whole numbers', () => {
    expect(ticksFor(0, 2, true)).toEqual([0, 1, 2]);
    expect(ticksFor(0, 0)).toEqual([0, 1]);
    expect(ticksFor(-50, 120)[0]).toBeLessThanOrEqual(-50);
    for (const n of [1, 3, 7, 9, 26, 99, 1234]) { const t = ticksFor(0, n, true); expect(t.every(Number.isInteger)).toBe(true); expect(t[t.length - 1]).toBeGreaterThanOrEqual(n); expect(t.length).toBeLessThan(7); }
  });
});

describe('opening the same records as a list', () => {
  it('turns date groups into days, by financial year', () => {
    expect(groupDays('2026-02', 'month')).toEqual(['2026-02-01', '2026-02-28']);
    expect(groupDays('2026-1', 'quarter')).toEqual(['2026-04-01', '2026-06-30']);
    expect(groupDays('2026-4', 'quarter')).toEqual(['2027-01-01', '2027-03-31']);
    expect(groupDays('2026', 'fy')).toEqual(['2026-04-01', '2027-03-31']);
  });
  it('carries the filters, period and clicked group over', () => {
    const v = asView(deals({ conds: [{ f: 'amount', op: 'gte', v: '5' }] }), res(), MODULES[0].fields, 'Qualification', null);
    expect(v?.conds).toEqual([{ f: 'amount', op: 'gte', v: '5' }, { f: 'createdAt', op: 'after', v: '2026-03-31' }, { f: 'createdAt', op: 'before', v: '2026-12-24' }, { f: 'stage', op: 'in', v: ['Qualification'] }]);
  });
  it('offers no list when the list could not match the number', () => {
    const F = fieldsOf(MODULES, { mod: 'deals', link: 'accountId' });
    expect(asView(deals({ row: 'branch' }), res(), F, 'b1', null)).toBeNull();
    expect(asView(deals({ link: 'accountId', conds: [{ f: 'x.industry', op: 'in', v: ['Energy'] }] }), res(), F, null, null)).toBeNull();
    expect(asView({ ...blankReport(MODULES, 'accounts'), link: 'deals.accountId' }, res(), F, null, null)).toBeNull();
  });
});

describe('reports on the Dashboard', () => {
  const card = { id: 'report:ready-won', span: 6 as const, rows: null, hidden: false };
  it('keeps a pinned report in the layout before the reports have loaded', () => {
    expect(cleanLayout([card]).some((c) => c.id === card.id)).toBe(true);
  });
  it('counts a hidden card as not pinned', () => {
    expect(pinnedIn([card, { ...card, id: 'report:b', hidden: true }, { ...card, id: 'tasks' }])).toEqual(['ready-won']);
  });
});
