import './setup.js';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { store, newId, type CollectionName, type ListQuery } from '../src/db.js';
import { listRecords, type ListAccess } from '../src/lists.js';
import { TABLE_MAPS, sameRecord, firstDifference } from '../src/tables.js';
import { columnsOf } from '../src/tenancy.js';
import type { Viewer } from '../src/access.js';
import { useDemoBank } from './helpers.js';

/**
 * Phase 3c step 3b: lists worked out in SQL must give what the in-memory list gave,
 * record for record and in the same order.
 */

before(useDemoBank);

const memory = (name: CollectionName, query: ListQuery, keep?: (r: any) => boolean) => (store[name] as any).list(query, keep);

async function same(name: CollectionName, query: ListQuery, access?: ListAccess, keep?: (r: any) => boolean) {
  const want = memory(name, query, keep);
  const got = await listRecords<any>(name, query, access);
  const label = `${name} ${JSON.stringify(query)}`;
  assert.equal(got.total, want.total, `${label}: total`);
  assert.equal(got.totalPages, want.totalPages, `${label}: totalPages`);
  assert.deepEqual([got.page, got.pageSize], [want.page, want.pageSize], `${label}: page`);
  assert.deepEqual(got.data.map((r: any) => r.id), want.data.map((r: any) => r.id), `${label}: ids in order`);
  got.data.forEach((r: any, i: number) => assert.ok(sameRecord(want.data[i], r), `${label}: ${r.id} ${firstDifference(want.data[i], r)}`));
}

/** A value of the field as the front end would send it in a query string. */
const asQuery = (value: unknown) => (value === null ? 'null' : Array.isArray(value) ? value.join(',') : String(value));

describe('lists in SQL', () => {
  it('pages and searches every table like memory does', async () => {
    for (const map of TABLE_MAPS) {
      const name = map.collection;
      for (const query of [{}, { page: 2, pageSize: 5 }, { page: 99 }, { pageSize: 100 }, { pageSize: 0 }, { q: 'a' }, { q: '  AN ' }, { q: 'zzz-none' }]) {
        await same(name, query as ListQuery);
      }
    }
  });

  it('filters and sorts on every field like memory does', async () => {
    const columns = await columnsOf();
    for (const map of TABLE_MAPS) {
      const name = map.collection;
      const items = (store[name] as any).all() as any[];
      const info = columns.get(map.table)!;
      for (const f of map.fields) {
        const udt = info.get(f.col)!.udt;
        // JSON fields fall back to memory; they are covered by the fallback test below.
        if (udt === 'json' || udt === 'jsonb') continue;
        const values = [...new Set(items.map((r) => r[f.field]).filter((v) => v !== undefined).map(asQuery))].slice(0, 3);
        // Memory skips a filter when the first record lacks the field; SQL always filters (next test).
        if (items.every((r) => f.field in r)) for (const value of values) await same(name, { [f.field]: value, pageSize: 100 });
        await same(name, { sort: f.field, pageSize: 100 });
        await same(name, { sort: `-${f.field}`, pageSize: 100 });
      }
      await same(name, { unknownKey: 'x' } as ListQuery);
    }
  });

  it('filters on a field even when the newest record does not have it', async () => {
    const units = store.orgUnits.all() as any[];
    const withCode = units.filter((u) => u.code);
    assert.ok(withCode.length > 0, 'seed has a unit with a code');
    const code = withCode[0].code;
    const got = await listRecords<any>('orgUnits', { code });
    assert.deepEqual(got.data.map((u: any) => u.id), units.filter((u) => u.code === code).map((u) => u.id));
  });

  it('answers from memory where SQL cannot match it exactly (JSON fields, settings)', async () => {
    await same('products', { sort: 'priceHistory' });
    await same('layouts', {});
    await same('pageLayouts', { q: 'a' });
  });

  it('shows Own and Branch people only what inScope lets them see', async () => {
    const { inScope } = await import('../src/access.js');
    const branchId = store.users.all().find((u) => u.branchId)?.branchId ?? 'branch-ho';
    const people: Viewer[] = [
      { id: 'user-2', role: 'rep', roleId: 'role-rep', branchId: null },
      { id: 'user-2', role: 'rep', roleId: 'role-rep', branchId },
      { id: 'nobody', role: 'rep', roleId: 'role-rep', branchId: 'no-branch' },
    ];
    for (const viewer of people) {
      for (const module of ['leads', 'contacts', 'accounts', 'deals', 'products', 'tickets', 'campaigns', 'quotes', 'tasks', 'meetings'] as const) {
        for (const level of ['own', 'branch', 'none', 'all'] as const) {
          await same(module, { pageSize: 100 }, { kind: 'module', viewer, module, level }, level === 'all' ? undefined : (r) => inScope(viewer, module, level, r));
        }
      }
    }
  });

  it('shows activity only about records the person may see', async () => {
    const { activityVisible } = await import('../src/access.js');
    const own = { view: 'own', create: 'own', edit: 'own', delete: 'none', export: 'none' };
    const scopes = Object.fromEntries(['leads', 'contacts', 'accounts', 'deals', 'tickets', 'campaigns', 'quotes', 'tasks', 'meetings'].map((m) => [m, own]));
    store.roleDefs.create({ id: 'role-own-test', name: 'Own only', description: '', isSystem: false, baseRole: 'rep', permissions: [], scopes } as any);
    const deals = store.deals.all() as any[];
    const about = (id: string, recordModule: string, recordId: string) => ({
      id, text: 'Test', icon: 'note', when: new Date().toISOString(), type: 'note', userId: 'user-1', userName: 'Alex Admin',
      recordModule, recordId, recordName: 'x', outcome: '', notes: '', system: false,
    });
    const added = [
      about('act-other', 'deals', deals.find((d) => d.ownerId !== 'user-2').id),
      about('act-mine', 'deals', deals.find((d) => d.ownerId === 'user-2').id),
      about('act-gone', 'deals', 'deal-removed'),
    ];
    added.forEach((a) => store.activities.create(a as any));
    try {
      const viewer: Viewer = { id: 'user-2', role: 'rep', roleId: 'role-own-test', branchId: null };
      const want = (store.activities.all() as any[]).filter((a) => activityVisible(viewer, a)).length;
      assert.ok(want < store.activities.all().length, 'the test role hides some activity');
      await same('activities', { pageSize: 100 }, { kind: 'activities', viewer }, (a) => activityVisible(viewer, a));
      await same('activities', { recordModule: 'deals', pageSize: 100 }, { kind: 'activities', viewer }, (a) => activityVisible(viewer, a));
    } finally {
      store.roleDefs.remove('role-own-test');
      store.activities.removeMany(added.map((a) => a.id));
    }
  });

  it('sees a change made in memory that no request has saved yet', async () => {
    const lead = { ...store.leads.all()[0], id: newId('lead'), name: 'Unsaved Ulla' };
    store.leads.create(lead);
    const found = await listRecords<any>('leads', { q: 'unsaved ulla' });
    assert.deepEqual(found.data.map((r: any) => r.id), [lead.id]);
    store.leads.remove(lead.id);
    assert.equal((await listRecords<any>('leads', { q: 'unsaved ulla' })).total, 0);
  });
});
