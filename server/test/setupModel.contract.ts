import './setup.js';
import { after, before, describe, it } from 'node:test';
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
  server = await new Promise<Server>((resolve) => {
    const listener = createApp().listen(0, () => resolve(listener));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

async function call(method: string, path: string, body?: unknown, role: Role = 'admin') {
  const response = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${demoToken(role)}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
}

/** Reads the draft, lets `change` edit its settings, saves it and returns the saved state. */
async function edit(change: (s: any) => void) {
  const current = (await call('GET', '/setup/draft')).body;
  const settings = structuredClone(current.settings);
  change(settings);
  const saved = await call('PUT', '/setup/draft', { revision: current.revision, settings });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return saved.body;
}

async function publish(note: string) {
  const state = (await call('GET', '/setup/draft')).body;
  return call('POST', '/setup/publish', { revision: state.revision, note });
}

async function discard() {
  const state = (await call('GET', '/setup/draft')).body;
  if (state.dirty) assert.equal((await call('DELETE', '/setup/draft', { revision: state.revision })).status, 204);
}

const field = (over: Record<string, unknown>) => ({ module: 'deals', required: false, createdAt: new Date().toISOString(), ...over });

describe('Setup 3.0 snapshot', () => {
  it('holds every part of Setup, seeded for the demo bank', async () => {
    const s = (await call('GET', '/setup/draft')).body.settings;
    assert.deepEqual(Object.keys(s).sort(), ['customFieldDefs', 'modules', 'orgUnits', 'recordTypes', 'roleDefs', 'setupRules', 'statusCodeSets']);
    assert.ok(s.recordTypes.some((r: any) => r.code === 'RB'));
    assert.deepEqual(s.orgUnits.map((u: any) => u.kind), ['region', 'branch', 'team']);
    assert.equal(s.roleDefs.find((r: any) => r.id === 'role-viewer').scopes.deals.create, 'none');
  });

  it('adds formula fields, shows the changes and checks, and publishes them for everyone', async () => {
    const draft = await edit((s) => {
      s.customFieldDefs.push(
        field({ id: 'f-rate', key: 'rate', label: 'Interest rate', type: 'number' }),
        field({ id: 'f-tenure', key: 'tenure', label: 'Tenure', type: 'number' }),
        field({ id: 'f-emi', key: 'emi', label: 'EMI', type: 'formula', formula: 'ROUND(Amount * (Rate / 1200) / (1 - (1 + Rate / 1200) ^ -Tenure), 0)' })
      );
    });
    assert.deepEqual(draft.changes.map((c: any) => `${c.change} ${c.name}`).sort(), ['add EMI', 'add Interest rate', 'add Tenure']);
    assert.deepEqual(draft.problems, []);
    // Not live yet: ordinary users still see the old fields.
    assert.ok(!(await call('GET', '/customFieldDefs?pageSize=100', undefined, 'rep')).body.data.some((d: any) => d.key === 'emi'));

    const tested = await call('POST', '/setup/formula/test', { module: 'deals', formula: 'ROUND(Amount * (Rate / 1200) / (1 - (1 + Rate / 1200) ^ -Tenure), 0)', values: { Amount: 4500000, 'Interest rate': 8.6, Tenure: 240 } });
    assert.deepEqual(tested.body, { value: 39337 });
    const broken = await call('POST', '/setup/formula/test', { module: 'deals', formula: 'Amout * 2' });
    assert.equal(broken.body.error, 'There is no field called Amout');

    const published = await publish('EMI on deals');
    assert.equal(published.status, 201);
    assert.deepEqual(published.body.changes.length, 3);
    forgetBankStore(DEMO_BANK_ID);
    assert.ok((await call('GET', '/customFieldDefs?pageSize=100', undefined, 'rep')).body.data.some((d: any) => d.key === 'emi'));
    const fields = (await call('GET', '/setup/fields/deals')).body;
    assert.deepEqual(fields.find((f: any) => f.key === 'rate').usedIn, [{ kind: 'Formula', name: 'EMI' }]);
  });

  it('blocks publishing a broken formula, a field still in use and a formula circle', async () => {
    await edit((s) => {
      s.customFieldDefs = s.customFieldDefs.filter((f: any) => f.id !== 'f-rate');
      s.customFieldDefs.push(
        field({ id: 'f-a', key: 'aa', label: 'A', type: 'formula', formula: 'B + 1' }),
        field({ id: 'f-b', key: 'bb', label: 'B', type: 'formula', formula: 'A + 1' }),
        field({ id: 'f-c', key: 'cc', label: 'C', type: 'formula', formula: 'ROUND(' })
      );
    });
    const res = await publish('should fail');
    assert.equal(res.status, 422);
    const messages = res.body.error.details.map((p: any) => p.message).join(' | ');
    assert.match(messages, /Interest rate cannot be deleted: it is used in formula EMI/);
    assert.match(messages, /A reads itself through other formulas/);
    assert.match(messages, /C: The formula ends too early/);
    await discard();
  });

  it('checks picklists, record types, branches, roles and rules', async () => {
    await edit((s) => {
      const stages = s.statusCodeSets.find((x: any) => x.id === 'status-deal-stage');
      stages.colors = { Qualification: '#2f6fe0', Nowhere: '#000000' };
      stages.dependsOn = { setId: 'status-deal-stage', map: {} };
      s.statusCodeSets = s.statusCodeSets.filter((x: any) => x.id !== 'status-lead-status');
      s.recordTypes.push({ id: 'rt-x', module: 'deals', name: 'Retail banking', code: 'XX', description: '', active: true, order: 3 });
      s.orgUnits.push({ id: 'team-orphan', kind: 'team', name: 'Orphans', parentId: 'region-west' });
      s.roleDefs = s.roleDefs.filter((r: any) => r.id !== 'role-viewer');
      s.setupRules.push({
        id: 'rule-1', kind: 'validation', module: 'deals', name: 'Big deals', active: true,
        when: { event: 'stage-enter', stage: 'Nowhere' }, conditions: [{ field: 'Amont', op: 'is over', value: '100' }], then: {}, order: 0,
      });
    });
    const problems = (await call('GET', '/setup/checks')).body.map((p: any) => p.message).join(' | ');
    for (const expected of [
      /a colour is set for "Nowhere"/, /depends on a list that does not exist/, /Lead Status is used by the app and cannot be deleted/,
      /same name or code as Retail banking/, /a team belongs to a branch/, /Viewer is a built-in role/,
      /there is no field called Amont/, /say what happens/, /there is no stage called Nowhere/,
    ]) assert.match(problems, expected);
    await discard();
  });

  it('removes a deleted field\'s values from records when published', async () => {
    const leads = (await call('GET', '/leads?pageSize=100')).body.data;
    const before = leads.find((l: any) => l.customFields?.referral_source);
    assert.ok(before);
    await edit((s) => { s.customFieldDefs = s.customFieldDefs.filter((f: any) => !['cf-lead-referral', 'cf-lead-risk'].includes(f.id)); });
    assert.equal((await publish('drop lead fields')).status, 201);
    const after = (await call('GET', `/leads/${before.id}`)).body;
    assert.ok(!('referral_source' in (after.customFields ?? {})) && !('renewal_risk' in (after.customFields ?? {})));
  });

  it('sends each module\'s own fields and, with a draft, what is live; tests a drafted rule on a record', async () => {
    const clean = (await call('GET', '/setup/draft')).body;
    assert.equal(clean.live, null);
    assert.ok(clean.core.deals.some((f: any) => f.key === 'amount' && f.type === 'currency'));
    const deals = (await call('GET', '/deals?pageSize=100')).body.data;
    const big = deals.reduce((a: any, b: any) => (b.amount > a.amount ? b : a));
    const rule = {
      id: 'r-try', kind: 'stage', module: 'deals', name: 'Try', active: true, when: { event: 'stage-enter', stage: 'Proposal' },
      conditions: [{ field: 'Amount', op: 'is over', value: String(big.amount - 1) }, { field: 'New stage', op: 'is', value: 'Proposal' }],
      then: { block: { message: 'Too big' } }, order: 0,
    };
    const res = (await call('POST', '/setup/rules/test', { rule, recordId: big.id })).body;
    assert.deepEqual(res.checks.map((c: any) => c.pass), [true, true]);
    assert.equal(res.verdict, 'Blocked: Too big');
    const small = deals.find((d: any) => d.amount < big.amount - 1);
    const no = (await call('POST', '/setup/rules/test', { rule, recordId: small.id })).body;
    assert.equal(no.applies, false);
    assert.equal(no.verdict, 'Rule does not apply; nothing happens.');
    assert.equal((await call('POST', '/setup/rules/test', { rule, recordId: 'nope' })).status, 404);
  });

  it('restores an older version into the draft and only admins reach Setup', async () => {
    const versions = (await call('GET', '/setup/versions')).body;
    assert.ok(versions.length >= 3);
    const state = (await call('GET', '/setup/draft')).body;
    const restored = await call('POST', `/setup/versions/${versions[versions.length - 1].id}/restore`, { revision: state.revision });
    assert.equal(restored.status, 200);
    assert.ok(restored.body.changes.some((c: any) => c.name === 'EMI' && c.change === 'remove'));
    await discard();
    for (const path of ['/setup/draft', '/setup/checks', '/setup/fields/deals', '/recycleBin']) {
      assert.equal((await call('GET', path, undefined, 'rep')).status, 403, path);
    }
  });
});

describe('recycle bin', () => {
  it('keeps deleted records for 30 days and restores them with what went with them', async () => {
    const account = (await call('POST', '/accounts', { name: 'Bin Test Traders', industry: 'Retail', employees: 5, revenue: 1000, website: '', phone: '', ownerId: 'user-1' })).body;
    const contact = (await call('POST', '/contacts', { name: 'Bina Shah', email: 'bina@example.com', phone: '1', title: 'Owner', accountId: account.id })).body;
    assert.equal(contact.accountId, account.id);
    assert.equal((await call('DELETE', `/accounts/${account.id}?cascade=true`)).status, 204);
    assert.equal((await call('GET', `/contacts/${contact.id}`)).status, 404);

    const bin = (await call('GET', '/recycleBin?q=bin test')).body;
    assert.equal(bin.length, 1);
    assert.equal(bin[0].withIt, 1);
    assert.equal(bin[0].daysLeft, 30);
    const restored = await call('POST', `/recycleBin/${bin[0].id}/restore`);
    assert.deepEqual(restored.body, { restored: 2, skipped: 0 });
    assert.equal((await call('GET', `/contacts/${contact.id}`)).body.accountId, account.id);
    assert.equal((await call('GET', '/recycleBin?q=bin test')).body.length, 0);

    // Unlinking delete: the contact is put back on the account when the account comes back.
    await call('DELETE', `/accounts/${account.id}`);
    assert.equal((await call('GET', `/contacts/${contact.id}`)).body.accountId, null);
    const entry = (await call('GET', '/recycleBin?q=bin test')).body[0];
    await call('POST', `/recycleBin/${entry.id}/restore`);
    assert.equal((await call('GET', `/contacts/${contact.id}`)).body.accountId, account.id);

    await call('DELETE', `/contacts/${contact.id}`);
    const gone = (await call('GET', '/recycleBin?q=bina')).body[0];
    assert.equal((await call('DELETE', `/recycleBin/${gone.id}`)).status, 204);
    assert.equal((await call('POST', `/recycleBin/${gone.id}/restore`)).status, 404);
  });
});

describe('Customise page layout', () => {
  const newLayout = (over: Record<string, unknown> = {}) => ({
    name: 'Secured loans', description: 'Collateral up front', categoryId: 'cat-general-deals', products: ['rt-deal-retail'],
    roles: [], branches: [], isDefault: false, startFrom: 'basic', pages: ['History', 'Credit review'], ...over,
  });

  it('creates a layout from basic with its pages, unpublished until published', async () => {
    const created = await call('POST', '/pageLayouts/studio/deals', newLayout());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const l = created.body;
    assert.deepEqual(l.draft.map((p: any) => `${p.name}:${p.kind}`), ['New/Edit:form', 'Detail:record', 'History:record', 'Credit review:record']);
    assert.equal(l.pages, null);
    assert.equal((await call('POST', '/pageLayouts/studio/deals', newLayout())).status, 409);

    // Not offered on New until published.
    const before = (await call('GET', '/pageLayouts/choices/deals', undefined, 'rep')).body;
    assert.ok(!before.groups.flatMap((g: any) => g.layouts).some((x: any) => x.id === l.id));
    assert.equal(before.skip, true);

    const checks = (await call('GET', `/pageLayouts/${l.id}/checks`)).body;
    assert.ok(checks.some((p: any) => p.level === 'warning' && /Main tab is empty/.test(p.message)));
    const pub = await call('POST', `/pageLayouts/${l.id}/publish`, { note: 'First version' });
    assert.equal(pub.status, 201, JSON.stringify(pub.body));
    assert.equal(pub.body.version, 1);

    const after = (await call('GET', '/pageLayouts/choices/deals', undefined, 'rep')).body;
    assert.equal(after.skip, false);
    assert.equal(after.defaultId, 'layout-default-deals');
    assert.deepEqual(after.groups[0].layouts.map((x: any) => x.name), ['Secured loans', 'Default']);
  });

  it('blocks publishing a form without a required field or with show-when on a missing field', async () => {
    const l = (await call('GET', '/pageLayouts/studio/deals')).body.layouts.find((x: any) => x.name === 'Secured loans');
    const pages = structuredClone(l.draft);
    const form = pages.find((p: any) => p.kind === 'form');
    form.tabs[0].sections[0].fields = [{ key: 'amount', showWhen: { field: 'stage', values: ['Proposal'] } }];
    assert.equal((await call('PUT', `/pageLayouts/${l.id}/draft`, { pages })).status, 200);
    const res = await call('POST', `/pageLayouts/${l.id}/publish`, { note: 'broken' });
    assert.equal(res.status, 422);
    const messages = res.body.error.details.map((p: any) => p.message).join(' | ');
    assert.match(messages, /Deal name is required but is not on the form/);
    assert.match(messages, /Amount shows only when Stage has a value, but Stage is not on the form/);
    // Deleting New/Edit or Detail is refused.
    assert.equal((await call('PUT', `/pageLayouts/${l.id}/draft`, { pages: pages.filter((p: any) => p.name !== 'Detail') })).status, 422);
    // Back to the published pages.
    const versions = (await call('GET', `/pageLayouts/${l.id}/versions`)).body;
    assert.equal((await call('POST', `/pageLayouts/${l.id}/versions/${versions[0].id}/restore`)).status, 200);
    assert.equal((await call('GET', `/pageLayouts/${l.id}/checks`)).body.filter((p: any) => p.level === 'error').length, 0);
  });

  it('limits layouts by role, previews as a role, and keeps tabs limited to roles', async () => {
    const l = (await call('GET', '/pageLayouts/studio/deals')).body.layouts.find((x: any) => x.name === 'Secured loans');
    await call('PUT', `/pageLayouts/${l.id}/details`, { ...newLayout(), roles: ['role-admin'] });
    const rep = (await call('GET', '/pageLayouts/choices/deals', undefined, 'rep')).body;
    assert.equal(rep.skip, true);
    const preview = (await call('GET', '/pageLayouts/choices/deals?asRole=role-rep')).body;
    assert.deepEqual(preview.notOffered.map((x: any) => x.why), ['Not for this role']);
    const mine = (await call('GET', '/pageLayouts/choices/deals')).body;
    assert.equal(mine.notOffered, undefined);
    assert.equal(mine.groups[0].layouts.length, 2);

    const pages = structuredClone(l.draft);
    pages[1].tabs.push({ id: 'credit-tab', name: 'Credit', roles: ['role-admin'], cards: [{ id: 'c1', kind: 'details', w: 6, h: 4, fields: ['amount'] }] });
    await call('PUT', `/pageLayouts/${l.id}/draft`, { pages });
    await call('POST', `/pageLayouts/${l.id}/publish`, { note: 'Credit tab' });
    const tabs = (who: Role) => call('GET', `/pageLayouts/${l.id}/pages`, undefined, who).then((r) => r.body.pages[1].tabs.map((t: any) => t.name));
    assert.deepEqual(await tabs('admin'), ['Overview', 'Credit']);
    assert.deepEqual(await tabs('rep'), ['Overview']);
  });

  it('orders, duplicates, switches off, renames and deletes layouts; records move to the default', async () => {
    const list = () => call('GET', '/pageLayouts/studio/deals').then((r) => r.body.layouts);
    const secured = (await list()).find((x: any) => x.name === 'Secured loans');
    const copy = (await call('POST', `/pageLayouts/${secured.id}/duplicate`)).body;
    assert.equal(copy.name, 'Secured loans (copy)');
    assert.equal(copy.pages, null);

    const ids = (await list()).map((x: any) => x.id);
    const reordered = (await call('PUT', '/pageLayouts/order/deals', { ids: [ids[1], ids[0], ids[2]] })).body;
    assert.equal(reordered[reordered.length - 1].isDefault, true);
    assert.equal((await call('PUT', '/pageLayouts/order/deals', { ids: [ids[0]] })).status, 422);

    assert.equal((await call('PUT', '/pageLayouts/layout-default-deals/active', { active: false })).status, 409);
    assert.equal((await call('POST', `/pageLayouts/${copy.id}/default`)).status, 409);
    assert.equal((await call('DELETE', '/pageLayouts/layout-default-deals')).status, 409);

    // A deal on the layout follows a rename, then moves to the default when it is deleted.
    const deal = (await call('POST', '/deals', { name: 'Layout follower', ownerId: 'user-1', amount: 10, stage: 'Qualification', layoutName: 'Secured loans' })).body;
    assert.equal(deal.layoutName, 'Secured loans');
    await call('PUT', `/pageLayouts/${secured.id}/details`, { ...newLayout(), name: 'Secured lending', roles: ['role-admin'] });
    assert.equal((await call('GET', `/deals/${deal.id}`)).body.layoutName, 'Secured lending');
    assert.equal((await call('DELETE', `/pageLayouts/${secured.id}`)).status, 204);
    assert.equal((await call('GET', `/deals/${deal.id}`)).body.layoutName, 'Default');
    assert.equal((await call('GET', `/pageLayouts/${secured.id}/versions`)).status, 404);
  });

  it('makes categories only on the Categories page, moves layouts when one is deleted, keeps the last', async () => {
    const made = await call('POST', '/layoutCategories', { module: 'deals', name: 'Retail loans', color: '#2f6fe0' });
    assert.equal(made.status, 201);
    assert.equal((await call('POST', '/layoutCategories', { module: 'deals', name: 'retail loans' })).status, 409);
    const copy = (await call('GET', '/pageLayouts/studio/deals')).body.layouts.find((x: any) => !x.isDefault);
    await call('PUT', `/pageLayouts/${copy.id}/details`, { ...newLayout(), name: copy.name, categoryId: made.body.id });
    const cats = (await call('GET', '/layoutCategories/deals')).body;
    assert.deepEqual(cats.map((c: any) => `${c.name}:${c.layouts}`), ['General:1', 'Retail loans:1']);
    const order = await call('PUT', '/layoutCategories/order/deals', { ids: [made.body.id, 'cat-general-deals'] });
    assert.equal(order.body[0].name, 'Retail loans');
    assert.equal((await call('DELETE', `/layoutCategories/${made.body.id}`, { moveTo: 'cat-general-deals' })).status, 204);
    assert.equal((await call('GET', '/pageLayouts/studio/deals')).body.layouts.find((x: any) => x.id === copy.id).categoryId, 'cat-general-deals');
    assert.equal((await call('DELETE', '/layoutCategories/cat-general-deals', { moveTo: 'cat-general-deals' })).status, 409);
    assert.equal((await call('GET', '/layoutCategories/deals', undefined, 'rep')).status, 403);
  });

  it('reads 2.x layouts that have only form tabs as published pages', async () => {
    const old = (await call('POST', '/pageLayouts', { module: 'leads', name: 'Old style', isDefault: false, tabs: [{ label: 'Main', fieldKeys: ['name', 'email'] }] })).body;
    const studio = (await call('GET', '/pageLayouts/studio/leads')).body.layouts.find((x: any) => x.id === old.id);
    assert.deepEqual(studio.pages.map((p: any) => p.name), ['New/Edit', 'Detail', 'History']);
    assert.deepEqual(studio.pages[0].tabs[0].sections[0].fields.map((f: any) => f.key), ['name', 'email']);
    assert.equal(studio.categoryId, 'cat-general-leads');
    assert.equal(studio.unpublished, false);
    assert.equal(studio.updatedAt, undefined, 'no made-up change date on an old layout');
  });

  it('keeps 3.0 layout fields when the 2.x editor saves form tabs', async () => {
    const made = (await call('POST', '/pageLayouts/studio/leads', { ...newLayout(), name: 'Kept', categoryId: 'cat-general-leads', products: [] })).body;
    const put = await call('PUT', `/pageLayouts/${made.id}`, { module: 'leads', name: 'Kept', isDefault: false, tabs: [{ label: 'Main', fieldKeys: ['name'] }] });
    assert.equal(put.status, 200);
    const after = (await call('GET', '/pageLayouts/studio/leads')).body.layouts.find((x: any) => x.id === made.id);
    assert.equal(after.categoryId, 'cat-general-leads');
    assert.deepEqual(after.draft.map((p: any) => p.name), ['New/Edit', 'Detail', 'History', 'Credit review']);
    assert.deepEqual(after.tabs.map((t: any) => t.fieldKeys), [['name']]);
  });
});
