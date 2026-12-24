import './setup.js';
import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { demoToken, useDemoBank } from './helpers.js';
import type { Role } from '../src/types.js';
import { DEMO_BANK_ID } from '../src/banks.js';
import { forgetBankStore } from '../src/tenancy.js';

let server: Server;
let base: string;

before(async () => {
  await useDemoBank();
  server = await new Promise<Server>(resolve => {
    const listener = createApp().listen(0, () => resolve(listener));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

async function call(method: string, path: string, body?: unknown, role: Role = 'admin') {
  const response = await fetch(base + path, {
    method, headers: { Authorization: `Bearer ${demoToken(role)}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
}

it('keeps drafts private, rejects stale saves, publishes and restores a historical snapshot across reloads', async () => {
  assert.equal((await call('GET', '/setup/draft', undefined, 'rep')).status, 403);
  const initial = (await call('GET', '/setup/draft')).body;
  const settings = structuredClone(initial.settings);
  settings.statusCodeSets[0].options.push('Under review');
  const id = settings.statusCodeSets[0].id;
  const payload = { revision: initial.revision, settings };
  const saved = await call('PUT', '/setup/draft', payload);
  assert.equal(saved.status, 200);
  assert.equal((await call('PUT', '/setup/draft', payload)).status, 409);
  const visible = () => call('GET', '/statusCodeSets/' + id, undefined, 'viewer');
  assert.deepEqual((await visible()).body.options, initial.settings.statusCodeSets[0].options);
  forgetBankStore(DEMO_BANK_ID);
  const publish = { revision: saved.body.revision, note: 'Add review option' };
  assert.equal((await call('POST', '/setup/publish', publish)).status, 201);
  assert.equal((await call('POST', '/setup/publish', publish)).status, 409);
  forgetBankStore(DEMO_BANK_ID);
  assert.deepEqual((await visible()).body.options, settings.statusCodeSets[0].options);
  const history = (await call('GET', '/setup/versions')).body;
  assert.deepEqual(history.map((v: { number: number }) => v.number), [1, 0]);
  const current = (await call('GET', '/setup/draft')).body;
  const rollback = await call('POST', '/setup/versions/0/restore', { revision: current.revision });
  assert.equal(rollback.status, 200);
  assert.deepEqual((await visible()).body.options, settings.statusCodeSets[0].options);
  assert.equal((await call('POST', '/setup/publish', { revision: rollback.body.revision, note: 'Restore original' })).status, 201);
  assert.deepEqual((await visible()).body.options, initial.settings.statusCodeSets[0].options);
});

it('rejects an invalid draft and discards a saved one', async () => {
  const current = (await call('GET', '/setup/draft')).body;
  const row = current.settings.statusCodeSets[0];
  const invalid = { statusCodeSets: [row, row] };
  assert.equal((await call('PUT', '/setup/draft', { revision: current.revision, settings: invalid })).status, 422);
  const saved = await call('PUT', '/setup/draft', { revision: current.revision, settings: current.settings });
  assert.equal((await call('DELETE', '/setup/draft', { revision: saved.body.revision })).status, 204);
  assert.equal((await call('GET', '/setup/draft')).body.dirty, false);
});

it('opens a draft from before a standard list existed without showing that list as deleted', async () => {
  const newer = ['status-lead-source', 'status-account-industry', 'status-ticket-status', 'status-ticket-priority', 'status-quote-status', 'status-task-priority'];
  const current = (await call('GET', '/setup/draft')).body;
  const settings = structuredClone(current.settings);
  settings.statusCodeSets = settings.statusCodeSets.filter((s: { id: string }) => !newer.includes(s.id));
  assert.equal(settings.statusCodeSets.length, current.settings.statusCodeSets.length - newer.length);

  // Nothing else changed: no changes and no problems, and the lists are there to edit.
  const old = (await call('PUT', '/setup/draft', { revision: current.revision, settings })).body;
  assert.deepEqual(old.changes, []);
  assert.deepEqual(old.problems.filter((p: { level: string }) => p.level === 'error'), []);
  const ids = old.settings.statusCodeSets.map((s: { id: string }) => s.id);
  for (const id of newer) assert.ok(ids.includes(id), id);

  // A real change in such a draft is the only one shown, and it can be published.
  settings.statusCodeSets[0].options.push('On hold');
  const saved = (await call('PUT', '/setup/draft', { revision: old.revision, settings })).body;
  assert.equal(saved.changes.length, 1);
  assert.equal((await call('POST', '/setup/publish', { revision: saved.revision, note: 'From an old draft' })).status, 201);
  const after = (await call('GET', '/setup/draft')).body;
  assert.equal(after.dirty, false);
  assert.ok(after.settings.statusCodeSets[0].options.includes('On hold'));
});

it('keeps the old settings routes read-only, so Setup is the only way to change them', async () => {
  const live = (await call('GET', '/setup/draft')).body.settings;
  const routes: [string, string][] = [
    ['/customFieldDefs', live.customFieldDefs[0].id],
    ['/statusCodeSets', live.statusCodeSets[0].id],
    ['/roleDefs', live.roleDefs[0].id],
    ['/assignmentRules', (await call('GET', '/assignmentRules?pageSize=1')).body.data[0]?.id ?? 'none'],
    ['/dedupeRules', (await call('GET', '/dedupeRules?pageSize=1')).body.data[0]?.id ?? 'none'],
  ];
  for (const [path, id] of routes) {
    assert.equal((await call('GET', path, undefined, 'viewer')).status, 200, path);
    const before = await call('GET', `${path}/${id}`);
    for (const [method, url] of [['POST', path], ['PUT', `${path}/${id}`], ['PATCH', `${path}/${id}`], ['DELETE', `${path}/${id}`]]) {
      const res = await call(method, url, { name: 'Changed', label: 'Changed' });
      assert.equal(res.status, 405, `${method} ${url}`);
      assert.equal(res.body.error?.code ?? res.body.code, 'use_setup', `${method} ${url}`);
    }
    assert.deepEqual((await call('GET', `${path}/${id}`)).body, before.body, `${path} unchanged`);
  }
});
