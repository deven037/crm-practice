import { beforeEach, describe, expect, it } from 'vitest';
import { setCached } from '../../data/store';
import {
  applyView, blankView, changed, condText, groupRows, moduleOfPath, needsValue, parseLogic, startView, STANDARD_VIEWS, sums,
  teamOf, testCond, viewChecks, viewFields, ViewBody, Cond, SavedView,
} from './viewLogic';

const today = new Date();
const inDays = (n: number) => new Date(today.getTime() + n * 86_400_000).toISOString().slice(0, 10);
const ravi = { id: 'u1', role: 'rep', roleId: 'role-mgr', branchId: 'b-baner' };
const ctx = { me: ravi, team: ['u1', 'u2'] };
const view = (o: Partial<ViewBody> = {}): ViewBody => ({ ...blankView('leads'), name: 'Test', ...o });

beforeEach(() => {
  setCached('users', [
    { id: 'u1', name: 'Ravi Kumar', role: 'rep', teamId: 't-pune' }, { id: 'u2', name: 'Priya Shah', role: 'rep', teamId: 't-pune' },
    { id: 'u3', name: 'Arjun Mehta', role: 'rep', branchId: 'b-camp' }, { id: 'u4', name: 'Neha K', role: 'rep', teamId: 't-mum' },
  ]);
  setCached('orgUnits', [
    { id: 'b-camp', kind: 'branch', name: 'Pune Camp', parentId: null, managerId: 'u1' },
    { id: 't-x', kind: 'team', name: 'Camp sales', parentId: 'b-camp', managerId: null },
  ]);
  setCached('pageLayouts', [
    { id: 'pl1', module: 'leads', name: 'Standard', isDefault: true, tabs: [{ id: 'a', label: 'Main', fieldKeys: ['name', 'status'] }] },
    { id: 'pl2', module: 'leads', name: 'Gold Loan Lead', isDefault: false, tabs: [{ id: 'b', label: 'Gold', fieldKeys: ['name', 'cf-gold'] }] },
  ]);
  setCached('customFieldDefs', [{ id: 'cf-gold', module: 'leads', key: 'gold', label: 'Gold weight', type: 'number', required: false, createdAt: '' }]);
  setCached('statusCodeSets', []);
  setCached('leads', [
    { id: 'l1', name: 'Meera Joshi', company: 'Joshi Exports', status: 'New', source: 'Web', value: 500000, ownerId: 'u1', createdAt: inDays(-2), layoutName: 'Gold Loan Lead', customFields: { gold: 30 } },
    { id: 'l2', name: 'Rohan Desai', company: '', status: 'Contacted', source: 'Referral', value: 2000000, ownerId: 'u2', createdAt: inDays(-12), layoutName: null },
    { id: 'l3', name: 'Sneha Patil', company: 'Patil Traders', status: 'New', source: 'Web', value: 100000, ownerId: 'u4', createdAt: inDays(-40), layoutName: 'Gold Loan Lead', customFields: { gold: 8 } },
  ]);
});
const leads = () => [
  { id: 'l1', name: 'Meera Joshi', company: 'Joshi Exports', status: 'New', source: 'Web', value: 500000, ownerId: 'u1', createdAt: inDays(-2), layoutName: 'Gold Loan Lead', customFields: { gold: 30 } },
  { id: 'l2', name: 'Rohan Desai', company: '', status: 'Contacted', source: 'Referral', value: 2000000, ownerId: 'u2', createdAt: inDays(-12), layoutName: null },
  { id: 'l3', name: 'Sneha Patil', company: 'Patil Traders', status: 'New', source: 'Web', value: 100000, ownerId: 'u4', createdAt: inDays(-40), layoutName: 'Gold Loan Lead', customFields: { gold: 8 } },
];
const ids = (v: ViewBody) => applyView(v, viewFields('leads'), leads(), ctx).map((r) => r.id);

describe('fields a view can use', () => {
  it('lists the module’s fields, the layout, and marks a layout’s own fields', () => {
    const f = viewFields('leads');
    expect(f.find((x) => x.key === 'ownerId')?.type).toBe('user');
    expect(f.find((x) => x.key === 'value')?.type).toBe('money');
    expect(f.find((x) => x.key === 'layoutName')?.options).toEqual(['Standard', 'Gold Loan Lead']);
    expect(f.find((x) => x.key === 'cf.gold')).toMatchObject({ label: 'Gold weight', type: 'number', layouts: ['Gold Loan Lead'] });
    expect(viewFields('tasks').some((x) => x.key === 'layoutName')).toBe(false);
  });
});

describe('conditions', () => {
  const f = () => viewFields('leads');
  const t = (c: Cond, id = 'l1') => testCond('leads', f(), c, leads().find((r) => r.id === id)!, ctx);
  it('reads text, picklists, people, numbers and dates', () => {
    expect(t({ f: 'company', op: 'has', v: 'joshi' })).toBe(true);
    expect(t({ f: 'company', op: 'starts', v: 'Exports' })).toBe(false);
    expect(t({ f: 'company', op: 'empty', v: '' }, 'l2')).toBe(true);
    expect(t({ f: 'status', op: 'in', v: ['New', 'Qualified'] })).toBe(true);
    expect(t({ f: 'status', op: 'nin', v: ['New'] })).toBe(false);
    expect(t({ f: 'ownerId', op: 'me', v: '' })).toBe(true);
    expect(t({ f: 'ownerId', op: 'team', v: '' }, 'l2')).toBe(true);
    expect(t({ f: 'ownerId', op: 'team', v: '' }, 'l3')).toBe(false);
    expect(t({ f: 'value', op: 'btw', v: ['100000', '600000'] })).toBe(true);
    expect(t({ f: 'value', op: 'gt', v: '500000' })).toBe(false);
    expect(t({ f: 'cf.gold', op: 'gte', v: '25' })).toBe(true);
    expect(t({ f: 'cf.gold', op: 'gte', v: '25' }, 'l2')).toBe(false);
    expect(t({ f: 'createdAt', op: 'last', v: '7' })).toBe(true);
    expect(t({ f: 'createdAt', op: 'older', v: '30' }, 'l3')).toBe(true);
    expect(t({ f: 'createdAt', op: 'before', v: inDays(-5) }, 'l2')).toBe(true);
    expect(t({ f: 'layoutName', op: 'in', v: ['Standard'] }, 'l2')).toBe(true);
  });
  it('lets a removed field or a condition without a value narrow nothing', () => {
    expect(t({ f: 'cf.gone', op: 'in', v: ['x'] })).toBe(true);
    expect(t({ f: 'status', op: 'in', v: [] }, 'l2')).toBe(true);
    expect(condText(f(), { f: 'cf.gone', op: 'in', v: ['x'] })).toBe('Field removed');
    expect(condText(f(), { f: 'value', op: 'btw', v: ['1', '2'] })).toBe('Value is between 1 and 2');
    expect(condText(f(), { f: 'ownerId', op: 'in', v: ['u2'] })).toBe('Owner is any of Priya Shah');
  });
  it('knows which conditions still need a value', () => {
    expect(needsValue({ f: 'status', op: 'in', v: [] })).toBe(true);
    expect(needsValue({ f: 'ownerId', op: 'me', v: '' })).toBe(false);
    expect(needsValue({ f: 'value', op: 'btw', v: ['1', ''] })).toBe(true);
  });
});

describe('custom logic', () => {
  it('reads AND, OR, NOT and brackets', () => {
    expect('node' in parseLogic('1 AND (2 OR 3)', 3)).toBe(true);
    expect(parseLogic('1 AND 4', 3)).toEqual({ error: 'There is no condition 4.' });
    expect(parseLogic('(1 OR 2', 2)).toEqual({ error: 'A bracket is not closed.' });
  });
  it('picks the records the logic says', () => {
    const conds: Cond[] = [{ f: 'status', op: 'in', v: ['New'] }, { f: 'ownerId', op: 'me', v: '' }, { f: 'value', op: 'gt', v: '100000' }];
    expect(ids(view({ conds, logic: 'all' }))).toEqual(['l1']);
    expect(ids(view({ conds, logic: 'any' })).sort()).toEqual(['l1', 'l2', 'l3']);
    expect(ids(view({ conds, logic: 'custom', custom: '1 AND NOT 2' }))).toEqual(['l3']);
    expect(ids(view({ conds, logic: 'custom', custom: '(1 AND 2) OR 3' })).sort()).toEqual(['l1', 'l2']);
  });
});

describe('working a view out', () => {
  it('keeps only the chosen layouts; records with none count as the default layout', () => {
    expect(ids(view({ layouts: ['Gold Loan Lead'] })).sort()).toEqual(['l1', 'l3']);
    expect(ids(view({ layouts: ['Standard'] }))).toEqual(['l2']);
  });
  it('sorts by two fields, empty values last', () => {
    expect(ids(view({ sort: { f: 'value', dir: 'desc' }, then: { f: '', dir: 'asc' } }))).toEqual(['l2', 'l1', 'l3']);
    expect(ids(view({ sort: { f: 'company', dir: 'desc' }, then: { f: '', dir: 'asc' } }))).toEqual(['l3', 'l1', 'l2']);
    expect(ids(view({ sort: { f: 'status', dir: 'asc' }, then: { f: 'value', dir: 'asc' } }))).toEqual(['l2', 'l3', 'l1']);
  });
  it('groups rows with counts and sums', () => {
    const f = viewFields('leads');
    const g = groupRows(view({ group: 'status', totals: ['value'] }), f, leads());
    expect(g.filter((x) => x.rows.length).map((x) => [x.label, x.rows.length, x.sums.value])).toEqual([['Contacted', 1, 2000000], ['New', 2, 600000]]);
    expect(sums('leads', f, ['value', 'cf.gold'], leads())).toEqual({ value: 2600000, 'cf.gold': 38 });
  });
  it('notices a change to what the list shows, not to its name', () => {
    const a = view();
    expect(changed(a, { ...a, name: 'Other' })).toBe(false);
    expect(changed(a, { ...a, conds: [{ f: 'status', op: 'in', v: ['New'] }] })).toBe(true);
  });
});

describe('checks before saving', () => {
  const o = { selfId: null, mine: [] as SavedView[], canShare: false, canShareAll: false };
  it('blocks what cannot be saved', () => {
    const c = viewChecks(view({ name: ' ', cols: [], conds: [{ f: 'status', op: 'in', v: [] }], share: { mode: 'some', roles: [], branches: [], isDefault: false } }), viewFields('leads'), o);
    expect(c.errors).toEqual(['Give the view a name.', 'Condition 1 needs a value.', 'Pick at least one column.', 'Pick at least one role to share with.', 'Your role can keep views only for yourself.']);
    const twice = viewChecks(view({ name: 'hot' }), viewFields('leads'), { ...o, mine: [{ ...view({ name: 'Hot' }), id: 'v1', ownerId: 'u1', ownerName: '', createdAt: '', updatedAt: '' }] });
    expect(twice.errors).toEqual(['You already have a view called “hot” here.']);
  });
  it('warns about a layout’s own field and conditions left out of the logic', () => {
    const c = viewChecks(view({ conds: [{ f: 'cf.gold', op: 'gte', v: '10' }, { f: 'status', op: 'in', v: ['New'] }], logic: 'custom', custom: '1' }), viewFields('leads'), o);
    expect(c.errors).toEqual([]);
    expect(c.warnings).toEqual(['Condition 2 is not in the logic, so it does nothing.', 'Gold weight is only on the Gold Loan Lead layout; other records leave it blank.']);
    expect(viewChecks(view({ layouts: ['Gold Loan Lead'], conds: [{ f: 'cf.gold', op: 'gte', v: '10' }] }), viewFields('leads'), o).warnings).toEqual([]);
  });
});

describe('which view opens', () => {
  const list = STANDARD_VIEWS.filter((v) => v.mod === 'leads');
  const shared: SavedView = { ...view({ name: 'Team default', share: { mode: 'some', roles: ['role-rep'], branches: [], isDefault: true } }), id: 'v9', ownerId: 'u5', ownerName: 'Anita', createdAt: '', updatedAt: '2026-12-01' };
  it('goes to this session’s last view, then my default, then a shared default, then the first standard view', () => {
    expect(startView(list, { meId: 'u1' }).id).toBe('std-leads-all');
    expect(startView([...list, shared], { meId: 'u1' }).id).toBe('v9');
    expect(startView([...list, shared], { meId: 'u1', mine: 'std-leads-mine' }).id).toBe('std-leads-mine');
    expect(startView([...list, shared], { meId: 'u1', mine: 'std-leads-mine', last: 'std-leads-new' }).id).toBe('std-leads-new');
  });
  it('finds the module of a path and the team of a manager', () => {
    expect(moduleOfPath('/leads/l1')).toBe('leads');
    expect(moduleOfPath('/activity')).toBe('activities');
    expect(moduleOfPath('/setup')).toBe(null);
    expect(teamOf(ravi as never).sort()).toEqual(['u1', 'u2', 'u3']);
  });
});
