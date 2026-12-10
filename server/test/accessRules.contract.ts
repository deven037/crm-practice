import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { store } from '../src/db.js';
import { demoToken, useDemoBank } from './helpers.js';
import { signToken } from '../src/middleware/auth.js';
import { DEMO_BANK_ID } from '../src/banks.js';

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

/** admin = Alex (user-1), riya = user-2, sam = user-4. */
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
  return { status: response.status, body: text ? JSON.parse(text) : undefined, headers: response.headers };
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

const levels = (view: string, create: string, edit: string, del: string) => ({ view, create, edit, delete: del, export: 'none' });
const MODULES = ['leads', 'contacts', 'accounts', 'deals', 'products', 'tickets', 'campaigns', 'quotes', 'tasks', 'meetings'];

describe('before Setup is first published', () => {
  it('shows the 2.x assignment and dedupe rules as rules, so publishing keeps them', async () => {
    const rules = (await call('GET', '/setup/draft')).body.settings.setupRules;
    assert.deepEqual(rules.map((r: any) => r.id).sort(), ['legacy-assign-referral-leads', 'legacy-assign-web-leads', 'legacy-dedupe-contacts-email', 'legacy-dedupe-leads-email']);
    // The web-lead rule runs on the server too.
    const lead = (await call('POST', '/leads', { name: 'Web Walker', company: 'W', email: 'ww@example.com', phone: '1', status: 'New', source: 'Web', value: 0, ownerId: 'user-4' })).body;
    assert.equal(lead.ownerId, 'user-2');
    // Dedupe "warn" never blocks: it names the look-alikes in a header.
    const again = await call('POST', '/leads', { name: 'Web Walker 2', company: 'W', email: 'ww@example.com', phone: '1', status: 'New', source: 'Event', value: 0, ownerId: 'user-4' });
    assert.equal(again.status, 201);
    assert.equal(again.headers.get('x-possible-duplicates'), lead.id);
  });
});

describe('roles, scopes and fields', () => {
  it('places people in roles, branches and teams, and checks what is sent', async () => {
    await setup((s) => {
      s.roleDefs.push({
        id: 'role-rm', name: 'Relationship manager', description: '', isSystem: false, baseRole: 'rep',
        scopes: Object.fromEntries(MODULES.map((m) => [m, m === 'contacts' || m === 'products' ? levels('all', 'all', 'all', 'none') : levels('own', 'own', 'own', 'none')])),
      });
      s.customFieldDefs.push(
        { id: 'f-pan', module: 'contacts', key: 'pan', label: 'PAN number', type: 'text', required: false, createdAt: new Date().toISOString(), access: { 'role-rm': 'masked' } },
        { id: 'f-risk', module: 'contacts', key: 'risk_note', label: 'Risk note', type: 'text', required: false, createdAt: new Date().toISOString(), access: { 'role-rm': 'hidden' } },
        { id: 'f-num', module: 'deals', key: 'deal_number', label: 'Deal number', type: 'auto', required: false, createdAt: new Date().toISOString(), autoFormat: '{RT}-{YYYY}-{0000}' },
        { id: 'f-double', module: 'deals', key: 'double_amount', label: 'Double amount', type: 'formula', required: false, createdAt: new Date().toISOString(), formula: 'Amount * 2' },
      );
    }, 'Relationship managers, PAN masking, deal numbers');
    assert.equal((await call('PUT', '/users/user-4/placement', { roleId: 'role-nope' })).status, 422);
    assert.equal((await call('PUT', '/users/user-4/placement', { roleId: 'role-rm', branchId: 'team-sales' })).status, 422);
    assert.equal((await call('PUT', '/users/user-1/placement', { roleId: 'role-rm' })).status, 409);
    assert.equal((await call('PUT', '/users/user-4/placement', { roleId: 'role-rm' }, 'riya')).status, 403);
    const placed = await call('PUT', '/users/user-4/placement', { roleId: 'role-rm', teamId: 'team-sales' });
    assert.equal(placed.status, 200);
    assert.deepEqual([placed.body.role, placed.body.branchId, placed.body.teamId], ['rep', 'branch-ho', 'team-sales']);
  });

  it('shows Own-scope people only their records, in lists, single reads, bootstrap and search', async () => {
    const all = (await call('GET', '/deals?pageSize=100')).body.data;
    const mine = (await call('GET', '/deals?pageSize=100', undefined, 'sam')).body;
    assert.ok(mine.data.length > 0 && mine.data.length < all.length);
    assert.ok(mine.data.every((d: any) => d.ownerId === 'user-4'));
    assert.equal(mine.total, mine.data.length);
    const other = all.find((d: any) => d.ownerId !== 'user-4');
    assert.equal((await call('GET', `/deals/${other.id}`, undefined, 'sam')).status, 404);
    assert.equal((await call('PUT', `/deals/${other.id}`, { ...other, name: 'Mine now' }, 'sam')).status, 404);
    const boot = (await call('GET', '/bootstrap', undefined, 'sam')).body;
    assert.ok(boot.deals.every((d: any) => d.ownerId === 'user-4'));
    assert.equal(boot.products.length, (await call('GET', '/products?pageSize=100')).body.total);
    const hits = (await call('GET', `/search?q=${encodeURIComponent(other.name)}`, undefined, 'sam')).body;
    assert.ok(!JSON.stringify(hits).includes(other.id));
    // Riya (built-in Sales Rep) still sees every deal.
    assert.equal((await call('GET', '/deals?pageSize=100', undefined, 'riya')).body.total, all.length);
  });

  it('shows Own-scope people only the activity about records they can see', async () => {
    const other = (await call('GET', '/deals?pageSize=100')).body.data.find((d: any) => d.ownerId === 'user-2' && d.stage === 'Qualification');
    assert.ok(other);
    assert.equal((await call('PUT', `/deals/${other.id}`, { ...other, stage: 'Proposal' })).status, 200);
    const about = (rows: any[]) => rows.filter((a) => a.recordId === other.id);
    assert.ok(about((await call('GET', '/activities?pageSize=100')).body.data).length > 0, 'the admin sees it');
    const sam = await call('GET', '/activities?pageSize=100', undefined, 'sam');
    assert.equal(about(sam.body.data).length, 0);
    assert.equal(about((await call('GET', '/bootstrap', undefined, 'sam')).body.activities).length, 0);
    // Activity about no record still shows.
    assert.ok(sam.body.data.some((a: any) => !a.recordId));
  });

  it('creates records for the person, numbers them, works out formulas, and refuses deletes the role lacks', async () => {
    const created = await call('POST', '/deals', { name: 'Sam deal', amount: 1000, stage: 'Qualification', recordTypeId: 'rt-deal-retail' }, 'sam');
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.ownerId, 'user-4');
    // Publishing the field numbered the deals that already existed, so a new one comes after them.
    const others = (await call('GET', '/deals?pageSize=100')).body.data.filter((d: any) => d.id !== created.body.id);
    assert.ok(others.length && others.every((d: any) => d.customFields?.deal_number), 'existing deals were numbered');
    assert.match(created.body.customFields.deal_number, new RegExp(`^RB-\\d{4}-${String(others.length + 1).padStart(4, '0')}$`));
    assert.equal(created.body.customFields.double_amount, 2000);
    assert.equal((await call('POST', '/deals', { name: 'For Riya', amount: 1, stage: 'Qualification', ownerId: 'user-2' }, 'sam')).status, 403);
    // Formula values are never stored, even if sent.
    const saved = await call('PUT', `/deals/${created.body.id}`, { ...created.body, amount: 3000, customFields: { ...created.body.customFields, double_amount: 1 } }, 'sam');
    assert.equal(saved.body.customFields.double_amount, 6000);
    assert.equal((await call('DELETE', `/deals/${created.body.id}`, undefined, 'sam')).status, 403);
  });

  it('masks and hides fields per role, keeps them from being changed, and keeps them out of search', async () => {
    const contact = (await call('POST', '/contacts', { name: 'Kavya Kapoor', email: 'kavya@example.com', customFields: { pan: 'AAKPK4471M', risk_note: 'Watch list' } })).body;
    const seen = (await call('GET', `/contacts/${contact.id}`, undefined, 'sam')).body;
    assert.equal(seen.customFields.pan, 'XXXXXX471M');
    assert.ok(!('risk_note' in seen.customFields));
    assert.equal((await call('GET', `/contacts/${contact.id}`)).body.customFields.pan, 'AAKPK4471M');
    const put = await call('PUT', `/contacts/${contact.id}`, { ...seen, title: 'Owner', customFields: { pan: 'CHANGED', risk_note: 'gone' } }, 'sam');
    assert.equal(put.status, 200);
    const stored = (await call('GET', `/contacts/${contact.id}`)).body.customFields;
    assert.deepEqual([stored.pan, stored.risk_note], ['AAKPK4471M', 'Watch list']);
    const boot = (await call('GET', '/bootstrap', undefined, 'sam')).body.contacts.find((c: any) => c.id === contact.id);
    assert.equal(boot.customFields.pan, 'XXXXXX471M');
    assert.equal((await call('GET', '/search?q=AAKPK4471M', undefined, 'sam')).body.total, 0);
    assert.ok((await call('GET', '/search?q=AAKPK4471M')).body.total >= 1);
  });

  it('lets Branch scope see records owned by people in the same branch', async () => {
    await setup((s) => {
      const rm = s.roleDefs.find((r: any) => r.id === 'role-rm');
      rm.scopes.deals = levels('branch', 'own', 'own', 'none');
    }, 'RMs see their branch');
    const riyaDeals = (await call('GET', '/deals?pageSize=100')).body.data.filter((d: any) => d.ownerId === 'user-2');
    assert.ok(riyaDeals.length);
    const before = (await call('GET', '/deals?pageSize=100', undefined, 'sam')).body.data;
    assert.ok(!before.some((d: any) => d.ownerId === 'user-2'));
    await call('PUT', '/users/user-2/placement', { roleId: 'role-rep', branchId: 'branch-ho' });
    const after = (await call('GET', '/deals?pageSize=100', undefined, 'sam')).body.data;
    assert.ok(riyaDeals.every((d: any) => after.some((x: any) => x.id === d.id)));
    // Branch view does not give edit: edit stays Own.
    assert.equal((await call('PUT', `/deals/${riyaDeals[0].id}`, { ...riyaDeals[0], name: 'x' }, 'sam')).status, 403);
  });
});

describe('rules on save', () => {
  it('blocks moves a validation or stage rule forbids, except for the roles it names', async () => {
    await setup((s) => {
      s.setupRules.push({
        id: 'r-big', kind: 'stage', module: 'deals', name: 'Big deals need a next step', active: true,
        when: { event: 'stage-enter', stage: 'Proposal' }, conditions: [{ field: 'Amount', op: 'is over', value: '₹1 Cr' }, { field: 'Next step', op: 'is empty' }],
        then: { block: { message: 'Write the next step before sending a proposal on a big deal.', exceptRoleIds: ['role-admin'] } }, order: 1,
      });
    }, 'Big deal rule');
    const deal = (await call('POST', '/deals', { name: 'Huge', amount: 20000000, stage: 'Qualification', nextStep: '', ownerId: 'user-2' }, 'riya')).body;
    const blocked = await call('PUT', `/deals/${deal.id}`, { ...deal, stage: 'Proposal' }, 'riya');
    assert.equal(blocked.status, 422);
    assert.equal(blocked.body.error.code, 'rule_blocked');
    assert.equal(blocked.body.error.message, 'Write the next step before sending a proposal on a big deal.');
    assert.equal((await call('PUT', `/deals/${deal.id}`, { ...deal, stage: 'Proposal', nextStep: 'Call CFO' }, 'riya')).status, 200);
    const small = (await call('POST', '/deals', { name: 'Huge 2', amount: 20000000, stage: 'Qualification', ownerId: 'user-2' }, 'riya')).body;
    assert.equal((await call('PUT', `/deals/${small.id}`, { ...small, stage: 'Proposal' })).status, 200);
  });

  it('assigns new leads round robin over a team and blocks exact duplicates', async () => {
    await setup((s) => {
      s.setupRules.push(
        { id: 'r-rr', kind: 'assignment', module: 'leads', name: 'Event leads to the sales team', active: true, when: { event: 'create' },
          conditions: [{ field: 'Source', op: 'is', value: 'Event' }], then: { assign: { method: 'round-robin', teamId: 'team-sales' } }, order: 0 },
        { id: 'r-dup', kind: 'duplicate', module: 'contacts', name: 'Same email', active: true, when: { event: 'save' },
          conditions: [], then: { duplicate: { fields: ['email'], match: 'exact', action: 'block' } }, order: 2 },
      );
    }, 'Event leads, contact duplicates');
    // team-sales holds Sam only (Riya was moved to the branch without a team).
    const a = (await call('POST', '/leads', { name: 'E1', company: 'E', email: 'e1@example.com', phone: '1', status: 'New', source: 'Event', value: 0, ownerId: 'user-1' })).body;
    assert.equal(a.ownerId, 'user-4');
    await call('PUT', '/users/user-2/placement', { roleId: 'role-rep', teamId: 'team-sales' });
    const b = (await call('POST', '/leads', { name: 'E2', company: 'E', email: 'e2@example.com', phone: '1', status: 'New', source: 'Event', value: 0, ownerId: 'user-1' })).body;
    assert.equal(b.ownerId, 'user-2');
    const dup = await call('POST', '/contacts', { name: 'Someone', email: 'KAVYA@example.com ' });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'duplicate');
  });

  it('asks a second person to approve, lets the change through once, and never lets people approve their own', async () => {
    await setup((s) => {
      s.setupRules.push({
        id: 'r-ap', kind: 'approval', module: 'deals', name: 'Negotiation over 50 lakh needs approval', active: true,
        when: { event: 'stage-enter', stage: 'Negotiation' }, conditions: [{ field: 'Amount', op: 'is over', value: '50 lakh' }],
        then: { approval: { approverRoleIds: ['role-admin'] } }, order: 3,
      });
    }, 'Approval on negotiation');
    const deal = (await call('POST', '/deals', { name: 'Approve me', amount: 6000000, stage: 'Proposal', ownerId: 'user-2' }, 'riya')).body;
    assert.equal((await call('POST', '/deals', { name: 'Straight in', amount: 6000000, stage: 'Negotiation', ownerId: 'user-2' }, 'riya')).status, 422);
    const move = () => call('PUT', `/deals/${deal.id}`, { ...deal, stage: 'Negotiation' }, 'riya');
    const first = await move();
    assert.equal(first.status, 409);
    assert.equal(first.body.error.code, 'approval_needed');
    const id = first.body.error.details.approvalId;
    assert.equal((await move()).body.error.details.approvalId, id, 'asking again does not make a second request');
    assert.deepEqual((await call('GET', '/approvals', undefined, 'riya')).body, []);
    assert.equal((await call('GET', '/approvals?mine=1', undefined, 'riya')).body[0].id, id);
    assert.equal((await call('POST', `/approvals/${id}/approve`, {}, 'riya')).status, 403);
    assert.equal((await call('POST', `/approvals/${id}/reject`, {})).status, 409, 'a rejection needs a reason');
    const queue = (await call('GET', '/approvals?for=me')).body;
    assert.equal(queue[0].canDecide, true);
    assert.equal((await call('POST', `/approvals/${id}/approve`, { note: 'Fine' })).status, 200);
    assert.equal((await call('POST', `/approvals/${id}/approve`, {})).status, 409);
    assert.equal((await move()).status, 200);
    // Used once: moving back and in again asks again.
    await call('PUT', `/deals/${deal.id}`, { ...deal, stage: 'Proposal' }, 'riya');
    assert.equal((await move()).status, 409);
    // The person who asked is told, not the person who decided.
    const notes = (await call('GET', '/bootstrap', undefined, 'riya')).body.notifications.map((n: any) => n.text).join(' ');
    assert.match(notes, /Alex Admin approved "Negotiation over 50 lakh needs approval" for Approve me/);
    const adminNotes = (await call('GET', '/bootstrap')).body.notifications.map((n: any) => n.text).join(' ');
    assert.doesNotMatch(adminNotes, /Alex Admin approved/);
    assert.match(adminNotes, /Riya Rep asks for approval: Negotiation over 50 lakh needs approval \(Approve me\)/);
  });

  it('lets the only admin decide their own request, and only while nobody else can', async () => {
    const deal = (await call('POST', '/deals', { name: 'Solo admin deal', amount: 7000000, stage: 'Proposal', ownerId: 'user-1' })).body;
    const first = await call('PUT', `/deals/${deal.id}`, { ...deal, stage: 'Negotiation' });
    assert.equal(first.status, 409);
    const id = first.body.error.details.approvalId;
    store.users.create({ id: 'user-second-admin', name: 'Second Admin', email: 'second.admin@crm.com', role: 'admin', active: true } as any);
    try {
      const refused = await call('POST', `/approvals/${id}/approve`, {});
      assert.equal(refused.status, 403);
      assert.match(refused.body.error.message, /Second Admin can/);
    } finally {
      store.users.remove('user-second-admin');
    }
    assert.equal((await call('GET', '/approvals?for=me')).body.find((a: any) => a.id === id).canDecide, true);
    assert.equal((await call('POST', `/approvals/${id}/approve`, { note: 'Only admin' })).status, 200);
    assert.equal((await call('PUT', `/deals/${deal.id}`, { ...deal, stage: 'Negotiation' })).status, 200);
    const audit = (await call('GET', '/audit?limit=5')).body;
    assert.match(JSON.stringify(audit), /their own request, as nobody else can decide it/);
  });

  it('asks for approval before deleting, then deletes into the recycle bin', async () => {
    await setup((s) => {
      s.setupRules.push({
        id: 'r-del', kind: 'approval', module: 'accounts', name: 'Deleting a customer needs approval', active: true,
        when: { event: 'delete' }, conditions: [], then: { approval: { approverRoleIds: ['role-admin'] } }, order: 4,
      });
    }, 'Approval on account delete');
    const account = (await call('POST', '/accounts', { name: 'Gone Soon Ltd', ownerId: 'user-2' }, 'riya')).body;
    const first = await call('DELETE', `/accounts/${account.id}`, undefined, 'riya');
    assert.equal(first.status, 409);
    const id = first.body.error.details.approvalId;
    assert.equal((await call('GET', `/accounts/${account.id}`)).status, 200);
    await call('POST', `/approvals/${id}/approve`, {});
    assert.equal((await call('DELETE', `/accounts/${account.id}`, undefined, 'riya')).status, 204);
    assert.equal((await call('GET', '/recycleBin?q=gone soon')).body.length, 1);
  });

  it('lets an admin switch approvals off for the whole bank, at once, and back on', async () => {
    assert.equal((await call('GET', '/approvals/policy', undefined, 'riya')).body.approvalsOn, true);
    assert.equal((await call('PUT', '/approvals/policy', { approvalsOn: false }, 'riya')).status, 403);
    const off = await call('PUT', '/approvals/policy', { approvalsOn: false });
    assert.equal(off.status, 200);
    assert.equal(off.body.changedBy, 'Alex Admin');
    const deal = (await call('POST', '/deals', { name: 'No wait', amount: 9000000, stage: 'Proposal', ownerId: 'user-2' }, 'riya')).body;
    assert.equal((await call('PUT', `/deals/${deal.id}`, { ...deal, stage: 'Negotiation' }, 'riya')).status, 200, 'goes straight through');
    assert.equal((await call('POST', '/deals', { name: 'Straight in too', amount: 9000000, stage: 'Negotiation', ownerId: 'user-2' }, 'riya')).status, 201);
    assert.equal((await call('GET', '/bootstrap', undefined, 'riya')).body.policies[0].approvalsOn, false);
    assert.ok((await call('GET', '/audit?pageSize=5')).body.data.some((a: any) => a.action === 'approvals.policy'));
    await call('PUT', '/approvals/policy', { approvalsOn: true });
    await call('PUT', `/deals/${deal.id}`, { ...deal, stage: 'Proposal' }, 'riya');
    assert.equal((await call('PUT', `/deals/${deal.id}`, { ...deal, stage: 'Negotiation' }, 'riya')).status, 409, 'asks again once switched on');
  });

  it('refuses rule set-ups that cannot work', async () => {
    const current = (await call('GET', '/setup/draft')).body;
    const settings = structuredClone(current.settings);
    settings.setupRules.push({ id: 'r-bad', kind: 'approval', module: 'deals', name: 'On create', active: true, when: { event: 'create' }, conditions: [], then: { approval: { approverRoleIds: ['role-admin'] } }, order: 9 });
    const saved = await call('PUT', '/setup/draft', { revision: current.revision, settings });
    assert.ok(saved.body.problems.some((p: any) => /approvals are asked when a record moves stage/.test(p.message)));
    await call('DELETE', '/setup/draft', { revision: saved.body.revision });
  });
});
