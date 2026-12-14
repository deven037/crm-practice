import { beforeEach, describe, expect, it } from 'vitest';
import { setCached } from '../../data/store';
import { blankBody, checks, CardBody, evaluate, recordSources, rowsFor, sourceName, summary, test as passes } from './cardLogic';
import { toLive } from './cardApi';
import { moneyShort } from '../quotes/quoteLogic';
import { cardAllowed, cleanLayout, DEFAULT_CARDS } from '../dashboard/dashLogic';
import { cardLibrary, cardName } from '../setup/layoutEditorLogic';

const today = new Date();
const inDays = (n: number) => new Date(today.getTime() + n * 86_400_000).toISOString().slice(0, 10);
const admin = { id: 'user-1', role: 'admin' as const, roleId: 'role-admin', branchId: 'branch-ho' };
const rep = { id: 'user-2', role: 'rep' as const, roleId: 'role-rep', branchId: 'branch-ho' };
const roles = [{ id: 'role-admin', name: 'Admin' }, { id: 'role-rep', name: 'Sales Rep' }, { id: 'role-viewer', name: 'Viewer' }];

const meera = { id: 'c1', name: 'Meera Joshi', accountId: 'a1', customFields: { kycDue: inDays(5) } };
const card = (o: Partial<CardBody>): CardBody => ({ ...blankBody('list', 'record', 'contacts', ['role-admin', 'role-rep']), name: 'Test', ...o });

beforeEach(() => {
  setCached('accounts', [{ id: 'a1', name: 'Joshi Exports' }, { id: 'a2', name: 'Shah Metals' }]);
  setCached('contacts', [meera, { id: 'c2', name: 'Kiran Shah', accountId: 'a2' }]);
  setCached('deals', [
    { id: 'd1', name: 'RT Joshi Expansion', accountId: 'a1', stage: 'Closed Won', amount: 1_800_000, closeDate: inDays(-3), ownerId: 'user-1' },
    { id: 'd2', name: 'Joshi Exports New Business', accountId: 'a1', stage: 'Proposal', amount: 1_500_000, closeDate: inDays(10), ownerId: 'user-2' },
    { id: 'd3', name: 'Shah Metals Renewal', accountId: 'a2', stage: 'Closed Won', amount: 400_000, closeDate: inDays(-40), ownerId: 'user-2' },
  ]);
  setCached('tickets', [
    { id: 't1', subject: 'Card not delivered', contactId: 'c1', status: 'Open', priority: 'High' },
    { id: 't2', subject: 'Statement wrong', contactId: 'c1', status: 'Resolved', priority: 'Low' },
  ]);
  setCached('activities', [{ id: 'x1', text: 'Called Meera', recordModule: 'contacts', recordId: 'c1', when: inDays(-1), userName: 'Alex Admin' }]);
  setCached('tasks', []);
  setCached('customFieldDefs', [{ id: 'f1', module: 'contacts', key: 'kycDue', label: 'KYC due', type: 'date', required: false, createdAt: '' },
    { id: 'f2', module: 'deals', key: 'margin', label: 'Margin', type: 'currency', required: false, createdAt: '', access: { 'role-rep': 'hidden' } }]);
  setCached('statusCodeSets', []);
  setCached('users', []);
  setCached('cardDefs', []);
});

describe('what a card reads', () => {
  it('follows lookups one and two steps from the record', () => {
    expect(recordSources('contacts')).toEqual(expect.arrayContaining(['self', 'tickets.contactId', 'activities.record', 'deals.accountId@accountId']));
    const ctx = { record: meera, module: 'contacts' as const };
    expect(rowsFor('deals.accountId@accountId', ctx).map((r) => r.id)).toEqual(['d1', 'd2']);
    expect(rowsFor('tickets.contactId', ctx).map((r) => r.id)).toEqual(['t1', 't2']);
    expect(rowsFor('activities.record', ctx).map((r) => r.id)).toEqual(['x1']);
    expect(sourceName('deals.accountId@accountId', { place: 'record', module: 'contacts' })).toBe('Deals of the contact’s account');
  });

  it('counts the Dashboard by my records or the whole bank', () => {
    expect(rowsFor('deals', { module: null, scope: 'bank', me: admin })).toHaveLength(3);
    expect(rowsFor('deals', { module: null, scope: 'mine', me: rep }).map((r) => r.id)).toEqual(['d2', 'd3']);
  });

  it('tests values the way the builder words them', () => {
    const row = { id: 'r', stage: 'Closed Won', amount: 10, closeDate: inDays(3), tags: ['VIP'], cf: 1, customFields: { kycDue: inDays(-2) } };
    expect(passes({ field: 'stage', op: 'in', value: 'Closed Won, Closed Lost' }, row)).toBe(true);
    expect(passes({ field: 'stage', op: 'notin', value: 'closed won' }, row)).toBe(false);
    expect(passes({ field: 'amount', op: 'gt', value: '5' }, row)).toBe(true);
    expect(passes({ field: 'closeDate', op: 'next', value: '7' }, row)).toBe(true);
    expect(passes({ field: 'closeDate', op: 'last', value: '7' }, row)).toBe(false);
    expect(passes({ field: 'cf.kycDue', op: 'past', value: '' }, row)).toBe(true);
    expect(passes({ field: 'tags', op: 'is', value: 'vip' }, row)).toBe(true);
    expect(passes({ field: 'nextStep', op: 'empty', value: '' }, row)).toBe(true);
  });
});

describe('working a card out', () => {
  it('lists won deals of the contact’s account', () => {
    const r = evaluate(card({ source: 'deals.accountId@accountId', filters: [{ field: 'stage', op: 'is', value: 'Closed Won' }], columns: ['name', 'amount'] }), { record: meera, module: 'contacts', me: admin });
    expect(r.hidden).toBeUndefined();
    if (r.hidden === undefined && r.body.type === 'list') {
      expect(r.body.rows.map((x) => x.id)).toEqual(['d1']);
      expect(r.count).toBe('1');
    }
  });

  it('adds figures up', () => {
    const b = card({ type: 'figures', metrics: [
      { label: 'Held', source: 'deals.accountId@accountId', conds: [{ field: 'stage', op: 'is', value: 'Closed Won' }], measure: 'sum', field: 'amount' },
      { label: 'Open', source: 'deals.accountId@accountId', conds: [{ field: 'stage', op: 'not', value: 'Closed Won' }], measure: 'count', field: '' },
    ] });
    const r = evaluate(b, { record: meera, module: 'contacts', me: admin });
    expect(r.hidden === undefined && r.body.type === 'figures' && r.body.figures.map((f) => f.value)).toEqual([moneyShort(1_800_000), '1']);
  });

  it('shows an alert only while it is true, with values filled in', () => {
    const b = card({ type: 'alert', alert: { scope: 'self', conds: [{ field: 'cf.kycDue', op: 'next', value: '30' }], message: 'KYC due on {cf.kycDue}', tone: 'warn', button: '' } });
    const on = evaluate(b, { record: meera, module: 'contacts', me: admin });
    expect(on.hidden === undefined && on.body.type === 'alert' && on.body.message).toMatch(/^KYC due on \w/);
    expect(evaluate(b, { record: { id: 'c2', name: 'Kiran' }, module: 'contacts', me: admin }).hidden).toBeTruthy();
    const many = card({ type: 'alert', alert: { scope: 'tickets.contactId', conds: [{ field: 'status', op: 'is', value: 'Open' }], message: 'Open complaints: {count}', tone: 'danger', button: '' } });
    const r = evaluate(many, { record: meera, module: 'contacts', me: admin });
    expect(r.hidden === undefined && r.body.type === 'alert' && r.body.message).toBe('Open complaints: 1');
  });

  it('keeps a card from roles, branches and records it is not for', () => {
    const b = card({ who: { roles: ['role-admin'], branches: 'all' } });
    expect(evaluate(b, { record: meera, module: 'contacts', me: rep }).hidden).toMatch(/leaves this role out/);
    expect(evaluate(card({ who: { roles: ['role-admin'], branches: ['branch-x'] } }), { record: { ...meera, branchId: 'branch-ho' }, module: 'contacts', me: admin }).hidden).toMatch(/other branches/);
    expect(evaluate(card({ when: { field: 'name', op: 'is', value: 'Nobody' } }), { record: meera, module: 'contacts', me: admin }).hidden).toMatch(/Shows only when/);
    expect(evaluate(card({ phone: 'hide' }), { record: meera, module: 'contacts', me: admin }, { phone: true }).hidden).toMatch(/phones/);
  });

  it('hides when empty or when every item is done, if asked', () => {
    const none = card({ source: 'tickets.contactId', filters: [{ field: 'status', op: 'is', value: 'Escalated' }], hideEmpty: true });
    expect(evaluate(none, { record: meera, module: 'contacts', me: admin }).hidden).toMatch(/Nothing to show/);
    const list = card({ type: 'checklist', hideEmpty: true, items: [{ field: 'name', op: 'filled', value: '', label: 'Name' }] });
    expect(evaluate(list, { record: meera, module: 'contacts', me: admin }).hidden).toMatch(/Every item is done/);
  });

  it('draws a chart grouped by a field', () => {
    const b = { ...blankBody('chart', 'dashboard', null, ['role-admin']), name: 'Book', source: 'deals', chart: { group: 'stage', measure: 'sum' as const, field: 'amount', kind: 'bar' as const } };
    const r = evaluate(b, { module: null, scope: 'bank', me: admin });
    expect(r.hidden === undefined && r.body.type === 'chart' && r.body.parts).toEqual([{ label: 'Closed Won', value: 2_200_000 }, { label: 'Proposal', value: 1_500_000 }]);
  });
});

describe('the builder’s checks', () => {
  it('blocks what the server blocks, and warns about what some people will not see', () => {
    const b = card({ name: '', columns: [], who: { roles: [], branches: 'all' }, filters: [{ field: 'stage', op: 'is', value: '' }], source: 'deals.accountId@accountId' });
    const msgs = checks(b, [], roles, []).filter((c) => c.level === 'block').map((c) => c.message);
    expect(msgs).toEqual(expect.arrayContaining(['Give the card a name.', 'Pick at least one column.', 'Nobody can see it: pick at least one role.']));
    expect(msgs.some((m) => m.startsWith('Fill in the value'))).toBe(true);
    const hidden = checks(card({ source: 'deals.accountId@accountId', columns: ['name', 'cf.margin'] }), [], roles, []);
    expect(hidden.some((c) => c.level === 'warn' && c.message === 'Sales Rep does not see Margin: it is left out for them.')).toBe(true);
    expect(checks(card({ name: 'Products held' }), [{ id: 'x', name: 'products held' }], roles, []).some((c) => c.message.includes('already called'))).toBe(true);
    expect(checks({ ...blankBody('timeline', 'dashboard', null, ['role-admin']), name: 'T' }, [], roles, []).some((c) => c.message.includes('can’t go on the Dashboard'))).toBe(true);
  });

  it('sums the card up in words', () => {
    const lines = Object.fromEntries(summary(card({ source: 'deals.accountId@accountId', columns: ['name', 'amount'] }), roles, []));
    expect(lines['Goes on']).toMatch(/^Contacts record pages/);
    expect(lines.Shows).toBe('Deal name, Amount, with a link to the full list.');
    expect(lines['Who sees it']).toBe('Admin, Sales Rep, in every branch.');
  });
});

describe('placing cards', () => {
  const def = (id: string, body: CardBody) => ({ id, draft: body, published: body, version: 1, versions: [], createdAt: '', updatedAt: '', updatedBy: '' });
  beforeEach(() => {
    setCached('cardDefs', toLive([
      def('dash', { ...blankBody('figures', 'dashboard', null, ['role-admin']), name: 'Pipeline' }),
      def('rec', card({ name: 'Held' })),
      { ...def('draft', card({ name: 'Not yet' })), published: null, version: 0 },
    ]));
  });

  it('keeps published Dashboard cards in a saved layout, only for the roles they are for', () => {
    const out = cleanLayout([...DEFAULT_CARDS, { id: 'card:dash', span: 2, rows: null, hidden: false }, { id: 'card:rec', span: 6, rows: null, hidden: false }, { id: 'card:gone', span: 6, rows: null, hidden: false }]);
    expect(out.filter((c) => c.id.startsWith('card:'))).toEqual([{ id: 'card:dash', span: 3, rows: null, hidden: false }]);
    expect(cardAllowed('card:dash', admin)).toBe(true);
    expect(cardAllowed('card:dash', rep)).toBe(false);
  });

  it('offers published record cards in Customise page layout, and names deleted ones', () => {
    expect(cardLibrary('contacts').filter((c) => c.bank).map((c) => c.kind)).toEqual(['card:rec']);
    expect(cardLibrary('deals').some((c) => c.bank)).toBe(false);
    expect(cardName('contacts', 'card:rec')).toBe('Held');
    expect(cardName('contacts', 'card:gone')).toBe('Deleted card');
  });
});
