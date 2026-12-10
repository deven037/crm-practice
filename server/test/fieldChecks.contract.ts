import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { store } from '../src/db.js';
import { demoToken, useDemoBank } from './helpers.js';

/** The server holds to Setup (fix batch 1): picklists, custom field kinds, required fields, layout rules, formulas on hidden fields. */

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

type Who = 'admin' | 'rep' | 'viewer';
async function call(method: string, path: string, body?: unknown, who: Who = 'admin') {
  const response = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${demoToken(who)}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = response.status === 204 ? '' : await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

async function setup(change: (s: any) => void, note: string) {
  const current = (await call('GET', '/setup/draft')).body;
  const settings = structuredClone(current.settings);
  change(settings);
  const saved = await call('PUT', '/setup/draft', { revision: current.revision, settings });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const pub = await call('POST', '/setup/publish', { revision: saved.body.revision, note });
  assert.equal(pub.status, 201, JSON.stringify(pub.body));
}

const at = '2026-12-09T00:00:00.000Z';
const def = (key: string, type: string, extra: object = {}) => ({ id: `field-fc-${key}`, module: 'accounts', key, label: key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), type, required: false, createdAt: at, ...extra });
const account = (customFields: object, name = `FC ${Math.random().toString(36).slice(2, 8)}`) =>
  ({ name, industry: 'Finance', employees: 1, revenue: 0, website: '', phone: '', ownerId: 'user-1', customFields });

describe('picklists come from the bank, not a fixed server list', () => {
  before(() => setup((s) => {
    s.statusCodeSets.find((l: any) => l.module === 'leads' && l.field === 'status').options.push('KYC pending');
  }, 'KYC pending'));

  it('saves a lead status the bank added, and refuses one it did not', async () => {
    const ok = await call('POST', '/leads', { name: 'FC Lead', email: 'fc.lead@example.com', ownerId: 'user-1', status: 'KYC pending' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'KYC pending');
    const bad = await call('POST', '/leads', { name: 'FC Lead 2', email: 'fc.lead2@example.com', ownerId: 'user-1', status: 'Galaxy' });
    assert.equal(bad.status, 422);
    assert.match(bad.body.error.message, /"Galaxy" is not one of the choices for Status/);
    const moved = await call('PUT', `/leads/${ok.body.id}`, { ...ok.body, status: 'Contacted' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
  });

  it('moves a ticket to a status the bank added', async () => {
    await setup((s) => {
      // Ticket Status is a standard list now (fix batch 3): the bank adds its value to it.
      const list = s.statusCodeSets.find((x: { module: string; field: string }) => x.module === 'tickets' && x.field === 'status');
      list.options.splice(4, 0, 'Waiting on bank');
    }, 'Waiting on bank');
    const t = await call('POST', '/tickets', { subject: 'FC ticket', requester: 'Kavya', priority: 'Low', status: 'Open' });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    const moved = await call('POST', `/tickets/${t.body.id}/transition`, { status: 'Waiting on bank' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.status, 'Waiting on bank');
    const back = await call('POST', `/tickets/${t.body.id}/transition`, { status: 'In Progress' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await call('POST', `/tickets/${t.body.id}/transition`, { status: 'Teleported' })).status, 422);
  });
});

describe('custom field values fit their kind', () => {
  before(() => setup((s) => {
    s.customFieldDefs.push(
      def('fc_products', 'multi', { options: ['Current account', 'Payroll', 'Cards'] }),
      def('fc_limit', 'currency', { access: { 'role-viewer': 'hidden' } }),
      def('fc_branches', 'number'),
      def('fc_segment', 'dropdown', { options: ['Retail', 'SME'] }),
      def('fc_priority', 'checkbox', { access: { 'role-viewer': 'masked' } }),
      def('fc_per_branch', 'formula', { formula: 'fc_limit / fc_branches' }),
      def('fc_note', 'text', { required: true }),
    );
  }, 'Fields for checks'));

  it('saves a multi-select as a list, and reads Yes as ticked', async () => {
    const made = await call('POST', '/accounts', account({ fc_products: ['Payroll', 'Cards'], fc_limit: '1,500,000', fc_branches: 3, fc_segment: 'SME', fc_priority: 'Yes', fc_note: 'ok' }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const cf = store.accounts.get(made.body.id)!.customFields!;
    assert.deepEqual(cf.fc_products, ['Payroll', 'Cards']);
    assert.equal(cf.fc_limit, 1500000);
    assert.equal(cf.fc_priority, true);
  });

  it('refuses values that do not fit, naming each one', async () => {
    const bad = await call('POST', '/accounts', account({ fc_limit: 'lots', fc_segment: 'Galaxy', fc_products: ['Unicorn'], fc_priority: 'maybe', fc_note: 'x' }));
    assert.equal(bad.status, 422);
    const msg = bad.body.error.message as string;
    assert.match(msg, /must be a number/);
    assert.match(msg, /"Galaxy" is not one of the choices/);
    assert.match(msg, /"Unicorn" is not among the choices/);
    assert.match(msg, /must be Yes or No/);
  });

  it('needs a required field on a new record and keeps it from being emptied; old records stay editable', async () => {
    const missing = await call('POST', '/accounts', account({}));
    assert.equal(missing.status, 422);
    assert.match(missing.body.error.message, /Fc note is required/);
    const made = await call('POST', '/accounts', account({ fc_note: 'kept' }));
    const cleared = await call('PUT', `/accounts/${made.body.id}`, { ...made.body, customFields: { ...made.body.customFields, fc_note: '' } });
    assert.equal(cleared.status, 422);
    const old = store.accounts.all().find((a) => !a.customFields?.fc_note && !a.name.startsWith('FC'))!;
    const edited = await call('PUT', `/accounts/${old.id}`, { ...old, phone: '022 555 0101' });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
  });

  it('hides a formula built on a field the role cannot see, and masks Yes/No as Hidden', async () => {
    const made = await call('POST', '/accounts', account({ fc_limit: 900, fc_branches: 3, fc_priority: true, fc_note: 'v' }));
    const asAdmin = await call('GET', `/accounts/${made.body.id}`);
    assert.equal(asAdmin.body.customFields.fc_per_branch, 300);
    const asViewer = await call('GET', `/accounts/${made.body.id}`, undefined, 'viewer');
    assert.ok(!('fc_limit' in asViewer.body.customFields));
    assert.ok(!('fc_per_branch' in asViewer.body.customFields), 'the formula would give the hidden limit away');
    assert.equal(asViewer.body.customFields.fc_priority, 'Hidden');
  });
});

describe('a layout’s required and read-only settings hold on the server', () => {
  const id = 'layout-default-contacts';
  let saved: unknown;
  before(() => {
    const layout = store.pageLayouts.get(id) as any;
    saved = structuredClone(layout.pages);
    const pages = structuredClone(layout.pages);
    const fields = pages.find((p: any) => p.kind === 'form').tabs[0].sections[0].fields;
    const phone = fields.find((f: any) => f.key === 'phone') ?? (fields.push({ key: 'phone' }), fields[fields.length - 1]);
    phone.required = true;
    const title = fields.find((f: any) => f.key === 'title') ?? (fields.push({ key: 'title' }), fields[fields.length - 1]);
    title.readOnly = true;
    store.pageLayouts.update(id, { pages } as any);
  });
  after(() => { store.pageLayouts.update(id, { pages: saved } as any); });

  it('refuses a new contact without the required phone, and keeps a read-only title', async () => {
    const none = await call('POST', '/contacts', { name: 'FC Contact', email: 'fc.contact@example.com', phone: '', title: 'Owner', accountId: null });
    assert.equal(none.status, 422);
    assert.match(none.body.error.message, /The layout needs Phone/);
    const made = await call('POST', '/contacts', { name: 'FC Contact', email: 'fc.contact@example.com', phone: '98200 00000', title: 'Owner', accountId: null });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const changed = await call('PUT', `/contacts/${made.body.id}`, { ...made.body, title: 'CFO' });
    assert.equal(changed.status, 200);
    assert.equal(store.contacts.get(made.body.id)!.title, 'Owner');
  });
});
