import { describe, expect, it } from 'vitest';
import * as M from './layoutEditorLogic';
import type { LPage } from './layoutEditorLogic';

const base = (): LPage[] => [
  {
    id: 'pf', name: 'New/Edit', kind: 'form',
    tabs: [
      { id: 't1', name: 'Details', roles: [], sections: [{ id: 's1', title: 'Basics', columns: 2, fields: [{ key: 'name' }, { key: 'amount' }, { key: 'stage' }] }] },
      { id: 't2', name: 'More', roles: [], sections: [{ id: 's2', title: 'Extra', columns: 1, fields: [{ key: 'notes' }] }] },
    ],
  },
  { id: 'pd', name: 'Detail', kind: 'record', tabs: [{ id: 'd1', name: 'Overview', roles: [], cards: [{ id: 'c1', kind: 'details', w: 12, h: 4, fields: ['name'] }, { id: 'c2', kind: 'history', w: 6, h: 3 }] }] },
  { id: 'ph', name: 'History', kind: 'record', tabs: [{ id: 'h1', name: 'All', roles: [], cards: [{ id: 'c3', kind: 'history', w: 12, h: 8 }] }] },
];
const keys = (p: LPage[], sec: string) => p[0].tabs.flatMap((t) => t.sections ?? []).find((s) => s.id === sec)!.fields.map((f) => f.key);

describe('layout editor: form fields', () => {
  it('places a new field before another or at the end, without touching the input', () => {
    const p = base();
    const a = M.placeField(p, 'pf', 'close', 's1', 'amount');
    expect(keys(a, 's1')).toEqual(['name', 'close', 'amount', 'stage']);
    expect(keys(M.placeField(p, 'pf', 'close', 's1'), 's1')).toEqual(['name', 'amount', 'stage', 'close']);
    expect(keys(p, 's1')).toEqual(['name', 'amount', 'stage']);
  });
  it('moves a field between tabs and keeps its settings', () => {
    const p = M.setFieldSetting(base(), 'pf', 'amount', { required: true, help: 'In rupees' });
    const a = M.placeField(p, 'pf', 'amount', 's2', 'notes');
    expect(keys(a, 's1')).toEqual(['name', 'stage']);
    expect(keys(a, 's2')).toEqual(['amount', 'notes']);
    expect(M.findField(a[0], 'amount')!.field).toEqual({ key: 'amount', required: true, help: 'In rupees' });
  });
  it('drops settings that are switched off or emptied', () => {
    let p = M.setFieldSetting(base(), 'pf', 'stage', { readOnly: true, help: 'x', showWhen: { field: 'amount', values: ['1'] } });
    p = M.setFieldSetting(p, 'pf', 'stage', { readOnly: false, help: '', showWhen: null });
    expect(M.findField(p[0], 'stage')!.field).toEqual({ key: 'stage' });
  });
  it('takes a field off the page and removes empty sections on request', () => {
    expect(M.placedKeys(M.removeField(base(), 'pf', 'amount')[0]).has('amount')).toBe(false);
    const p = M.removeSection(base(), 'pf', 's2');
    expect(p[0].tabs[1].sections).toEqual([]);
  });
  it('adds a section with two columns and changes it', () => {
    const r = M.addSection(base(), 'pf', 't1');
    const p = M.setSection(r.pages, 'pf', r.sectionId, { title: 'Loan', columns: 3 });
    expect(p[0].tabs[0].sections!.at(-1)).toMatchObject({ id: r.sectionId, title: 'Loan', columns: 3, fields: [] });
  });
});

describe('layout editor: cards', () => {
  it('puts a field on the tab’s Details card, or makes one', () => {
    const r = M.placeFieldOnCard(base(), 'pd', 'd1', 'amount');
    expect(r.cardId).toBe('c1');
    expect(M.findCard(r.pages[1], 'c1')!.card.fields).toEqual(['name', 'amount']);
    const bare = M.removeCard(base(), 'pd', 'c1');
    const r2 = M.placeFieldOnCard(bare, 'pd', 'd1', 'amount');
    expect(M.findCard(r2.pages[1], r2.cardId)!.card).toMatchObject({ kind: 'details', fields: ['amount'] });
  });
  it('moves a field from one Details card to another without duplicates', () => {
    const r = M.addCard(base(), 'pd', 'd1', 'details');
    const moved = M.placeFieldOnCard(r.pages, 'pd', 'd1', 'name', r.cardId);
    expect(M.findCard(moved.pages[1], 'c1')!.card.fields).toEqual([]);
    expect(M.findCard(moved.pages[1], r.cardId)!.card.fields).toEqual(['name']);
  });
  it('adds, orders and moves cards between tabs', () => {
    const a = M.addCard(base(), 'pd', 'd1', 'figures', 'c2');
    expect(a.pages[1].tabs[0].cards!.map((c) => c.id)).toEqual(['c1', a.cardId, 'c2']);
    const t = M.addTab(a.pages, 'pd', 'Credit');
    const moved = M.moveCard(t.pages, 'pd', 'c2', t.tabId);
    expect(moved[1].tabs[1].cards!.map((c) => c.id)).toEqual(['c2']);
    expect(M.moveCard(base(), 'pd', 'c1', 'd1', 'c1')).toEqual(base());
  });
  it('keeps card sizes within the grid', () => {
    const p = M.resizeCard(base(), 'pd', 'c2', 40, 0);
    expect(M.findCard(p[1], 'c2')!.card).toMatchObject({ w: 12, h: 2 });
    expect(M.findCard(M.resizeCard(base(), 'pd', 'c2', 1.4, 7.6)[1], 'c2')!.card).toMatchObject({ w: 3, h: 8 });
  });
});

describe('layout editor: tabs and pages', () => {
  it('adds a form tab with a section and a record tab with no cards', () => {
    const f = M.addTab(base(), 'pf', 'Security');
    expect(f.pages[0].tabs.at(-1)).toMatchObject({ name: 'Security', roles: [], sections: [{ title: 'Details', columns: 2, fields: [] }] });
    const r = M.addTab(base(), 'pd', 'Docs');
    expect(r.pages[1].tabs.at(-1)).toMatchObject({ name: 'Docs', cards: [] });
  });
  it('renames, limits to roles, reorders and deletes tabs; a page keeps one', () => {
    let p = M.setTab(base(), 'pf', 't2', { name: 'Credit', roles: ['role-credit'] });
    expect(p[0].tabs[1]).toMatchObject({ name: 'Credit', roles: ['role-credit'] });
    expect(M.tabSeenBy(p[0].tabs[1], 'role-rep')).toBe(false);
    expect(M.tabSeenBy(p[0].tabs[1], null)).toBe(true);
    p = M.moveTab(p, 'pf', 't2', 0);
    expect(p[0].tabs.map((t) => t.id)).toEqual(['t2', 't1']);
    expect(M.removeTab(M.removeTab(p, 'pf', 't2'), 'pf', 't1')[0].tabs.map((t) => t.id)).toEqual(['t1']);
    expect(M.tabCount(base()[0].tabs[0])).toBe(3);
  });
  it('adds pages with unique names and never deletes New/Edit or Detail', () => {
    expect(M.addPage(base(), 'history')).toBeNull();
    expect(M.addPage(base(), '  ')).toBeNull();
    const r = M.addPage(base(), 'Credit review')!;
    expect(r.pages.at(-1)).toMatchObject({ id: r.pageId, name: 'Credit review', kind: 'record', tabs: [{ name: 'Main', cards: [] }] });
    expect(M.removePage(base(), 'pf')).toEqual(base());
    expect(M.removePage(base(), 'pd')).toEqual(base());
    expect(M.removePage(base(), 'ph').map((p) => p.name)).toEqual(['New/Edit', 'Detail']);
  });
});

describe('layout editor: compare with published', () => {
  const label = (k: string) => k.toUpperCase();
  const card = (k: string) => k;
  it('finds nothing when the draft is what is live', () => {
    expect(M.compare(base(), base(), label, card).changes).toEqual([]);
  });
  it('treats everything as new before the first publish', () => {
    const c = M.compare(base(), null, label, card);
    expect(c.newFields.get('pf')).toEqual(new Set(['name', 'amount', 'stage', 'notes']));
    expect(c.cards.get('c1')).toBe('new');
  });
  it('lists added, taken-off, changed and moved things', () => {
    let d = M.placeField(base(), 'pf', 'close', 's1');
    d = M.removeField(d, 'pf', 'notes');
    d = M.setFieldSetting(d, 'pf', 'amount', { required: true });
    d = M.resizeCard(d, 'pd', 'c2', 12, 3);
    d = M.moveTab(d, 'pf', 't2', 0);
    d = M.removePage(d, 'ph');
    const c = M.compare(d, base(), label, card);
    expect(c.newFields.get('pf')).toEqual(new Set(['close']));
    expect(c.takenOff.get('pf')).toEqual(['NOTES']);
    expect(c.cards.get('c2')).toBe('changed');
    expect(c.changes).toEqual(expect.arrayContaining([
      'CLOSE added to New/Edit', 'NOTES taken off New/Edit', 'AMOUNT settings changed', 'history card on Detail changed', 'Tabs reordered on New/Edit', 'Page History deleted',
    ]));
  });
});

describe('layout editor: fields and sample values', () => {
  it('marks required and computed fields', () => {
    const f = M.fieldInfos('deals', [
      { key: 'name', label: 'Deal name', type: 'text', core: true, def: null },
      { key: 'emi', label: 'EMI', type: 'formula', core: false, def: { access: { 'role-viewer': 'hidden' } } },
      { key: 'pan', label: 'PAN', type: 'text', core: false, def: { required: true } },
      { key: 'createdAt', label: 'Created', type: 'date', core: true, def: null },
    ]);
    expect(f.map((x) => [x.key, x.required, x.readOnly])).toEqual([['name', true, false], ['emi', false, true], ['pan', true, false], ['createdAt', false, true]]);
    expect(f[1].access['role-viewer']).toBe('hidden');
  });
  it('checks "show only when" against the sample record, custom fields included', () => {
    const f = { key: 'purity', showWhen: { field: 'product', values: ['Gold loan'] } };
    expect(M.conditionMet(f, { customFields: { product: 'Gold loan' } })).toBe(true);
    expect(M.conditionMet(f, { product: 'Home loan' })).toBe(false);
    expect(M.conditionMet(f, undefined)).toBe(false);
    expect(M.conditionMet({ key: 'x' }, undefined)).toBe(true);
  });
  it('offers picklist values first, then what records hold', () => {
    expect(M.valueOptions('stage', [{ stage: 'Won' }, { stage: 'New' }, { stage: null }], ['New', 'Proposal'])).toEqual(['New', 'Proposal', 'Won']);
  });
  it('writes sample values for people', () => {
    const name = (k: string, id: string) => (k === 'ownerId' && id === 'u1' ? 'Priya Nair' : null);
    expect(M.sampleText({ amount: 4500000 }, { key: 'amount', type: 'currency' }, name)).toBe('₹45,00,000');
    expect(M.sampleText({ ownerId: 'u1' }, { key: 'ownerId', type: 'lookup' }, name)).toBe('Priya Nair');
    expect(M.sampleText({ active: false }, { key: 'active', type: 'checkbox' }, name)).toBe('No');
    expect(M.sampleText({ closeDate: '2026-11-30' }, { key: 'closeDate', type: 'date' }, name)).toMatch(/30 Nov 2026/);
    expect(M.sampleText({}, { key: 'x', type: 'text' }, name)).toBe('');
    expect(M.masked('ABCDE1234F')).toBe('••••••••4F');
  });
  it('has a card library for every module, with a stage path only where there are stages', () => {
    expect(M.cardLibrary('deals').some((c) => c.kind === 'stage')).toBe(true);
    expect(M.cardLibrary('contacts').some((c) => c.kind === 'stage')).toBe(false);
    expect(M.cardName('accounts', 'related:contacts')).toBe('People');
  });
});
