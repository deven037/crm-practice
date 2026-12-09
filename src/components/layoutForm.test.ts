import { describe, expect, it, vi } from 'vitest';
import type { PageLayout } from '../types';

vi.mock('../data/store', () => ({
  getAllSync: (key: string) => (key === 'customFieldDefs'
    ? [{ id: 'cf-pay', module: 'deals', key: 'monthlyPay', label: 'Monthly payment', type: 'number', required: false },
       { id: 'cf-ref', module: 'deals', key: 'ref', label: 'Reference', type: 'text', required: true }]
    : []),
}));
vi.mock('../utils/moduleFields', () => ({ getAllModuleFields: () => [{ key: 'nextStep', label: 'Next step' }, { key: 'stage', label: 'Stage' }] }));

const { layoutRules, forRole, formPage } = await import('./layoutForm');

const layout = {
  id: 'l1', module: 'deals', name: 'Secured loans', isDefault: false,
  tabs: [{ id: 't1', label: 'Main', fieldKeys: ['name', 'stage', 'nextStep', 'cf-pay', 'cf-ref'] }, { id: 't2', label: 'Credit', fieldKeys: ['amount'] }],
  pages: [
    { id: 'p1', name: 'New/Edit', kind: 'form', tabs: [
      { id: 't1', name: 'Main', roles: [], sections: [{ id: 's1', title: '', columns: 2, fields: [
        { key: 'name', required: true },
        { key: 'stage' },
        { key: 'nextStep', required: true, help: 'Who does what next' },
        { key: 'cf-pay', required: true, showWhen: { field: 'stage', values: ['Proposal'] } },
        { key: 'cf-ref', required: true, readOnly: true },
      ] }] },
      { id: 't2', name: 'Credit', roles: ['role-admin'], sections: [{ id: 's2', title: '', columns: 1, fields: [{ key: 'amount', required: true }] }] },
    ] },
    { id: 'p2', name: 'Detail', kind: 'record', tabs: [] },
  ],
} as unknown as PageLayout;

const rep = { role: 'rep' as const };

describe('New/Edit forms drawn from a layout', () => {
  it('finds the published New/Edit page, and nothing for a 2.x layout', () => {
    expect(formPage(layout)?.id).toBe('p1');
    expect(formPage({ ...layout, pages: undefined } as PageLayout)).toBeUndefined();
  });

  it('asks only for the required fields the layout adds, that are shown and empty', () => {
    const r = layoutRules('deals', layout, { name: '', stage: 'Qualification', nextStep: ' ', customFields: {} }, rep, ['name']);
    // name is the form's own check; cf-ref is required in Setup (the custom section checks it); cf-pay is hidden by its condition; amount is on a tab reps cannot see.
    expect(r.missing()).toEqual(['nextStep']);
  });

  it('shows a field only when its condition holds, reading custom fields by their key', () => {
    const r = layoutRules('deals', layout, { stage: 'Proposal', nextStep: 'Call', customFields: {} }, rep, ['name']);
    expect(r.shown('cf-pay')).toBe(true);
    expect(r.missing()).toEqual(['cf-pay']);
    const filled = layoutRules('deals', layout, { stage: 'Proposal', nextStep: 'Call', customFields: { monthlyPay: 1200 } }, rep, ['name']);
    expect(filled.missing()).toEqual([]);
  });

  it('hides tabs meant for other roles', () => {
    expect(forRole(layout, rep)!.tabs.map((t) => t.id)).toEqual(['t1']);
    expect(forRole(layout, { role: 'admin' })!.tabs.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(layoutRules('deals', layout, {}, rep).shown('amount')).toBe(false);
  });

  it('limits the checks to the fields a form draws through the rules', () => {
    const r = layoutRules('deals', layout, { stage: 'Proposal', customFields: {} }, rep, [], (k) => k.startsWith('cf-'));
    expect(r.missing()).toEqual(['cf-pay']);
  });

  it('changes nothing for a layout without published pages', () => {
    const old = { ...layout, pages: null } as unknown as PageLayout;
    const r = layoutRules('deals', old, {}, rep);
    expect(r.missing()).toEqual([]);
    expect(r.shown('amount')).toBe(true);
    expect(forRole(old, rep)).toBe(old);
  });
});

describe('custom fields a 3.0 layout names by their key (fix batch 1)', () => {
  const byKey = {
    ...layout,
    pages: [{ id: 'p1', name: 'New/Edit', kind: 'form', tabs: [
      { id: 't1', name: 'Main', roles: [], sections: [{ id: 's1', title: '', columns: 2, fields: [
        { key: 'stage' },
        { key: 'monthlyPay', required: true, showWhen: { field: 'stage', values: ['Proposal'] } },
      ] }] },
    ] }],
  } as unknown as PageLayout;

  it('knows a key-named field is custom, and reads and checks its value', () => {
    const r = layoutRules('deals', byKey, { stage: 'Proposal', customFields: {} }, rep);
    expect(r.customIds.has('monthlyPay')).toBe(true);
    expect(r.label('monthlyPay')).toBe('Monthly payment');
    expect(r.missing()).toEqual(['monthlyPay']);
    expect(layoutRules('deals', byKey, { stage: 'Proposal', customFields: { monthlyPay: 900 } }, rep).missing()).toEqual([]);
  });

  it('still offers a required custom field the layout leaves off', () => {
    expect(layoutRules('deals', byKey, {}, rep).requiredCustom).toEqual(['ref']);
    expect(layoutRules('deals', layout, {}, rep).requiredCustom).toEqual([]);
  });
});
