import './setup.js';
import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { demoToken, useDemoBank } from './helpers.js';

let server: Server;
let base: string;

before(async () => {
  await useDemoBank();
  server = await new Promise<Server>((resolve) => {
    const listener = createApp().listen(0, () => resolve(listener));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(base + path, {
    method, headers: { Authorization: `Bearer ${demoToken('admin')}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = response.status === 204 ? '' : await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

async function draft(change: (s: any) => void) {
  const current = (await call('GET', '/setup/draft')).body;
  const settings = structuredClone(current.settings);
  change(settings);
  const saved = await call('PUT', '/setup/draft', { revision: current.revision, settings });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return saved.body;
}
const publish = async (note: string) => call('POST', '/setup/publish', { revision: (await call('GET', '/setup/draft')).body.revision, note });

const rule = (layouts: string[], extra: object = {}) => ({
  id: 'rule-home-cap', kind: 'validation', module: 'deals', name: 'Home loans up to 1 lakh', active: true,
  layouts, when: { event: 'save' }, conditions: [{ field: 'Amount', op: 'is over', value: '1 lakh' }],
  then: { block: { message: 'Home loans here go up to 1 lakh.' } }, order: 0, ...extra,
});

it('applies a rule only to records of the layouts it names', async () => {
  const studio = (await call('GET', '/pageLayouts/studio/deals')).body;
  const made = await call('POST', '/pageLayouts/studio/deals', { name: 'Home loan', categoryId: studio.categories[0].id });
  assert.equal(made.status, 201, JSON.stringify(made.body));

  // A layout that does not exist cannot be published.
  await draft((s) => { s.setupRules.push(rule(['Car loan'])); });
  const bad = await publish('Rule for a missing layout');
  assert.equal(bad.status, 422);
  assert.ok(bad.body.error.details.some((p: any) => /no deals layout called Car loan/.test(p.message)));

  await draft((s) => { s.setupRules = s.setupRules.map((r: any) => (r.id === 'rule-home-cap' ? rule(['Home loan']) : r)); });
  assert.equal((await publish('Home loan cap')).status, 201);

  const home = await call('POST', '/deals', { name: 'Big home', amount: 500000, stage: 'Qualification', ownerId: 'user-1', layoutName: 'Home loan' });
  assert.equal(home.status, 422);
  assert.equal(home.body.error.code, 'rule_blocked');
  const other = await call('POST', '/deals', { name: 'Big other', amount: 500000, stage: 'Qualification', ownerId: 'user-1', layoutName: 'Default' });
  assert.equal(other.status, 201, JSON.stringify(other.body));
  const none = await call('POST', '/deals', { name: 'Big no layout', amount: 500000, stage: 'Qualification', ownerId: 'user-1' });
  assert.equal(none.status, 201, 'no layout means the default layout');

  // Try it says why.
  const tried = (await call('POST', '/setup/rules/test', { rule: rule(['Home loan']), recordId: other.body.id })).body;
  assert.deepEqual([tried.checks[0].field, tried.checks[0].have, tried.checks[0].pass, tried.applies], ['Layout', 'Default', false, false]);

  // The layout editor lists the rule under its layout only.
  const rules = (await call('GET', `/pageLayouts/${made.body.id}/rules`)).body;
  assert.deepEqual(rules.only.map((r: any) => r.name), ['Home loans up to 1 lakh']);
  assert.ok(!rules.every.some((r: any) => r.id === 'rule-home-cap'));
});

it('also takes Layout as a condition', async () => {
  await draft((s) => {
    s.setupRules = s.setupRules.filter((r: any) => r.id !== 'rule-home-cap');
    s.setupRules.push(rule([], { id: 'rule-cond', conditions: [{ field: 'Layout', op: 'is', value: 'Default' }, { field: 'Amount', op: 'is over', value: '1 lakh' }] }));
  });
  assert.equal((await publish('Layout condition')).status, 201);
  assert.equal((await call('POST', '/deals', { name: 'Default big', amount: 500000, stage: 'Qualification', ownerId: 'user-1', layoutName: 'Default' })).status, 422);
  assert.equal((await call('POST', '/deals', { name: 'Home big', amount: 500000, stage: 'Qualification', ownerId: 'user-1', layoutName: 'Home loan' })).status, 201);
});

it('follows a layout rename and refuses to delete a layout rules use', async () => {
  await draft((s) => { s.setupRules = s.setupRules.filter((r: any) => r.id !== 'rule-cond'); s.setupRules.push(rule(['Home loan'])); });
  assert.equal((await publish('Back to the Home loan cap')).status, 201);
  // A draft is open while the layout is renamed: it stays publishable.
  await draft((s) => { s.setupRules.find((r: any) => r.id === 'rule-home-cap').name = 'Home loans capped'; });
  const layout = (await call('GET', '/pageLayouts/studio/deals')).body.layouts.find((l: any) => l.name === 'Home loan');
  const renamed = await call('PUT', `/pageLayouts/${layout.id}/details`, { name: 'Housing loan', description: '', categoryId: layout.categoryId, products: [], roles: [], branches: [], isDefault: false });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  const working = (await call('GET', '/setup/draft')).body.settings.setupRules.find((r: any) => r.id === 'rule-home-cap');
  assert.deepEqual(working.layouts, ['Housing loan']);
  assert.equal((await publish('Rename kept')).status, 201);
  assert.equal((await call('POST', '/deals', { name: 'Big housing', amount: 500000, stage: 'Qualification', ownerId: 'user-1', layoutName: 'Housing loan' })).status, 422);

  const refused = await call('DELETE', `/pageLayouts/${layout.id}`);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'layout_in_rules');
  assert.match(refused.body.error.message, /Home loans capped/);
});
