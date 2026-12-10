import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { demoToken, useDemoBank } from './helpers.js';

/** Fix batch 4 (2026-12-10): polish, and records that keep their branch (W2). */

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

async function call(method: string, path: string, body?: unknown, who: 'admin' | 'rep' = 'admin') {
  const response = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${demoToken(who)}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = response.status === 204 ? '' : await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

async function publish(change: (s: any) => void, note: string) {
  const current = (await call('GET', '/setup/draft')).body;
  const settings = structuredClone(current.settings);
  change(settings);
  const saved = await call('PUT', '/setup/draft', { revision: current.revision, settings });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const done = await call('POST', '/setup/publish', { revision: saved.body.revision, note });
  assert.ok(done.status < 300, `publish ${done.status}`);
}

describe('tickets are numbered in order (T4)', () => {
  it('gives each new ticket the next number, whatever its id', async () => {
    const one = await call('POST', '/tickets', { subject: 'B4 first', requester: 'Kavya', priority: 'Low', status: 'Open' });
    const two = await call('POST', '/tickets', { subject: 'B4 second', requester: 'Kavya', priority: 'Low', status: 'Open', id: 'ticket-1796875521104-9' });
    assert.equal(one.status, 201, JSON.stringify(one.body));
    assert.equal(two.status, 201, JSON.stringify(two.body));
    assert.ok(one.body.ticketNo > 0);
    assert.equal(two.body.ticketNo, one.body.ticketNo + 1);
    // An edit keeps the number.
    const edited = await call('PUT', `/tickets/${one.body.id}`, { ...one.body, subject: 'B4 first, edited' });
    assert.equal(edited.body.ticketNo, one.body.ticketNo);
    const hits = (await call('GET', `/search?q=TK-${String(two.body.ticketNo).padStart(4, '0')}`)).body;
    assert.ok(JSON.stringify(hits).includes(two.body.id), 'the reference finds the ticket');
  });
});

describe('records keep their branch (W2)', () => {
  it('stamps the owner’s branch, keeps it when the owner moves, and follows a new owner', async () => {
    await publish((s) => {
      s.orgUnits.push({ id: 'branch-b4', kind: 'branch', name: 'Koramangala', parentId: 'region-west', code: 'KR-001', city: 'Bengaluru', managerId: 'user-1' });
    }, 'B4 branch');
    assert.equal((await call('PUT', '/users/user-2/placement', { roleId: 'role-rep', branchId: 'branch-ho' })).status, 200);
    const made = await call('POST', '/deals', { name: 'B4 branch deal', amount: 1000, stage: 'Qualification', ownerId: 'user-2', branchId: 'branch-b4' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.branchId, 'branch-ho', 'the owner’s branch, not one the form sent');

    // Riya moves to the new branch: the deal stays in Head office.
    assert.equal((await call('PUT', '/users/user-2/placement', { roleId: 'role-rep', branchId: 'branch-b4' })).status, 200);
    assert.equal((await call('GET', `/deals/${made.body.id}`)).body.branchId, 'branch-ho');

    // An edit keeps the branch and the record type.
    const typed = await call('POST', '/deals', { name: 'B4 typed', amount: 5, stage: 'Qualification', ownerId: 'user-1', recordTypeId: 'rt-deal-retail' });
    assert.equal(typed.body.recordTypeId, 'rt-deal-retail');
    const { branchId: _b, recordTypeId: _r, ...form } = typed.body;
    void _b; void _r;
    const edited = await call('PUT', `/deals/${typed.body.id}`, { ...form, amount: 6 });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.recordTypeId, 'rt-deal-retail', 'record type survives an edit');
    assert.equal((await call('GET', `/deals/${typed.body.id}`)).body.recordTypeId, 'rt-deal-retail');

    // Given to Riya (now in Koramangala): the deal goes with her.
    const moved = await call('PUT', `/deals/${made.body.id}`, { ...made.body, ownerId: 'user-1' });
    assert.equal(moved.status, 200);
    const back = await call('PUT', `/deals/${made.body.id}`, { ...moved.body, ownerId: 'user-2' });
    assert.equal(back.status, 200);
    assert.equal((await call('GET', `/deals/${made.body.id}`)).body.branchId, 'branch-b4');
    await call('PUT', '/users/user-2/placement', { roleId: 'role-rep', branchId: null });
  });

  it('accepting a quote wins its deal only as the bank rules allow (re-test 2026-12-10)', async () => {
    await publish((s) => {
      s.setupRules = s.setupRules.filter((r: any) => r.id !== 'rt-win');
      s.setupRules.push({
        id: 'rt-win', kind: 'approval', module: 'deals', name: 'Big wins need approval', active: true,
        when: { event: 'stage-enter', stage: 'Closed Won' }, conditions: [{ field: 'Amount', op: 'is over', value: '10 lakh' }],
        then: { approval: { approverRoleIds: ['role-admin'] } }, order: 9,
      });
    }, 'Approval on big wins');
    const deal = (await call('POST', '/deals', { name: 'Big win via quote', amount: 2000000, stage: 'Proposal', ownerId: 'user-2', accountId: 'account-1' })).body;
    const quote = (await call('POST', '/quotes', { accountId: 'account-1', dealId: deal.id, lineItems: [{ productId: 'product-1', productName: 'P', quantity: 1, unitPrice: 100 }] })).body;
    assert.equal((await call('POST', `/quotes/${quote.id}/transition`, { status: 'Sent' })).status, 200);
    const accepted = await call('POST', `/quotes/${quote.id}/transition`, { status: 'Accepted' });
    assert.equal(accepted.status, 200, 'the customer yes is recorded');
    assert.equal(accepted.body.quote.status, 'Accepted');
    assert.equal(accepted.body.deal, undefined);
    assert.match(accepted.body.dealHeld, /Big wins need approval/);
    assert.equal((await call('GET', `/deals/${deal.id}`)).body.stage, 'Proposal', 'the deal waits for the approval');
    const waiting = (await call('GET', '/approvals')).body.filter((a: any) => a.recordId === deal.id && a.status === 'pending');
    assert.equal(waiting.length, 1);
    await publish((s) => { s.setupRules = s.setupRules.filter((r: any) => r.id !== 'rt-win'); }, 'Remove the re-test rule');
  });

  it('convert asks for the new account required fields and makes nothing without them (re-test 2026-12-10)', async () => {
    await publish((s) => {
      s.customFieldDefs = s.customFieldDefs.filter((d: any) => d.id !== 'cf-rt-note');
      s.customFieldDefs.push({ id: 'cf-rt-note', module: 'accounts', key: 'rt_note', label: 'RM Note', type: 'text', required: true, createdAt: new Date().toISOString() });
    }, 'Required account note');
    const lead = (await call('POST', '/leads', { name: 'Convert Me', company: 'Convert Co', email: 'convert.me@example.com', phone: '', status: 'Qualified', source: 'Web', value: 1, ownerId: 'user-1' })).body;
    const before = (await call('GET', '/accounts?pageSize=500')).body.data.length;
    const body = { accountMode: 'new', accountName: 'Convert Co', contactName: 'Convert Me', contactEmail: 'convert.me@example.com' };
    const refused = await call('POST', `/leads/${lead.id}/convert`, body);
    assert.equal(refused.status, 422);
    assert.match(refused.body.error.message, /RM Note is required/);
    assert.equal((await call('GET', '/accounts?pageSize=500')).body.data.length, before, 'no account made');
    assert.notEqual((await call('GET', `/leads/${lead.id}`)).body.status, 'Converted');
    const done = await call('POST', `/leads/${lead.id}/convert`, { ...body, accountCustomFields: { rt_note: 'Met at branch' } });
    assert.equal(done.status, 200);
    assert.equal(done.body.account.customFields.rt_note, 'Met at branch');
    await publish((s) => { s.customFieldDefs = s.customFieldDefs.filter((d: any) => d.id !== 'cf-rt-note'); }, 'Remove the re-test field');
  });
});
