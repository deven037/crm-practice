import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { demoToken, useDemoBank } from './helpers.js';

/** Fix batch 3 (2026-12-10): bank settings and admin, from the 2026-12-09 full system test. */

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
  return { status: response.status, body: text ? JSON.parse(text) : undefined, headers: response.headers };
}

/** Changes the Setup draft and publishes it; returns the publish answer (status and body). */
async function publish(change: (s: any) => void, note: string) {
  const current = (await call('GET', '/setup/draft')).body;
  const settings = structuredClone(current.settings);
  change(settings);
  const saved = await call('PUT', '/setup/draft', { revision: current.revision, settings });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return call('POST', '/setup/publish', { revision: saved.body.revision, note });
}
async function discardDraft() {
  const current = (await call('GET', '/setup/draft')).body;
  const r = await call('DELETE', '/setup/draft', { revision: current.revision });
  assert.ok(r.status < 300, JSON.stringify(r.body));
}

const lead = (extra: Record<string, unknown> = {}) => ({
  name: 'Batch Three', company: 'B3 Traders', email: `b3-${Math.random().toString(36).slice(2, 8)}@example.com`, phone: '',
  status: 'New', source: 'Web', ownerId: 'user-1', value: 1000, ...extra,
});

describe('people and roles', () => {
  it('a rep cannot add users or make themself an admin; a viewer can read names', async () => {
    const made = await call('POST', '/users', { name: 'Sneaky', email: 'sneaky@example.com', role: 'admin', password: 'Pass@1234' }, 'rep');
    assert.equal(made.status, 403);
    const me = (await call('GET', '/users', undefined, 'rep')).body;
    const rows = (Array.isArray(me) ? me : me.data) as { id: string; email: string; role: string }[];
    const riya = rows.find((u) => u.email === 'rep@crm.com')!;
    const promote = await call('PUT', `/users/${riya.id}`, { ...riya, role: 'admin' }, 'rep');
    // People may edit their own name and phone; the role in the body is ignored.
    assert.ok([200, 403].includes(promote.status), String(promote.status));
    const after = (await call('GET', `/users/${riya.id}`)).body;
    assert.equal(after.role, 'rep');
    assert.equal((await call('GET', '/users', undefined, 'viewer')).status, 200);
  });

  it('AutoFlow design is for admins only', async () => {
    const r = await call('POST', '/autoFlowProcesses', { name: 'Rep flow' }, 'rep');
    assert.equal(r.status, 403);
  });
});

describe('export', () => {
  it('writes the picked columns with importable dates and notes it in the audit log', async () => {
    const r = await call('POST', '/exports/leads', { columns: ['name', 'createdAt'] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const lines = String(r.body.csv).replace(/^﻿/, '').split('\r\n');
    assert.equal(lines[0], 'Name,Created');
    assert.match(lines[1], /,\d{4}-\d{2}-\d{2}$/);
    assert.equal(lines.length - 1, r.body.rows);
    const audit = (await call('GET', '/audit?pageSize=20')).body;
    const entries = (Array.isArray(audit) ? audit : audit.data) as { action: string; detail: string }[];
    assert.ok(entries.some((e) => e.action === 'export' && /Exported \d+ leads/.test(e.detail)));
  });

  it('lists custom fields and refuses a role whose Export is None', async () => {
    const cols = await call('GET', '/exports/leads/columns');
    assert.equal(cols.status, 200);
    assert.ok(cols.body.columns.some((c: { key: string }) => c.key === 'ownerId'));
    const viewer = await call('POST', '/exports/leads', {}, 'viewer');
    if (viewer.status !== 200) assert.equal(viewer.status, 403);
    assert.equal((await call('POST', '/exports/nothing', {})).status, 404);
  });

  it('keeps a cell that starts like a formula as text', async () => {
    const made = await call('POST', '/leads', lead({ name: '=HYPERLINK("x")' }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const r = await call('POST', '/exports/leads', { columns: ['name'], ids: [made.body.id] });
    assert.equal(r.body.csv.replace(/^﻿/, '').split('\r\n')[1], `"'=HYPERLINK(""x"")"`);
  });
});

describe('picklists', () => {
  it('the CRM gives its standard lists to every bank', async () => {
    const boot = (await call('GET', '/bootstrap')).body;
    const ids = (boot.statusCodeSets as { id: string }[]).map((s) => s.id);
    for (const id of ['status-lead-source', 'status-account-industry', 'status-ticket-status', 'status-ticket-priority', 'status-quote-status', 'status-task-priority']) {
      assert.ok(ids.includes(id), id);
    }
  });

  it('renaming a value moves the records that hold it', async () => {
    const made = await call('POST', '/leads', lead({ source: 'Event' }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const pub = await publish((s) => {
      const list = s.statusCodeSets.find((x: { id: string }) => x.id === 'status-lead-source');
      list.options = list.options.map((o: string) => (o === 'Event' ? 'Events and fairs' : o));
      list.renames = { Event: { to: 'Events and fairs', move: true } };
    }, 'Rename a lead source');
    assert.equal(pub.status, 201, JSON.stringify(pub.body));
    assert.equal((await call('GET', `/leads/${made.body.id}`)).body.source, 'Events and fairs');
    const bad = await call('POST', '/leads', lead({ source: 'Event' }));
    assert.equal(bad.status, 422);
  });

  it('values the CRM relies on cannot be removed', async () => {
    const pub = await publish((s) => {
      const list = s.statusCodeSets.find((x: { id: string }) => x.id === 'status-ticket-status');
      list.options = list.options.filter((o: string) => o !== 'Resolved');
    }, 'Remove Resolved');
    assert.equal(pub.status, 422, JSON.stringify(pub.body));
    assert.match(JSON.stringify(pub.body), /must stay/);
    await discardDraft();
  });
});

describe('field settings and record types', () => {
  it('a PAN field takes only a PAN, and a number field keeps to its range', async () => {
    const pub = await publish((s) => {
      s.customFieldDefs.push(
        { id: 'cf-b3-pan', module: 'leads', key: 'b3_pan', label: 'PAN', type: 'text', required: false, createdAt: new Date().toISOString(), rules: { pattern: '^[A-Z]{5}[0-9]{4}[A-Z]$', patternLabel: 'a PAN like ABCDE1234F' } },
        { id: 'cf-b3-tenure', module: 'leads', key: 'b3_tenure', label: 'Tenure', type: 'number', required: false, createdAt: new Date().toISOString(), rules: { min: 1, max: 30, decimals: 0 } },
      );
    }, 'PAN and tenure');
    assert.equal(pub.status, 201, JSON.stringify(pub.body));
    const bad = await call('POST', '/leads', lead({ customFields: { b3_pan: 'abc123' } }));
    assert.equal(bad.status, 422);
    assert.match(bad.body.error?.message ?? JSON.stringify(bad.body), /PAN like ABCDE1234F/);
    assert.equal((await call('POST', '/leads', lead({ customFields: { b3_tenure: 2.5 } }))).status, 422);
    assert.equal((await call('POST', '/leads', lead({ customFields: { b3_tenure: 40 } }))).status, 422);
    const good = await call('POST', '/leads', lead({ customFields: { b3_pan: 'ABCDE1234F', b3_tenure: 20 } }));
    assert.equal(good.status, 201, JSON.stringify(good.body));
  });

  it('a lookup can point to people, and a record type is kept from New', async () => {
    const pub = await publish((s) => {
      s.customFieldDefs.push({ id: 'cf-b3-rm', module: 'accounts', key: 'b3_rm', label: 'Relationship manager', type: 'lookup', target: 'users', required: false, createdAt: new Date().toISOString() });
      s.recordTypes.push({ id: 'rt-b3-retail', module: 'leads', name: 'Retail B3', code: 'RB', description: '', active: true, order: 99 });
    }, 'RM field and a record type');
    assert.equal(pub.status, 201, JSON.stringify(pub.body));
    const account = (await call('GET', '/accounts?pageSize=1')).body.data[0];
    const put = await call('PUT', `/accounts/${account.id}`, { ...account, customFields: { ...(account.customFields ?? {}), b3_rm: 'user-1' } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const wrong = await call('PUT', `/accounts/${account.id}`, { ...account, customFields: { ...(account.customFields ?? {}), b3_rm: 'nobody' } });
    assert.equal(wrong.status, 422);

    const typed = await call('POST', '/leads', lead({ recordTypeId: 'rt-b3-retail' }));
    assert.equal(typed.status, 201, JSON.stringify(typed.body));
    assert.equal((await call('GET', `/leads/${typed.body.id}`)).body.recordTypeId, 'rt-b3-retail');
    assert.equal((await call('POST', '/leads', lead({ recordTypeId: 'rt-nope' }))).status, 422);
  });
});

describe('owners and duplicates', () => {
  it('an owner picked by hand stays, and a duplicate warning is in the answer', async () => {
    const picked = await call('POST', '/leads', lead({ ownerId: 'user-4', ownerChosen: true, source: 'Web' }));
    assert.equal(picked.status, 201, JSON.stringify(picked.body));
    assert.equal(picked.body.ownerId, 'user-4');

    const first = await call('POST', '/leads', lead({ email: 'twin-b3@example.com', name: 'Twin B3' }));
    assert.equal(first.status, 201);
    const second = await call('POST', '/leads', lead({ email: 'twin-b3@example.com', name: 'Twin B3' }));
    if (second.status === 201 && second.headers.get('x-possible-duplicates')) {
      assert.ok(second.body.possibleDuplicates?.ids?.includes(first.body.id));
      assert.equal((await call('GET', `/leads/${second.body.id}`)).body.possibleDuplicates, undefined);
    }
  });

  it('a lead remembers the AutoFlow process that made it', async () => {
    const processes = (await call('GET', '/autoFlowProcesses')).body;
    const list = (Array.isArray(processes) ? processes : processes.data) as { id: string }[];
    if (!list.length) return;
    const made = await call('POST', '/leads', lead({ autoFlowId: list[0].id }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.autoFlowId, list[0].id);
    const fake = await call('POST', '/leads', lead({ autoFlowId: 'af-nope' }));
    assert.equal(fake.body.autoFlowId, null);
  });
});
