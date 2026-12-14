import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import express from 'express';
import { store } from '../src/db.js';
import { demoToken, useDemoBank } from './helpers.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { signToken } from '../src/middleware/auth.js';
import { DEMO_BANK_ID } from '../src/banks.js';
import { viewsRouter } from '../src/routes/views.js';
import { VIEW_LIMITS, logicProblem } from '../src/viewModel.js';
import { Role, SavedView, User } from '../src/types.js';

let server: Server;
let base = '';

before(async () => {
  await useDemoBank();
  const app = express();
  app.use(express.json());
  app.use('/api/views', viewsRouter);
  app.use(errorHandler);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  store.savedViews.seed([]);
  store.viewPrefs.seed([]);
});

// Riya Rep (user-2) leads the Sales team, so she counts as a manager. Sam Sales (user-4) is a rep who manages nobody.
const SAM = (): string => {
  const u = store.users.get('user-4') as User;
  return signToken({ id: u.id, name: u.name, email: u.email, role: u.role }, DEMO_BANK_ID);
};
type Who = Role | 'sam';
async function call(method: string, path: string, body?: object, who: Who = 'admin') {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${who === 'sam' ? SAM() : demoToken(who)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
const view = (o: object = {}) => ({
  mod: 'leads', name: 'Hot leads', layouts: [], show: 'table', logic: 'all',
  conds: [{ f: 'status', op: 'in', v: ['New'] }], cols: ['name', 'status'], sort: { f: 'createdAt', dir: 'desc' }, ...o,
});
async function make(o: object = {}, who: Who = 'admin'): Promise<SavedView> {
  const res = await call('POST', '/views', view(o), who);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

describe('Saved views', () => {
  it('anyone, viewers too, can keep a private view; nobody else sees it but admins', async () => {
    const v = await make({ name: 'Viewer’s own' }, 'viewer');
    assert.equal(v.ownerId, 'user-3');
    assert.equal(v.share.mode, 'me');
    assert.ok((await call('GET', '/views', undefined, 'viewer')).body.views.some((x: SavedView) => x.id === v.id));
    assert.ok(!(await call('GET', '/views', undefined, 'sam')).body.views.some((x: SavedView) => x.id === v.id));
    assert.ok((await call('GET', '/views', undefined, 'admin')).body.views.some((x: SavedView) => x.id === v.id), 'admins see every view');
    assert.equal((await call('GET', `/views/${v.id}`, undefined, 'sam')).status, 404);
  });

  it('checks a view before saving it, in plain words', async () => {
    let res = await call('POST', '/views', view({ name: '  ' }));
    assert.equal(res.status, 422);
    res = await call('POST', '/views', view({ name: 'No value', conds: [{ f: 'status', op: 'in', v: [] }] }));
    assert.equal(res.status, 422);
    assert.match(res.body.error.message, /Condition 1 needs a value/);
    res = await call('POST', '/views', view({ name: 'Bad logic', logic: 'custom', custom: '1 AND (2 OR' }));
    assert.equal(res.status, 422);
    assert.match(res.body.error.message, /Logic:/);
    res = await call('POST', '/views', view({ name: 'No columns', cols: [] }));
    assert.match(res.body.error.message, /at least one column/);
    await make({ name: 'Twice' });
    res = await call('POST', '/views', view({ name: 'twice ' }));
    assert.equal(res.status, 422);
    assert.match(res.body.error.message, /already have a view called/);
    // Someone else may use the same name.
    await make({ name: 'Twice' }, 'viewer');
  });

  it('reads custom logic and says what is wrong', () => {
    assert.equal(logicProblem('1 AND (2 OR 3)', 3), null);
    assert.equal(logicProblem('not 1 or 2', 2), null);
    assert.equal(logicProblem('1 AND 4', 3), 'There is no condition 4.');
    assert.match(logicProblem('(1 AND 2', 2)!, /not closed/);
    assert.match(logicProblem('1 2', 2)!, /Join conditions with AND or OR/);
    assert.match(logicProblem('', 2)!, /Write how/);
  });

  it('only managers and admins share with roles and branches; only admins with the whole bank', async () => {
    const some = { share: { mode: 'some', roles: ['role-rep'], branches: [] } };
    let res = await call('POST', '/views', view({ name: 'Sam shares', ...some }), 'sam');
    assert.equal(res.status, 422);
    assert.match(res.body.error.message, /only with yourself/);
    const riya = await make({ name: 'For reps', ...some }, 'rep');
    assert.equal(riya.share.mode, 'some');
    assert.ok((await call('GET', '/views', undefined, 'sam')).body.views.some((x: SavedView) => x.id === riya.id), 'shared with Sam’s role');
    assert.ok(!(await call('GET', '/views', undefined, 'viewer')).body.views.some((x: SavedView) => x.id === riya.id), 'not with viewers');
    res = await call('POST', '/views', view({ name: 'Bank wide', share: { mode: 'all', roles: [], branches: [] } }), 'rep');
    assert.match(res.body.error.message, /Only admins/);
    const all = await make({ name: 'Bank wide', share: { mode: 'all', roles: [], branches: [], isDefault: true } });
    assert.ok((await call('GET', '/views', undefined, 'viewer')).body.views.some((x: SavedView) => x.id === all.id));
    res = await call('POST', '/views', view({ name: 'No role', share: { mode: 'some', roles: [], branches: [] } }), 'rep');
    assert.match(res.body.error.message, /at least one role/);
    const shared = await call('GET', '/views', undefined, 'rep');
    assert.equal(shared.body.canShare, true);
    assert.equal(shared.body.canShareAll, false);
    assert.equal((await call('GET', '/views', undefined, 'sam')).body.canShare, false);
  });

  it('only the owner or an admin changes or deletes a view; it stays in its module', async () => {
    const v = await make({ name: 'Riya’s', share: { mode: 'some', roles: ['role-rep'], branches: [] } }, 'rep');
    let res = await call('PUT', `/views/${v.id}`, view({ name: 'Taken over' }), 'sam');
    assert.equal(res.status, 403);
    assert.match(res.body.error.message, /Copy it/);
    assert.equal((await call('DELETE', `/views/${v.id}`, undefined, 'sam')).status, 403);
    res = await call('PUT', `/views/${v.id}`, view({ name: 'Riya’s, renamed', share: v.share }), 'rep');
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Riya’s, renamed');
    assert.equal(res.body.ownerId, 'user-2');
    res = await call('PUT', `/views/${v.id}`, view({ mod: 'deals', name: 'Moved' }), 'rep');
    assert.equal(res.status, 422);
    res = await call('PUT', `/views/${v.id}`, view({ name: 'Admin tidied it', share: v.share }), 'admin');
    assert.equal(res.status, 200);
    assert.equal((await call('DELETE', `/views/${v.id}`, undefined, 'admin')).status, 204);
    assert.equal(store.savedViews.get(v.id), undefined);
  });

  it('keeps each person’s default per module, and drops it when the view goes', async () => {
    const v = await make({ name: 'My default' }, 'sam');
    let res = await call('PUT', '/views/prefs', { mod: 'leads', defaultId: v.id }, 'sam');
    assert.equal(res.status, 200);
    assert.equal(res.body.defaults.leads, v.id);
    res = await call('PUT', '/views/prefs', { mod: 'deals', defaultId: v.id }, 'sam');
    assert.equal(res.status, 422, 'a leads view is not a deals default');
    res = await call('PUT', '/views/prefs', { mod: 'deals', defaultId: 'std-deals-mine' }, 'sam');
    assert.equal(res.body.defaults.deals, 'std-deals-mine');
    const other = await make({ name: 'Not shared' }, 'viewer');
    assert.equal((await call('PUT', '/views/prefs', { mod: 'leads', defaultId: other.id }, 'sam')).status, 422);
    await call('DELETE', `/views/${v.id}`, undefined, 'sam');
    const got = (await call('GET', '/views', undefined, 'sam')).body.prefs;
    assert.equal(got.defaults.leads, undefined);
    assert.equal(got.defaults.deals, 'std-deals-mine');
    assert.equal((await call('POST', '/views/used', { id: 'std-deals-mine' }, 'sam')).status, 204);
    assert.ok((await call('GET', '/views', undefined, 'sam')).body.prefs.used['std-deals-mine']);
  });

  it('admins hide standard views from roles, but every role keeps one', async () => {
    let res = await call('PUT', '/views/standard/std-leads-new', { hiddenFor: ['role-rep'] });
    assert.equal(res.status, 200);
    assert.deepEqual((await call('GET', '/views', undefined, 'sam')).body.stdHidden, { 'std-leads-new': ['role-rep'] });
    assert.deepEqual((await call('GET', '/views', undefined, 'viewer')).body.stdHidden, {}, 'other roles are not told');
    await call('PUT', '/views/standard/std-leads-mine', { hiddenFor: ['role-rep'] });
    res = await call('PUT', '/views/standard/std-leads-all', { hiddenFor: ['role-rep'] });
    assert.equal(res.status, 422);
    assert.equal((await call('PUT', '/views/standard/std-leads-all', { hiddenFor: [] }, 'rep')).status, 403);
    assert.equal((await call('PUT', '/views/standard/nope', { hiddenFor: [] })).status, 404);
    await call('PUT', '/views/standard/std-leads-new', { hiddenFor: [] });
    await call('PUT', '/views/standard/std-leads-mine', { hiddenFor: [] });
  });

  it('limits personal views per person and shared views per module', async () => {
    const mine = (store.savedViews.all() as SavedView[]).filter((v) => v.mod === 'tickets' && v.ownerId === 'user-3').length;
    for (let i = mine; i < VIEW_LIMITS.personal; i++) await make({ mod: 'tickets', name: `T${i}`, conds: [] }, 'viewer');
    const res = await call('POST', '/views', view({ mod: 'tickets', name: 'One too many', conds: [] }), 'viewer');
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'view_limit');
    // Someone else still has room.
    await make({ mod: 'tickets', name: 'Sam’s ticket view', conds: [] }, 'sam');
  });
});
