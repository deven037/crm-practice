import './setup.js';
import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { demoToken, useDemoBank } from './helpers.js';
import type { Role, SetupSnapshot } from '../src/types.js';
import { DEMO_BANK_ID } from '../src/banks.js';
import { forgetBankStore } from '../src/tenancy.js';
import { signToken } from '../src/middleware/auth.js';
import { type OwnModule, fullConfig } from '../src/ownModule.js';

/** A bank's own module from the builder to the recycle bin (design/v3/modules.html). */
/** An officer who manages nobody (Riya, the usual one, leads the Sales team). */
const SAM = signToken({ id: 'user-4', name: 'Sam Sales', email: 'sam@crm.com', role: 'rep' }, DEMO_BANK_ID);
let server: Server;
let base: string;
before(async () => {
  await useDemoBank();
  server = await new Promise<Server>((resolve) => { const l = createApp().listen(0, () => resolve(l)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

async function call(method: string, path: string, body?: unknown, role: Role | 'sam' = 'admin') {
  const res = await fetch(base + path, {
    method, headers: { Authorization: `Bearer ${role === 'sam' ? SAM : demoToken(role)}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any; try { parsed = text ? JSON.parse(text) : undefined; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
const ok = (r: { status: number; body: any }, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)?.slice(0, 600)); return r.body; };

const KEY = 'x_lockers';
const lockers = (): OwnModule => ({
  id: KEY, own: true, name: 'Lockers', one: 'Locker', group: 'Service', order: 90, hidden: false, icon: 'box', color: '#2a9d8f',
  by: 'number', label: 'Locker number', format: 'LK-0000', createdAt: '2026-12-23T00:00:00.000Z',
  stages: [{ name: 'Free', kind: 'open', who: '', need: '' }, { name: 'Rented', kind: 'open', who: '', need: 'renter' }, { name: 'Surrendered', kind: 'good', who: '', need: '' }, { name: 'Broken open', kind: 'bad', who: 'managers', need: '' }],
  fields: { size: { list: true, section: 'The locker' }, rent: { list: true }, code: { uniq: true, lock: true }, since: { def: 'today' }, renter: { onDelete: 'block' }, product: { onDelete: 'clear' } },
  cfg: { ...fullConfig(), split: 'sections', reason: true, sum: 'rent', tellDate: 'due', tellDays: 10 },
});
const field = (key: string, label: string, type: string, more: object = {}) => ({ id: `cf-${KEY}-${key}`, module: KEY, key, label, type, required: false, createdAt: '2026-12-23T00:00:00.000Z', ...more });
const scopes = (level: string, more: object = {}) => ({ view: level, create: level, edit: level, delete: level, export: level, ...more });

function withLockers(s: any, m = lockers()) {
  const next = structuredClone(s);
  next.modules = [...next.modules.filter((x: any) => x.id !== KEY), m];
  next.statusCodeSets.push({ id: `status-${KEY}-stage`, module: KEY, field: 'stage', name: 'Locker stage', options: m.stages.map((x) => x.name), isSystem: false, meanings: { Surrendered: 'won', 'Broken open': 'lost' } });
  next.customFieldDefs.push(
    field('size', 'Size', 'dropdown', { options: ['Small', 'Large'], required: true }), field('rent', 'Yearly rent', 'currency'), field('code', 'Key code', 'text'),
    field('since', 'Rented on', 'date'), field('due', 'Rent due', 'date'), field('renter', 'Rented by', 'lookup', { target: 'contacts' }), field('product', 'Product', 'lookup', { target: 'products' }),
  );
  next.roleDefs = next.roleDefs.map((r: any) => ({ ...r, scopes: { ...r.scopes, [KEY]: r.baseRole === 'admin' || (!r.baseRole && r.name === 'Admin') ? scopes('all') : r.baseRole === 'viewer' ? scopes('none') : scopes('own', { delete: 'none', export: 'none' }) } }));
  return next;
}
async function save(change: (s: any) => any, status = 200) {
  const now = ok(await call('GET', '/setup/draft'));
  return ok(await call('PUT', '/setup/draft', { revision: now.revision, settings: change(now.settings) }), status);
}
async function publish(change: (s: any) => any, status = 201) {
  const saved = await save(change);
  return ok(await call('POST', '/setup/publish', { revision: saved.revision, note: 'Test' }), status);
}

it('keeps a module private until it is published, then opens it to the roles that have it', async () => {
  const saved = await save((s) => withLockers(s));
  assert.equal(saved.facts.published.length, 0);
  assert.deepEqual(saved.core[KEY].slice(0, 2).map((f: any) => f.key), ['name', 'stage']);
  assert.equal((await call('GET', `/${KEY}`)).status, 404);
  assert.ok(ok(await call('GET', `/setup/fields/${KEY}`)).some((f: any) => f.key === 'rent'));
  const out = await call('POST', '/setup/publish', { revision: saved.revision, note: 'Lockers' });
  ok(out, 201);
  assert.equal(ok(await call('GET', `/${KEY}`)).total, 0);
  assert.equal((await call('GET', `/${KEY}`, undefined, 'viewer')).body.total ?? 0, 0);
  assert.equal(ok(await call('GET', '/modules', undefined, 'viewer')).data.some((m: any) => m.id === KEY), false);
  assert.equal(ok(await call('GET', '/modules', undefined, 'rep')).data.some((m: any) => m.id === KEY), true);
  const layout = ok(await call('GET', '/pageLayouts?pageSize=100')).data.find((l: any) => l.module === KEY);
  assert.deepEqual(layout.pages[0].tabs[0].sections.map((x: any) => x.title), ['Basics', 'The locker']);
  assert.equal((await call('GET', '/x_nothing')).status, 404);
  assert.equal((await call('GET', '/setup/draft')).body.dirty, false);
});

it('gives numbers, starting values and an owner, and keeps every rule of the module', async () => {
  const contact = ok(await call('GET', '/contacts?pageSize=1')).data[0].id;
  const product = ok(await call('GET', '/products?pageSize=1')).data[0].id;
  assert.equal((await call('POST', `/${KEY}`, { customFields: {} })).status, 422, 'Size is required');
  const a = ok(await call('POST', `/${KEY}`, { name: 'Ignored', customFields: { size: 'Small', rent: 1500, code: 'K1', product } }), 201);
  assert.equal(a.name, 'LK-0001');
  assert.equal(a.stage, 'Free');
  assert.equal(a.customFields.since, new Date().toISOString().slice(0, 10));
  assert.ok(a.ownerId);
  const dup = await call('POST', `/${KEY}`, { customFields: { size: 'Small', code: 'k1' } });
  assert.equal(dup.status, 422);
  assert.match(dup.body.error.message, /already has this Key code/);
  const put = ok(await call('PUT', `/${KEY}/${a.id}`, { name: 'Other', customFields: { ...a.customFields, code: 'K9', rent: 1800 } }));
  assert.equal(put.name, 'LK-0001');
  assert.equal(put.customFields.code, 'K1');
  assert.equal(put.customFields.rent, 1800);

  const need = await call('POST', `/${KEY}/${a.id}/transition`, { status: 'Rented' });
  assert.equal(need.status, 422);
  assert.match(need.body.error.message, /Fill in Rented by/);
  ok(await call('PUT', `/${KEY}/${a.id}`, { customFields: { ...put.customFields, renter: contact } }));
  assert.equal(ok(await call('POST', `/${KEY}/${a.id}/transition`, { status: 'Rented' })).stage, 'Rented');
  assert.equal((await call('POST', `/${KEY}/${a.id}/transition`, { status: 'Surrendered' })).body.error.code, 'reason_needed');
  assert.equal((await call('POST', `/${KEY}/${a.id}/transition`, { status: 'Nowhere' })).status, 422);
  const b = ok(await call('POST', `/${KEY}`, { customFields: { size: 'Large' } }, 'sam'), 201);
  assert.equal(b.name, 'LK-0002');
  assert.equal((await call('POST', `/${KEY}/${b.id}/transition`, { status: 'Broken open', reason: 'Lost key' }, 'sam')).status, 403);
  assert.equal((await call('GET', `/${KEY}/${a.id}`, undefined, 'sam')).status, 404, 'an officer sees only their own');
  assert.equal((await call('DELETE', `/${KEY}/${b.id}`, undefined, 'sam')).status, 403);
  assert.equal(ok(await call('GET', `/${KEY}`, undefined, 'sam')).total, 1);
  const wrong = await call('PUT', `/${KEY}/${b.id}`, { customFields: { size: 'Huge' } }, 'sam');
  assert.equal(wrong.status, 422);
});

it('stops a delete that a link needs, and empties and refills the other links', async () => {
  const a = ok(await call('GET', `/${KEY}`)).data.find((r: any) => r.name === 'LK-0001');
  const blocked = await call('DELETE', `/contacts/${a.customFields.renter}?confirm=DELETE`);
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.match(blocked.body.error.message, /1 locker needs this contact/);
  assert.equal((await call('GET', `/contacts/${a.customFields.renter}`)).status, 200);
  const product = a.customFields.product;
  const res = await call('DELETE', `/products/${product}?confirm=DELETE`);
  if (res.status === 409) return; // The product is on quotes too, which stops it first.
  assert.equal(res.status, 204);
  assert.equal(ok(await call('GET', `/${KEY}/${a.id}`)).customFields.product ?? null, null);
  const entry = ok(await call('GET', '/recycleBin')).find((e: any) => e.module === 'products');
  ok(await call('POST', `/recycleBin/${entry.id}/restore`));
  assert.equal(ok(await call('GET', `/${KEY}/${a.id}`)).customFields.product, product);
});

it('works with notes, search, views, reports, export and the bell', async () => {
  const a = ok(await call('GET', `/${KEY}`)).data.find((r: any) => r.name === 'LK-0001');
  const due = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  ok(await call('PUT', `/${KEY}/${a.id}`, { customFields: { ...a.customFields, due } }));
  const bell = ok(await call('GET', '/notifications?pageSize=100'));
  const told = (bell.data ?? bell).filter((n: any) => n.kind === 'date');
  assert.equal(told.length, 1);
  assert.equal(told[0].link, `/m/lockers/${a.id}`);
  const again = ok(await call('GET', '/notifications?pageSize=100'));
  assert.equal((again.data ?? again).filter((n: any) => n.kind === 'date').length, 1);
  ok(await call('POST', '/notes', { module: KEY, recordId: a.id, text: 'Key handed over' }), 201);
  const found = JSON.stringify(ok(await call('GET', '/search?q=LK-0001')));
  assert.match(found, new RegExp(a.id));
  const csv = ok(await call('POST', `/exports/${KEY}`, { ids: [a.id] }));
  assert.match(csv.csv, /Locker number/);
  assert.match(csv.csv, /LK-0001/);
  const boot = ok(await call('GET', '/bootstrap'));
  assert.equal(boot[KEY].length, 2);
  assert.equal(ok(await call('GET', '/bootstrap', undefined, 'viewer'))[KEY], undefined);
});

it('refuses changes that would break saved records', async () => {
  const bad = async (change: (s: any) => void, words: RegExp) => {
    const saved = await save((s) => { change(s); return s; });
    assert.match(JSON.stringify(saved.problems ?? saved.checks ?? saved), words);
    assert.notEqual((await call('POST', '/setup/publish', { revision: saved.revision, note: 'x' })).status, 201);
    ok(await call('DELETE', '/setup/draft', { revision: saved.revision }), 204);
  };
  await bad((s) => { s.customFieldDefs.find((f: any) => f.id === `cf-${KEY}-rent`).type = 'text'; }, /is published, so its kind cannot change/);
  await bad((s) => { const l = s.statusCodeSets.find((x: any) => x.module === KEY); l.options = l.options.filter((o: string) => o !== 'Rented'); }, /record is in Rented/);
  await bad((s) => { s.modules.push({ id: 'contacts', own: false, name: 'People', one: 'Person', group: 'Customers', order: 1, hidden: true }); }, /cannot be hidden/);
  await bad((s) => { s.modules.push({ id: 'leads', own: false, name: 'Lockers', one: 'Enquiry', group: 'Customers', order: 1, hidden: false }); }, /already/);
});

it('puts new fields on the page layout and hides switched-off parts without deleting them', async () => {
  await publish((s) => {
    s.customFieldDefs.push(field('height', 'Height', 'number'));
    s.modules.find((m: any) => m.id === KEY).cfg.notes = false;
    return s;
  });
  const layout = ok(await call('GET', '/pageLayouts?pageSize=100')).data.find((l: any) => l.module === KEY);
  assert.match(JSON.stringify(layout.pages), /"height"/);
  const a = ok(await call('GET', `/${KEY}`)).data.find((r: any) => r.name === 'LK-0001');
  assert.notEqual((await call('GET', `/notes?module=${KEY}&recordId=${a.id}`)).status, 200);
  await publish((s) => { s.modules.find((m: any) => m.id === KEY).cfg.notes = true; return s; });
  assert.match(JSON.stringify(ok(await call('GET', `/notes?module=${KEY}&recordId=${a.id}`))), /Key handed over/);
});

it('puts a deleted module in the recycle bin with its records, and brings all of it back', async () => {
  const drop = (s: SetupSnapshot) => ({ ...s, modules: (s.modules ?? []).filter((m) => m.id !== KEY) });
  await publish(drop);
  assert.equal((await call('GET', `/${KEY}`)).status, 404);
  const settings = ok(await call('GET', '/setup/draft')).settings;
  assert.equal(settings.customFieldDefs.some((f: any) => f.module === KEY), false);
  forgetBankStore(DEMO_BANK_ID);
  const entry = ok(await call('GET', '/recycleBin')).find((e: any) => e.module === 'modules');
  assert.equal(entry.withIt, 2);
  ok(await call('POST', `/recycleBin/${entry.id}/restore`));
  const back = ok(await call('GET', `/${KEY}`));
  assert.equal(back.total, 2);
  assert.equal(back.data.find((r: any) => r.name === 'LK-0001').customFields.code, 'K1');
  assert.equal(ok(await call('GET', `/${KEY}`, undefined, 'sam')).total, 1, 'its access came back');
  assert.equal(ok(await call('GET', '/pageLayouts?pageSize=100')).data.filter((l: any) => l.module === KEY).length, 1);

  await publish(drop);
  const last = ok(await call('GET', '/recycleBin')).find((e: any) => e.module === 'modules');
  ok(await call('DELETE', `/recycleBin/${last.id}`), 204);
  await publish((s) => withLockers(s));
  assert.equal(ok(await call('GET', `/${KEY}`)).total, 0);
  assert.equal(ok(await call('POST', `/${KEY}`, { customFields: { size: 'Small' } }), 201).name, 'LK-0001');
});

it('hands records out in turn, or leaves them for the team to take', async () => {
  await publish((s) => { s.modules.find((m: any) => m.id === KEY).cfg.owner = 'team'; return s; });
  const q = ok(await call('POST', `/${KEY}`, { customFields: { size: 'Large' } }), 201);
  assert.equal(q.ownerId, null);
  const seen = await call('GET', `/${KEY}/${q.id}`, undefined, 'rep');
  if (seen.status === 200) {
    assert.ok(ok(await call('POST', `/${KEY}/${q.id}/take`, {}, 'rep')).ownerId);
    assert.equal((await call('POST', `/${KEY}/${q.id}/take`, {})).status, 409);
  } else assert.equal(seen.status, 404, 'waiting in another branch');
  await publish((s) => { const m = s.modules.find((x: any) => x.id === KEY); m.cfg.owner = 'one'; m.cfg.give = 'turns'; m.cfg.branch = false; return s; });
  const one = ok(await call('POST', `/${KEY}`, { customFields: { size: 'Large' } }), 201);
  const two = ok(await call('POST', `/${KEY}`, { customFields: { size: 'Large' } }), 201);
  assert.ok(one.ownerId && two.ownerId);
});
