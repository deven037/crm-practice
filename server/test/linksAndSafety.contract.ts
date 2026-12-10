import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { demoToken, useDemoBank } from './helpers.js';
import { signToken } from '../src/middleware/auth.js';
import { DEMO_BANK_ID } from '../src/banks.js';

/** Fix batch 2 (2026-12-10): links and safety, from the 2026-12-09 full system test. */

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

/** admin = Alex (user-1), riya = user-2, viewer = user-3, sam = user-4. */
type Who = 'admin' | 'riya' | 'sam' | 'viewer';
const token = (who: Who) =>
  who === 'sam' ? signToken({ id: 'user-4', name: 'Sam Sales', email: 'sam@crm.com', role: 'rep' }, DEMO_BANK_ID)
    : who === 'riya' ? demoToken('rep') : demoToken(who);

async function call(method: string, path: string, body?: unknown, who: Who = 'admin') {
  const response = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${token(who)}`, 'Content-Type': 'application/json' },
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
  return pub.body;
}

const bell = async (who: Who) => (await call('GET', '/notifications?pageSize=100', undefined, who)).body.data as { id: string; text: string; userId: string; link?: string; read: boolean }[];

describe('lead convert', () => {
  it('carries owner, campaign, product and close date, allows no account, and links both ways', async () => {
    const product = (await call('GET', '/products?pageSize=1')).body.data[0];
    const campaign = (await call('GET', '/campaigns?pageSize=1')).body.data[0];
    const lead = await call('POST', '/leads', {
      name: 'Meera Iyer', company: '', email: 'meera@example.com', phone: '98450 00000', status: 'New', source: 'Event',
      value: 250000, ownerId: 'user-4', productId: product.id, campaignId: campaign.id,
    });
    assert.equal(lead.status, 201, JSON.stringify(lead.body));
    const close = '2027-03-31T00:00:00.000Z';
    const done = await call('POST', `/leads/${lead.body.id}/convert`, {
      accountMode: 'none', contactName: 'Meera Iyer', contactEmail: 'meera@example.com', contactPhone: '98450 00000', contactTitle: 'Doctor',
      createDeal: true, dealName: 'Meera home loan', dealStage: 'Proposal', dealCloseDate: close,
    });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const { account, contact, deal, lead: converted } = done.body;
    assert.equal(account, null, 'a person with no business needs no account');
    assert.equal(contact.accountId, null);
    assert.equal(contact.title, 'Doctor');
    assert.deepEqual(contact.tags, [], 'not tagged "imported"');
    assert.equal(deal.productId, product.id);
    assert.equal(deal.campaignId, campaign.id);
    assert.equal(deal.ownerId, 'user-4', "the lead's owner keeps the deal");
    assert.equal(deal.amount, 250000);
    assert.equal(deal.stage, 'Proposal');
    assert.equal(deal.closeDate, close);
    assert.equal(deal.stageHistory.length, 1);
    assert.equal(converted.status, 'Converted');
    assert.equal(converted.convertedContactId, contact.id);
    assert.equal(converted.convertedAccountId, null);
    assert.equal(converted.convertedDealId, deal.id);
    assert.ok(converted.convertedAt);
    // The owner hears about it; the customer's timeline shows it.
    assert.ok((await bell('sam')).some((n) => n.text.includes('gave you the deal Meera home loan') && n.link === `/deals/${deal.id}`));
    const acts = (await call('GET', '/activities?pageSize=100')).body.data;
    assert.ok(acts.some((a: any) => a.recordId === contact.id && /converted the lead Meera Iyer/.test(a.text)));
    // A converted lead is kept as it was.
    assert.equal((await call('PUT', `/leads/${converted.id}`, { ...converted, name: 'Changed' })).body.error.code, 'converted');
    assert.equal((await call('POST', `/leads/${converted.id}/convert`, { accountMode: 'none', contactName: 'x', contactEmail: 'x@example.com' })).status, 409);
  });

  it('makes an account with only what is known', async () => {
    const lead = (await call('POST', '/leads', { name: 'Kiran', company: 'Kiran Traders', email: 'kiran@example.com', phone: '', status: 'New', source: 'Event', value: 0, ownerId: 'user-1' })).body;
    const { account } = (await call('POST', `/leads/${lead.id}/convert`, { accountMode: 'new', accountName: 'Kiran Traders', contactName: 'Kiran', contactEmail: 'kiran@example.com' })).body;
    assert.equal(account.name, 'Kiran Traders');
    assert.equal(account.industry, '', 'nobody said which industry');
  });

  it('refuses Converted as a plain status, so nothing skips the real conversion', async () => {
    const make = await call('POST', '/leads', { name: 'Skip', company: 'S', email: 'skip@example.com', phone: '', status: 'Converted', source: 'Event', value: 0, ownerId: 'user-1' });
    assert.equal(make.status, 422);
    assert.equal(make.body.error.code, 'convert_instead');
    const lead = (await call('GET', '/leads?status=New&pageSize=1')).body.data[0];
    const put = await call('PUT', `/leads/${lead.id}`, { ...lead, status: 'Converted' });
    assert.equal(put.body.error.code, 'convert_instead');
  });
});

describe('notifications per person', () => {
  it('shows each person only their own items, and clears only their own', async () => {
    const admin = await bell('admin');
    const riya = await bell('riya');
    assert.ok(admin.length && riya.length);
    assert.ok(admin.every((n) => n.userId === 'user-1'));
    assert.ok(riya.every((n) => n.userId === 'user-2'));
    assert.ok(riya.some((n) => n.text === 'New lead assigned to you: Aarav Sharma'));
    assert.ok(!admin.some((n) => n.text === 'New lead assigned to you: Aarav Sharma'));
    assert.equal((await call('POST', `/notifications/${riya[0].id}/read`)).status, 404, "another person's item");
    await call('POST', '/notifications/mark-all-read');
    assert.ok((await bell('riya')).some((n) => !n.read), "the admin's mark-all leaves Riya's alone");
  });

  it('tells a person when a record is given to them, by hand or by a rule', async () => {
    const deal = (await call('GET', '/deals?ownerId=user-1&pageSize=1')).body.data[0];
    assert.equal((await call('PUT', `/deals/${deal.id}`, { ...deal, ownerId: 'user-4' })).status, 200);
    assert.ok((await bell('sam')).some((n) => n.text === `Alex Admin gave you the deal ${deal.name}` && n.link === `/deals/${deal.id}`));
    // The web-lead assignment rule hands web leads to Riya.
    const lead = (await call('POST', '/leads', { name: 'Ruled', company: 'R', email: 'ruled@example.com', phone: '', status: 'New', source: 'Web', value: 0, ownerId: 'user-1' })).body;
    assert.equal(lead.ownerId, 'user-2');
    assert.ok((await bell('riya')).some((n) => n.text === 'New lead Ruled assigned to you by a rule'));
    // Taking a record yourself is not news.
    const before = (await bell('admin')).length;
    await call('POST', '/leads', { name: 'Mine', company: 'M', email: 'mine@example.com', phone: '', status: 'New', source: 'Event', value: 0, ownerId: 'user-1' });
    assert.equal((await bell('admin')).length, before);
  });
});

describe('delete guards', () => {
  it('says what a deal delete touches, asks to confirm, unlinks quotes, and restores the links', async () => {
    const account = (await call('GET', '/accounts?pageSize=1')).body.data[0];
    const deal = (await call('POST', '/deals', { name: 'Guarded deal', accountId: account.id, amount: 5000, stage: 'Qualification', ownerId: 'user-1' })).body;
    const product = (await call('GET', '/products?pageSize=1')).body.data[0];
    const quote = await call('POST', '/quotes', {
      accountId: account.id, dealId: deal.id,
      lineItems: [{ id: 'l1', productId: product.id, productName: product.name, sku: product.sku, unit: product.unit ?? 'each', quantity: 1, unitPrice: 100, discountPct: 0 }],
    });
    assert.equal(quote.status, 201, JSON.stringify(quote.body));
    const check = (await call('GET', `/deals/${deal.id}/delete-check`)).body;
    assert.equal(check.binDays, 30);
    assert.equal(check.needsConfirm, true);
    assert.ok(check.groups.some((g: any) => g.module === 'quotes' && g.count === 1));
    const refused = await call('DELETE', `/deals/${deal.id}`);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'linked_records');
    assert.equal((await call('DELETE', `/deals/${deal.id}?confirm=DELETE`)).status, 204);
    assert.equal((await call('GET', `/quotes/${quote.body.id}`)).body.dealId, null);
    const bin = (await call('GET', '/recycleBin?module=deals')).body.find((e: any) => e.label === 'Guarded deal');
    assert.equal((await call('POST', `/recycleBin/${bin.id}/restore`)).status, 200);
    assert.equal((await call('GET', `/quotes/${quote.body.id}`)).body.dealId, deal.id, 'the link comes back');
  });

  it('asks before a campaign delete takes the link from its leads', async () => {
    const campaigns = (await call('GET', '/campaigns?pageSize=100')).body.data;
    const leads = (await call('GET', '/leads?pageSize=100')).body.data;
    const used = campaigns.find((c: any) => leads.some((l: any) => l.campaignId === c.id));
    assert.ok(used);
    const check = (await call('GET', `/campaigns/${used.id}/delete-check`)).body;
    assert.ok(check.groups.some((g: any) => g.module === 'leads' && g.changes));
    assert.equal((await call('DELETE', `/campaigns/${used.id}`)).body.error.code, 'linked_records');
  });

  it('lists what stays when a contact goes, and an account names its open deals plainly', async () => {
    const contact = (await call('GET', '/contacts?pageSize=1')).body.data[0];
    await call('POST', '/tasks', { title: 'Call back', dueDate: new Date().toISOString(), priority: 'Medium', completed: false, recordModule: 'contacts', recordId: contact.id });
    const check = (await call('GET', `/contacts/${contact.id}/delete-check`)).body;
    assert.equal(check.needsConfirm, false);
    assert.ok(check.groups.some((g: any) => g.module === 'tasks'));
    const deals = (await call('GET', '/deals?pageSize=100')).body.data;
    const open = deals.find((d: any) => d.accountId && !/^Closed/.test(d.stage));
    const acc = (await call('GET', `/accounts/${open.accountId}/delete-check`)).body;
    assert.match(acc.blockedBy, /^This account has \d+ open deals?\./);
  });
});

describe('field history', () => {
  it('records what changed, by whom, and keeps hidden fields from people who cannot see them', async () => {
    await setup((s) => {
      s.customFieldDefs.push(
        { id: 'f-secret', module: 'leads', key: 'secret_note', label: 'Secret note', type: 'text', required: false, createdAt: new Date().toISOString(), access: { 'role-viewer': 'hidden' } },
      );
    }, 'Secret note on leads');
    const lead = (await call('GET', '/leads?status=New&pageSize=1')).body.data[0];
    const saved = await call('PUT', `/leads/${lead.id}`, { ...lead, phone: '11111 22222', customFields: { ...(lead.customFields ?? {}), secret_note: 'VIP' } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const rows = (await call('GET', `/leads/${lead.id}/field-history`)).body;
    assert.equal(rows[0].byName, 'Alex Admin');
    assert.deepEqual(rows[0].changes.find((c: any) => c.field === 'phone'), { field: 'phone', from: lead.phone || null, to: '11111 22222' });
    assert.ok(rows[0].changes.some((c: any) => c.field === 'customFields.secret_note' && c.to === 'VIP'));
    const seen = (await call('GET', `/leads/${lead.id}/field-history`, undefined, 'viewer')).body;
    assert.ok(seen[0].changes.some((c: any) => c.field === 'phone'));
    assert.ok(!JSON.stringify(seen).includes('VIP'), 'the viewer never sees the hidden field');
  });
});

describe('auto-numbers', () => {
  it('numbers records made before the field, and search finds the numbers', async () => {
    const pub = await setup((s) => {
      s.customFieldDefs.push({ id: 'f-cust', module: 'accounts', key: 'cust_no', label: 'Customer number', type: 'auto', required: false, createdAt: new Date().toISOString(), autoFormat: 'CUST-{0000}' });
    }, 'Customer numbers');
    const accounts = (await call('GET', '/accounts?pageSize=100')).body.data;
    assert.equal(pub.numbered, accounts.length);
    const numbers = accounts.map((a: any) => a.customFields?.cust_no);
    assert.ok(numbers.every((n: string) => /^CUST-\d{4}$/.test(n)));
    assert.equal(new Set(numbers).size, numbers.length, 'no number twice');
    const oldest = [...accounts].sort((a: any, b: any) => a.createdAt.localeCompare(b.createdAt))[0];
    assert.equal(oldest.customFields.cust_no, 'CUST-0001', 'oldest first');
    const hits = (await call('GET', `/search?q=${encodeURIComponent(oldest.customFields.cust_no)}`)).body;
    assert.ok(JSON.stringify(hits).includes(oldest.id));
  });
});

describe('deactivating someone', () => {
  it('hands their open work to someone else and tells them', async () => {
    const work = (await call('GET', '/users/user-4/open-work')).body;
    const total = Object.values(work as Record<string, number>).reduce((s, n) => s + n, 0);
    assert.ok(total > 0, JSON.stringify(work));
    assert.equal((await call('POST', '/users/user-4/toggle-active', { handoverTo: 'user-4' })).status, 409);
    const off = await call('POST', '/users/user-4/toggle-active', { handoverTo: 'user-2' });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.active, false);
    assert.deepEqual(off.body.moved, work);
    const after = (await call('GET', '/users/user-4/open-work')).body;
    assert.ok(Object.values(after as Record<string, number>).every((n) => n === 0));
    assert.ok((await bell('riya')).some((n) => n.text.startsWith("Alex Admin handed you Sam Sales's open work")));
    await call('POST', '/users/user-4/toggle-active');
  });
});
