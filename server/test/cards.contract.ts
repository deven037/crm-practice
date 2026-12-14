import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import express from 'express';
import { store } from '../src/db.js';
import { demoToken, useDemoBank } from './helpers.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { cardsRouter, publishedCards } from '../src/routes/cards.js';
import { cardBodySchema, cardUsage, recordSources, starterCards } from '../src/cardModel.js';
import { CardDef, Role } from '../src/types.js';

let server: Server;
let base = '';
const made: string[] = [];

before(async () => {
  await useDemoBank();
  const app = express();
  app.use(express.json());
  app.use('/api/cards', cardsRouter);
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
  for (const id of made) store.cardDefs.remove(id);
  store.dashboardLayouts.remove('user-user-2');
});

async function call(method: string, path: string, body?: object, role: Role = 'admin') {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${demoToken(role)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const draft = (o: object = {}) => cardBodySchema.parse({
  name: 'Big deals', place: 'record', module: 'contacts', type: 'list', source: 'deals.accountId@accountId',
  filters: [{ field: 'amount', op: 'gt', value: '100000' }], columns: ['name', 'amount'], who: { roles: ['role-admin', 'role-rep'], branches: 'all' }, ...o,
});

async function create(o: object = {}): Promise<CardDef> {
  const res = await call('POST', '/cards', { draft: draft(o) });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  made.push(res.body.id);
  return res.body;
}

describe('Setup › Cards', () => {
  it('every bank starts with the ready-made cards, published', async () => {
    const res = await call('GET', '/cards');
    assert.equal(res.status, 200);
    for (const s of starterCards()) assert.ok(res.body.some((c: CardDef) => c.id === s.id && c.version === 1), s.id);
  });

  it('only admins make or read cards in Setup', async () => {
    assert.equal((await call('GET', '/cards', undefined, 'rep')).status, 403);
    assert.equal((await call('POST', '/cards', { draft: draft() }, 'rep')).status, 403);
  });

  it('keeps a new card in draft, out of what everyone gets, until it is published', async () => {
    const c = await create();
    assert.equal(c.version, 0);
    assert.equal(c.published, null);
    assert.ok(!publishedCards().some((p) => p.id === c.id));

    const pub = await call('POST', `/cards/${c.id}/publish`, { note: 'first' });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    assert.equal(pub.body.version, 1);
    const shown = publishedCards().find((p) => p.id === c.id)!;
    assert.equal(shown.kind, `card:${c.id}`);
    assert.equal(shown.name, 'Big deals');

    // A later draft does not change what people see.
    await call('PUT', `/cards/${c.id}`, { draft: draft({ name: 'Bigger deals' }) });
    assert.equal(publishedCards().find((p) => p.id === c.id)!.name, 'Big deals');
  });

  it('blocks publishing a card with problems, and says what they are', async () => {
    const c = await create({ name: 'Problems', columns: [], who: { roles: [], branches: 'all' }, filters: [{ field: 'nope', op: 'is', value: 'x' }] });
    const res = await call('POST', `/cards/${c.id}/publish`, {});
    assert.equal(res.status, 422);
    const msgs = (res.body.error.details.problems as { message: string }[]).map((p) => p.message);
    assert.ok(msgs.includes('Pick at least one column.'));
    assert.ok(msgs.includes('Nobody can see it: pick at least one role.'));
    assert.ok(msgs.some((m) => m.includes('“nope” is not a field')));
  });

  it('refuses a name another card has, and sources a module cannot read', async () => {
    const same = await create({ name: 'products held' });
    assert.match((await call('POST', `/cards/${same.id}/publish`, {})).body.error.message, /already called/);
    const far = await create({ name: 'Far away', source: 'quotes.dealId' });
    assert.match((await call('POST', `/cards/${far.id}/publish`, {})).body.error.message, /cannot read/);
  });

  it('keeps record-only kinds off the Dashboard', async () => {
    const c = await create({ name: 'Dash fields', place: 'dashboard', module: null, type: 'fields', fields: { keys: ['name'], columns: 2, hideEmpty: true } });
    assert.match((await call('POST', `/cards/${c.id}/publish`, {})).body.error.message, /needs one record/);
    const ok = await create({ name: 'Dash list', place: 'dashboard', module: null, source: 'deals', filters: [] });
    assert.equal((await call('POST', `/cards/${ok.id}/publish`, {})).status, 200);
    // Once published it stays a Dashboard card.
    const moved = await call('PUT', `/cards/${ok.id}`, { draft: draft({ name: 'Dash list' }) });
    assert.equal(moved.status, 422);
    assert.equal(moved.body.error.code, 'card_in_use');
  });

  it('rolls back to an earlier version as a new one', async () => {
    const c = await create({ name: 'Versions' });
    await call('POST', `/cards/${c.id}/publish`, {});
    await call('PUT', `/cards/${c.id}`, { draft: draft({ name: 'Versions', limit: 10 }) });
    await call('POST', `/cards/${c.id}/publish`, { note: 'ten rows' });
    const back = await call('POST', `/cards/${c.id}/rollback`, { version: 1 });
    assert.equal(back.status, 200);
    assert.equal(back.body.version, 3);
    assert.equal(back.body.published.limit, 5);
    assert.deepEqual(back.body.versions.map((v: { version: number }) => v.version), [3, 2, 1]);
  });

  it('deleting a card takes it off layout drafts and dashboards', async () => {
    const c = await create({ name: 'Doomed' });
    await call('POST', `/cards/${c.id}/publish`, {});
    const layout = store.pageLayouts.all().find((l) => l.module === 'contacts')!;
    const before = structuredClone(layout);
    const pages = [{ id: 'p', name: 'Detail', kind: 'record' as const, tabs: [{ id: 't', name: 'Main', roles: [], cards: [{ id: 'x', kind: `card:${c.id}`, w: 6, h: 3 }] }] }];
    store.pageLayouts.replace(layout.id, { ...layout, draft: pages } as never);
    store.dashboardLayouts.create({ id: 'user-user-2', userId: 'user-2', cards: [{ id: `card:${c.id}`, span: 6, rows: null, hidden: false }], updatedAt: '' });
    const usage = cardUsage(c.id);
    assert.deepEqual(usage.layouts.map((l) => l.id), [layout.id]);
    assert.equal(usage.dashboards, 1);

    assert.equal((await call('DELETE', `/cards/${c.id}`)).status, 204);
    const after = store.pageLayouts.get(layout.id) as unknown as { draft: typeof pages };
    assert.equal(after.draft[0].tabs[0].cards.length, 0);
    assert.equal(store.dashboardLayouts.get('user-user-2')!.cards.length, 0);
    store.pageLayouts.replace(layout.id, before);
  });
});

describe('what a card may read', () => {
  it('finds linked records by lookup, one and two steps away', () => {
    const s = recordSources('contacts');
    assert.ok(s.includes('self'));
    assert.ok(s.includes('tickets.contactId'));
    assert.ok(s.includes('activities.record'));
    assert.ok(s.includes('deals.accountId@accountId'), 'the contact’s account’s deals');
    assert.ok(!s.includes('deals.contactId'), 'deals have no contact lookup');
  });
});
