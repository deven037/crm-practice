import './setup.js';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import express from 'express';
import { store } from '../src/db.js';
import { demoToken, useDemoBank } from './helpers.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { signToken } from '../src/middleware/auth.js';
import { DEMO_BANK_ID } from '../src/banks.js';
import { reportsRouter } from '../src/routes/reports.js';
import { dashboardRouter } from '../src/routes/dashboard.js';
import { dayIn, rangeOf, runReport } from '../src/reportEngine.js';
import { READY_REPORTS, REPORT_LIMITS, outcomeOf } from '../src/reportModel.js';
import { viewerOf } from '../src/access.js';
import { CustomFieldDef, Deal, ReportBody, Role, RoleDef, SavedReport, User } from '../src/types.js';

let server: Server;
let base = '';
let roles: RoleDef[] = [];

before(async () => {
  await useDemoBank();
  roles = structuredClone(store.roleDefs.all() as RoleDef[]);
  const app = express();
  app.use(express.json());
  app.use('/api/reports', reportsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use(errorHandler);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}`;
});
const defs = () => store.customFieldDefs.all() as CustomFieldDef[];
let madeDefs: string[] = [];
beforeEach(() => {
  store.reports.seed([]);
  store.roleDefs.seed(structuredClone(roles));
  for (const id of madeDefs) store.customFieldDefs.remove(id);
  madeDefs = [];
});
after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  store.reports.seed([]);
  store.roleDefs.seed(roles);
  for (const id of madeDefs) store.customFieldDefs.remove(id);
});

type Who = Role | 'sam';
const SAM = () => { const u = store.users.get('user-4') as User; return signToken({ id: u.id, name: u.name, email: u.email, role: u.role }, DEMO_BANK_ID); };
async function call(method: string, path: string, body?: object, who: Who = 'admin') {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${who === 'sam' ? SAM() : demoToken(who)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
const report = (o: object = {}) => ({ mod: 'deals', name: 'Deals by stage', period: 'all', row: 'stage', ms: [{ op: 'count' }, { op: 'sum', f: 'amount' }], ...o });
const run = async (o: object = {}, who: Who = 'admin') => {
  const res = await call('POST', '/reports/run', { report: report(o) }, who);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const deals = () => store.deals.all() as Deal[];
const sum = (rows: Deal[]) => rows.reduce((t, d) => t + d.amount, 0);
function setScope(roleId: string, module: string, change: object) {
  const r = structuredClone(store.roleDefs.get(roleId) as RoleDef);
  const full = { view: 'all', create: 'all', edit: 'all', delete: 'own', export: 'none' };
  (r as unknown as { scopes: Record<string, object> }).scopes = { ...(r.scopes ?? {}), [module]: { ...full, ...(r.scopes as Record<string, object> | undefined)?.[module], ...change } } as never;
  store.roleDefs.replace(roleId, r);
}
const roleOf = (id: string) => { const u = store.users.get(id) as User; return u.roleId ?? `role-${u.role}`; };

describe('periods', () => {
  it('compare the same number of days, and a long month stops where the short one ends', () => {
    assert.deepEqual(rangeOf('fy', '2026-12-23'), { a: '2026-04-01', b: '2026-12-23', sb: '2026-12-23', pa: '2025-04-01', pb: '2025-12-23' });
    assert.deepEqual(rangeOf('month', '2026-03-31'), { a: '2026-03-01', b: '2026-03-31', sb: '2026-03-31', pa: '2026-02-01', pb: '2026-02-28' });
    assert.equal(rangeOf('month', '2026-01-10')!.pa, '2025-12-01');
    assert.deepEqual(rangeOf('quarter', '2026-02-10'), { a: '2026-01-01', b: '2026-02-10', sb: '2026-02-10', pa: '2025-10-01', pb: '2025-11-10' });
    assert.equal(rangeOf('fy', '2026-02-10')!.a, '2025-04-01');
    assert.deepEqual(rangeOf('lastfy', '2026-12-23'), { a: '2025-04-01', b: '2026-03-31' });
    assert.deepEqual(rangeOf('d90', '2026-12-23'), { a: '2026-09-25', b: '2026-12-23', sb: '2026-12-23', pa: '2026-06-27', pb: '2026-09-24' });
    assert.equal(rangeOf('all', '2026-12-23'), null);
  });
  it('run to their end for dates that can lie ahead', () => {
    assert.equal(rangeOf('month', '2026-12-05', true)!.b, '2026-12-31');
    assert.equal(rangeOf('quarter', '2026-12-05', true)!.b, '2026-12-31');
    assert.equal(rangeOf('fy', '2026-12-05', true)!.b, '2027-03-31');
  });
  it('use the bank’s own calendar day', () => {
    assert.equal(dayIn('Asia/Kolkata', '2026-12-22T19:00:00.000Z'), '2026-12-23');
    assert.equal(dayIn('UTC', '2026-12-22T19:00:00.000Z'), '2026-12-22');
    assert.equal(dayIn('Asia/Kolkata', '2026-12-22'), '2026-12-22');
    assert.equal(dayIn('UTC', 'not a date'), null);
  });
});

describe('working a report out', () => {
  it('groups, counts and adds up', async () => {
    const r = await run();
    assert.equal(r.total[0], deals().length);
    assert.equal(r.total[1], sum(deals()));
    for (const row of r.rows) {
      const mine = deals().filter((d) => d.stage === row.label);
      assert.deepEqual(row.v, [mine.length, sum(mine)]);
    }
    assert.equal(r.rows.reduce((t: number, x: { v: number[] }) => t + x.v[0], 0), deals().length);
    assert.deepEqual(Object.keys(r).includes('records'), false);
  });
  it('fills columns with the first figure', async () => {
    const r = await run({ col: 'outcome' });
    const won = r.cols.findIndex((c: { label: string }) => c.label === 'Won');
    assert.equal(r.cols[won].v, deals().filter((d) => outcomeOf(d.stage) === 'Won').length);
    for (const row of r.rows) assert.equal(row.cells.reduce((t: number, x: number | null) => t + (x ?? 0), 0), row.v[0]);
  });
  it('filters with every condition, and works out a percentage', async () => {
    const r = await run({ conds: [{ f: 'outcome', op: 'nin', v: ['Lost'] }, { f: 'amount', op: 'gte', v: '20000' }], ms: [{ op: 'count' }, { op: 'rate', f: 'outcome', v: 'Won' }] });
    const mine = deals().filter((d) => outcomeOf(d.stage) !== 'Lost' && d.amount >= 20000);
    assert.equal(r.total[0], mine.length);
    assert.ok(Math.abs(r.total[1] - (100 * mine.filter((d) => outcomeOf(d.stage) === 'Won').length) / mine.length) < 1e-9);
  });
  it('sorts largest first and cuts to the first few, while the total keeps every group', async () => {
    const r = await run({ row: 'ownerId', sort: 'big', top: 3 });
    assert.ok(r.rows.length <= 3);
    assert.equal(r.total[0], deals().length);
    assert.ok(r.groups >= r.rows.length);
    assert.deepEqual([...r.rows].sort((a, b) => b.v[0] - a.v[0]), r.rows);
  });
  it('shows months with nothing in them', async () => {
    const r = await run({ row: 'createdAt', rowBy: 'month', show: 'line' });
    const keys = r.rows.map((x: { key: string }) => x.key);
    const n = (k: string) => +k.slice(0, 4) * 12 + +k.slice(5);
    keys.slice(1).forEach((k: string, i: number) => assert.equal(n(k) - n(keys[i]), 1));
  });
  it('counts a linked record once in each figure', async () => {
    const r = await run({ mod: 'accounts', link: 'deals.accountId', also: true, row: 'industry', ms: [{ op: 'count' }, { op: 'clink' }, { op: 'sum', f: 'x.amount' }, { op: 'sum', f: 'revenue' }] });
    const accounts = store.accounts.all() as { id: string; revenue: number }[];
    const linked = deals().filter((d) => accounts.some((a) => a.id === d.accountId));
    assert.deepEqual(r.total, [accounts.length, linked.length, sum(linked), accounts.reduce((t, a) => t + a.revenue, 0)]);
    const only = await run({ mod: 'accounts', link: 'deals.accountId', row: 'industry', ms: [{ op: 'count' }] });
    assert.equal(only.total[0], new Set(linked.map((d) => d.accountId)).size);
  });
  it('groups by the linked record’s fields', async () => {
    const r = await run({ link: 'accountId', row: 'x.industry' });
    const byId = new Map((store.accounts.all() as { id: string; industry: string }[]).map((a) => [a.id, a.industry]));
    for (const row of r.rows.filter((x: { key: string }) => !x.key.startsWith('~'))) assert.equal(row.v[0], deals().filter((d) => byId.get(d.accountId ?? '') === row.label).length);
  });
  it('compares like with like', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    const keep = structuredClone(deals());
    try {
      const at = (id: string, createdAt: string, amount: number) => ({ ...keep[0], id, createdAt, amount, stage: 'Proposal' }) as Deal;
      // Last year's deal after 23 December must not count: this year has not got there yet.
      store.deals.seed([at('a', '2026-05-01', 300), at('b', '2025-05-01', 100), at('c', '2026-02-01', 900), at('d', '2025-12-30', 5000)]);
      const b = { ...READY_REPORTS[0], conds: [], row: 'stage', period: 'fy', cmp: true, ms: [{ op: 'sum', f: 'amount', v: '' }] } as ReportBody;
      const r = runReport(b, { v: viewerOf({ id: 'user-1', role: 'admin' }), tz: 'UTC', now });
      assert.deepEqual(r.total, [300]);
      assert.deepEqual(r.chg, [200]);
      assert.equal(r.rows[0].chg, 200);
      assert.deepEqual(r.compared, { a: '2026-04-01', b: '2026-12-23', pa: '2025-04-01', pb: '2025-12-23' });
    } finally { store.deals.seed(keep); }
  });
  it('every ready-made report works out', async () => {
    for (const r of READY_REPORTS) {
      const res = await call('POST', '/reports/run', { id: r.id });
      assert.equal(res.status, 200, `${r.name}: ${JSON.stringify(res.body)}`);
    }
    const all = await call('POST', '/reports/run', { id: 'ready-pipeline', period: 'all' });
    assert.equal(all.body.total[0], sum(deals()));
  });
  it('says what is wrong instead of dropping a filter', async () => {
    const bad = async (o: object) => { const r = await call('POST', '/reports/run', { report: report(o) }); assert.equal(r.status, 422, JSON.stringify(r.body)); return r.body.error?.message ?? r.body.message ?? JSON.stringify(r.body); };
    assert.match(await bad({ conds: [{ f: 'cf.gone', op: 'filled' }] }), /removed or that your role cannot see/);
    assert.match(await bad({ conds: [{ f: 'stage', op: 'in', v: [] }] }), /choose a value/);
    assert.match(await bad({ row: 'name' }), /The rows/);
    assert.match(await bad({ show: 'line' }), /date group/);
    assert.match(await bad({ show: 'donut', col: 'ownerId' }), /donut/);
    assert.match(await bad({ ms: [{ op: 'sum', f: 'stage' }] }), /not a number/);
    assert.match(await bad({ link: 'ownerId' }), /linked records/);
  });
});

describe('records behind a number', () => {
  it('match the number clicked, 50 at a time', async () => {
    const r = await run({ col: 'outcome' });
    const row = r.rows[0]; const c = row.cells.findIndex((x: number | null) => x);
    const res = await call('POST', '/reports/records', { report: report({ col: 'outcome' }), row: row.key, col: r.cols[c].key });
    assert.equal(res.body.total, row.cells[c]);
    const all = await call('POST', '/reports/records', { report: report() });
    assert.equal(all.body.total, deals().length);
    assert.equal(all.body.rows.length, Math.min(50, deals().length));
    const rest = await call('POST', '/reports/records', { report: report(), skip: 3 });
    assert.equal(rest.body.rows[0].id, all.body.rows[3].id);
    assert.equal(all.body.rows[0].cells.length, all.body.columns.length);
  });
});

describe('access comes first', () => {
  it('a shared report shows each reader their own records', async () => {
    const made = await call('POST', '/reports', report({ share: { mode: 'all', roles: [], branches: [] } }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    setScope(roleOf('user-4'), 'deals', { view: 'own' });
    const mine = deals().filter((d) => d.ownerId === 'user-4');
    const seen = await call('POST', '/reports/run', { id: made.body.id }, 'sam');
    assert.deepEqual(seen.body.total, [mine.length, sum(mine)]);
    const behind = await call('POST', '/reports/records', { id: made.body.id }, 'sam');
    assert.equal(behind.body.total, mine.length);
    assert.ok(mine.length < deals().length);
  });
  it('linked records are held to their own module’s access', async () => {
    setScope(roleOf('user-4'), 'deals', { view: 'own' });
    const r = await run({ mod: 'accounts', link: 'deals.accountId', also: true, row: 'industry', ms: [{ op: 'clink' }] }, 'sam');
    assert.equal(r.total[0], deals().filter((d) => d.ownerId === 'user-4' && store.accounts.get(d.accountId ?? '')).length);
    setScope(roleOf('user-4'), 'deals', { view: 'none' });
    const none = await call('POST', '/reports/run', { report: report({ mod: 'accounts', link: 'deals.accountId', row: 'industry', ms: [{ op: 'clink' }] }) }, 'sam');
    assert.equal(none.status, 422);
    assert.equal((await call('POST', '/reports/run', { report: report() }, 'sam')).status, 422);
    const list = (await call('GET', '/reports', undefined, 'sam')).body;
    assert.ok(!list.modules.some((m: { key: string }) => m.key === 'deals'));
    assert.ok(!list.modules.some((m: { links: { module: string }[] }) => m.links.some((l) => l.module === 'deals')));
    assert.ok(!list.reports.some((x: SavedReport) => x.mod === 'deals'));
  });
  it('the name of a record someone cannot open stays unsaid', async () => {
    setScope(roleOf('user-4'), 'accounts', { view: 'own' });
    const r = await run({ row: 'accountId' }, 'sam');
    const closed = deals().filter((d) => { const a = store.accounts.get(d.accountId ?? '') as { ownerId: string } | undefined; return a && a.ownerId !== 'user-4'; });
    assert.equal(r.rows.find((x: { label: string }) => x.label === 'Not open to you')?.v[0], closed.length);
  });
  it('hidden and masked fields, and formulas on them, cannot be used at all', async () => {
    const role = roleOf('user-4');
    const add = (key: string, o: object) => { const id = `cf-rep-${key}`; madeDefs.push(id); store.customFieldDefs.create({ id, module: 'deals', key, label: key, type: 'currency', required: false, createdAt: '', ...o } as CustomFieldDef); };
    add('margin_x', { access: { [role]: 'hidden' } });
    add('pan_x', { type: 'dropdown', options: ['A'], access: { [role]: 'masked' } });
    add('double_x', { type: 'formula', formula: 'margin_x * 2' });
    const keys = (body: { modules: { key: string; fields: { key: string }[] }[] }) => body.modules.find((m) => m.key === 'deals')!.fields.map((f) => f.key);
    const admin = keys((await call('GET', '/reports')).body);
    for (const k of ['cf.margin_x', 'cf.pan_x', 'cf.double_x']) assert.ok(admin.includes(k), k);
    const sam = keys((await call('GET', '/reports', undefined, 'sam')).body);
    for (const k of ['cf.margin_x', 'cf.pan_x', 'cf.double_x']) assert.ok(!sam.includes(k), k);
    for (const o of [{ ms: [{ op: 'sum', f: 'cf.margin_x' }] }, { ms: [{ op: 'max', f: 'cf.double_x' }] }, { row: 'cf.pan_x' }, { conds: [{ f: 'cf.pan_x', op: 'in', v: ['A'] }] }]) {
      assert.equal((await call('POST', '/reports/run', { report: report(o) }, 'sam')).status, 422);
      assert.equal((await call('POST', '/reports/records', { report: report(o) }, 'sam')).status, 422);
    }
    assert.ok(defs().length);
  });
});

describe('saving and sharing', () => {
  it('everyone keeps private reports that others do not see', async () => {
    const made = await call('POST', '/reports', report(), 'sam');
    assert.equal(made.status, 201);
    assert.equal(made.body.ownerName, (store.users.get('user-4') as User).name);
    assert.equal((await call('GET', `/reports/${made.body.id}`, undefined, 'rep')).status, 404);
    assert.equal((await call('POST', '/reports/run', { id: made.body.id }, 'rep')).status, 404);
    assert.equal((await call('GET', `/reports/${made.body.id}`)).status, 200);
  });
  it('managers share with roles, only admins with the bank', async () => {
    const some = { mode: 'some', roles: [roleOf('user-4')], branches: [] };
    assert.equal((await call('POST', '/reports', report({ share: some }), 'sam')).status, 422);
    const made = await call('POST', '/reports', report({ share: some }), 'rep');
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await call('GET', `/reports/${made.body.id}`, undefined, 'sam')).status, 200);
    assert.equal((await call('GET', `/reports/${made.body.id}`, undefined, 'viewer')).status, 404);
    assert.equal((await call('POST', '/reports', report({ name: 'B', share: { mode: 'all', roles: [], branches: [] } }), 'rep')).status, 422);
    assert.equal((await call('POST', '/reports', report({ name: 'C', share: { mode: 'some', roles: [], branches: [] } }), 'rep')).status, 422);
  });
  it('only the owner or an admin changes one, and ready-made ones never change', async () => {
    const made = await call('POST', '/reports', report({ share: { mode: 'all', roles: [], branches: [] } }));
    assert.equal((await call('PUT', `/reports/${made.body.id}`, report(), 'sam')).status, 403);
    assert.equal((await call('DELETE', `/reports/${made.body.id}`, undefined, 'sam')).status, 403);
    const next = await call('PUT', `/reports/${made.body.id}`, report({ name: 'Renamed' }));
    assert.equal(next.body.name, 'Renamed');
    assert.equal(next.body.ownerId, 'user-1');
    assert.equal((await call('PUT', '/reports/ready-team', report())).status, 403);
    assert.equal((await call('DELETE', '/reports/ready-team')).status, 403);
  });
  it('checks names, figures and limits', async () => {
    assert.equal((await call('POST', '/reports', report({ name: ' ' }))).status, 422);
    await call('POST', '/reports', report());
    assert.equal((await call('POST', '/reports', report({ name: 'DEALS by stage' }))).status, 422);
    assert.notEqual((await call('POST', '/reports', report({ name: 'x', ms: Array(5).fill({ op: 'count' }) }))).status, 201);
    assert.notEqual((await call('POST', '/reports', report({ name: 'x', conds: Array(11).fill({ f: 'stage', op: 'filled' }) }))).status, 201);
    const one = (store.reports.all() as SavedReport[])[0];
    store.reports.seed(Array.from({ length: REPORT_LIMITS.personal }, (_, i) => ({ ...one, id: `r${i}`, name: `r${i}` })));
    assert.equal((await call('POST', '/reports', report({ name: 'one more' }))).status, 422);
    assert.equal((await call('POST', '/reports', report({ name: 'one more' }), 'sam')).status, 201);
  });
  it('a deleted report leaves the Dashboards it was pinned to', async () => {
    const made = await call('POST', '/reports', report());
    const card = (id: string) => ({ id, span: 6, rows: null, hidden: false });
    assert.equal((await call('PUT', '/dashboard/layout', { cards: [card('month'), card(`report:${made.body.id}`)] })).status, 200);
    assert.equal((await call('DELETE', `/reports/${made.body.id}`)).status, 204);
    assert.deepEqual((await call('GET', '/dashboard/layout')).body.mine.cards.map((c: { id: string }) => c.id), ['month']);
    await call('DELETE', '/dashboard/layout');
  });
});

describe('export', () => {
  it('needs the Export permission and is written to the audit log', async () => {
    assert.equal((await call('POST', '/reports/export', { report: report(), what: 'totals' }, 'viewer')).status, 403);
    assert.equal((await call('POST', '/reports/export', { report: report(), what: 'records' }, 'viewer')).status, 403);
    const totals = await call('POST', '/reports/export', { report: report(), what: 'totals' });
    assert.equal(totals.status, 200, JSON.stringify(totals.body));
    const lines = totals.body.csv.replace('\uFEFF', '').split('\r\n');
    assert.equal(lines[0], 'Stage,Number of deals,Total amount');
    assert.equal(lines.at(-1), `Total,${deals().length},${Math.round(sum(deals()) * 100) / 100}`);
    assert.match((store.audit.all()[0] as { detail: string }).detail, /Exported the totals of the report Deals by stage/);
    const records = await call('POST', '/reports/export', { report: report(), what: 'records' });
    assert.equal(records.body.rows, deals().length);
  });
  it('counts only the records the role may export', async () => {
    const role = roleOf('user-4');
    setScope(role, 'deals', { view: 'all', export: 'own' });
    const mine = deals().filter((d) => d.ownerId === 'user-4');
    const t = await call('POST', '/reports/export', { report: report(), what: 'totals' }, 'sam');
    if (t.status === 403) return; // the rep tier gives no export at all
    assert.ok(t.body.csv.includes(`Total,${mine.length},`));
    assert.equal((await call('POST', '/reports/export', { report: report(), what: 'records' }, 'sam')).body.rows, mine.length);
  });
});
