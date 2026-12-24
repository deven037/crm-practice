import { describe, expect, it, vi } from 'vitest';
import type { CustomFieldDef, RoleDef, SetupSnapshot } from '../../types';
import {
  autoPreview, branchTree, cellLocked, dropChange, findSettings, indexEntries, keyFor, maskPreview, newRule, nextLevel, scopesOf, stagesOf, withKind, wirePath, setupModules,
} from './setupLogic';
import { autoMatch, confidence, findExisting, parseCsv, readRow, type Target } from './importLogic';
import { toolboxLinks } from './toolboxLinks';

const store: Record<string, unknown[]> = {};
vi.mock('../../data/store', () => ({ getAllSync: (k: string) => store[k] ?? [] }));
const { applyAssignmentRule, findDuplicate, ruleConditionHolds } = await import('../../utils/rules');

const field = (over: Partial<CustomFieldDef>): CustomFieldDef => ({ id: 'f1', module: 'deals', key: 'k', label: 'K', type: 'text', required: false, createdAt: '', ...over });
const snap = (over: Partial<SetupSnapshot> = {}): SetupSnapshot => ({ statusCodeSets: [], customFieldDefs: [], recordTypes: [], roleDefs: [], orgUnits: [], setupRules: [], ...over });

describe('setup logic', () => {
  it('makes field keys from labels that no other field uses', () => {
    expect(keyFor('Loan amount', [])).toBe('loan_amount');
    expect(keyFor('Loan amount', ['loan_amount', 'loan_amount_2'])).toBe('loan_amount_3');
    expect(keyFor('2nd applicant', [])).toBe('f_2nd_applicant');
    expect(keyFor('!!!', [])).toBe('f_');
  });

  it('keeps only what a new kind needs when the kind changes', () => {
    const pick = withKind(field({ type: 'text' }), 'dropdown');
    expect(pick.options).toEqual(['Option 1', 'Option 2']);
    const fx = withKind({ ...pick, required: true }, 'formula');
    expect(fx.options).toBeUndefined();
    expect(fx.formula).toBe('');
    expect(fx.required).toBe(false);
    expect(withKind(fx, 'lookup').target).toBe('accounts');
    expect(withKind(fx, 'auto').autoFormat).toBe('{YYYY}-{0000}');
  });

  it('previews auto-numbers and masks like the server', () => {
    expect(autoPreview('{RT}-{YYYY}-{0000}', 'HL', 143, new Date('2026-12-07'))).toBe('HL-2026-0143');
    expect(autoPreview('INV/{MM}/{00}', '', 7, new Date('2026-03-01'))).toBe('INV/03/07');
    expect(maskPreview('AAKPK4471M')).toBe('XXXXXX471M');
    expect(maskPreview('')).toBe('');
  });

  it('reads role levels as the server does and locks what the sign-in tier rules out', () => {
    const viewer: RoleDef = { id: 'role-viewer', name: 'Viewer', description: '', isSystem: true, baseRole: 'viewer', scopes: { deals: { view: 'own', create: 'all', edit: 'all', delete: 'all', export: 'all' } } };
    expect(scopesOf(viewer, 'deals')).toEqual({ view: 'own', create: 'none', edit: 'none', delete: 'none', export: 'none' });
    expect(scopesOf(viewer, 'leads').view).toBe('all');
    expect(cellLocked(viewer, 'edit')).toBe(true);
    expect(cellLocked(viewer, 'view')).toBe(false);
    expect(cellLocked({ ...viewer, baseRole: 'admin' }, 'view')).toBe(true);
    expect(['none', 'own', 'branch', 'all'].map((l) => nextLevel(l as never))).toEqual(['own', 'branch', 'all', 'none']);
  });

  it('builds new rules that are ready to fill in', () => {
    expect(newRule('approval', 'deals', 3)).toMatchObject({ kind: 'approval', when: { event: 'stage-enter' }, then: { approval: { approverRoleIds: ['role-admin'] } }, order: 3, active: true });
    expect(newRule('duplicate', 'leads', 0).then.duplicate).toEqual({ fields: ['email'], match: 'exact', action: 'warn' });
    expect(stagesOf('deals', [{ id: 's', module: 'deals', field: 'stage', name: 'Stage', options: ['A', 'B'], isSystem: true }])).toEqual(['A', 'B']);
  });

  it('drops one change from the draft: added goes, removed comes back, changed returns to live', () => {
    const live = snap({ customFieldDefs: [field({ id: 'a', label: 'A' }), field({ id: 'b', label: 'B' })] });
    const draft = snap({ customFieldDefs: [field({ id: 'a', label: 'A', required: true }), field({ id: 'c', label: 'C' })] });
    expect(dropChange(draft, live, { change: 'add', area: 'Fields', name: 'C' }).customFieldDefs.map((f) => f.id)).toEqual(['a']);
    expect(dropChange(draft, live, { change: 'remove', area: 'Fields', name: 'B' }).customFieldDefs.map((f) => f.id)).toEqual(['a', 'c', 'b']);
    expect(dropChange(draft, live, { change: 'change', area: 'Fields', name: 'A' }).customFieldDefs[0].required).toBe(false);
  });

  it('finds settings by any word, and groups branches under regions', () => {
    const s = snap({
      customFieldDefs: [field({ key: 'pan', label: 'PAN number', module: 'contacts' })],
      orgUnits: [{ id: 'r', kind: 'region', name: 'West', parentId: null }, { id: 'b', kind: 'branch', name: 'Baner', parentId: 'r', code: 'PUN-4' }, { id: 't', kind: 'team', name: 'Gold desk', parentId: 'b' }],
    });
    const hits = findSettings(indexEntries(s, [{ id: 'u', name: 'Sana Iyer', email: 's@b.in', role: 'rep', active: true }]), 'pan contacts');
    expect(hits).toEqual([{ label: 'PAN number', where: 'Contacts › Field · Text', to: '/setup/fields/contacts?field=pan' }]);
    expect(findSettings(indexEntries(s, []), 'gold')[0].to).toBe('/setup/branches/b');
    expect(findSettings(indexEntries(s, []), ' ')).toEqual([]);
    const tree = branchTree(s.orgUnits);
    expect(tree[0].branches[0]).toMatchObject({ name: 'Baner', teams: [{ name: 'Gold desk' }] });
  });

  it('draws wires between modules on the blueprint', () => {
    expect(wirePath(setupModules()[0], setupModules()[1])).toMatch(/^M130 120\.4 C /);
  });

  it('gives every module the same ToolBox, with its own extras first', () => {
    expect(toolboxLinks('tickets', [{ label: 'SLA policies', to: '/setup/sla' }]).map((l) => l.label)).toEqual(['SLA policies', 'Customise page layout', 'Fields', 'Picklists & stages', 'Rules', 'Import', 'Who can do what']);
    const importOf = (m: string) => toolboxLinks(m).find((l) => l.label === 'Import')?.to;
    expect(importOf('deals')).toBe('/setup/import?module=deals');
    expect(importOf('tickets')).toBe('/setup/import?module=tickets');
    expect(importOf('campaigns')).toBe('/setup/import');
    expect(toolboxLinks('tasks', [], { layouts: false, fields: false }).map((l) => l.label)).toEqual(['Picklists & stages', 'Import', 'Who can do what']);
  });
});

describe('import', () => {
  const targets: Target[] = [
    { key: 'name', label: 'Name', type: 'text', required: true }, { key: 'email', label: 'Email', type: 'text', required: true },
    { key: 'phone', label: 'Phone', type: 'text' }, { key: 'value', label: 'Value', type: 'currency' }, { key: 'cf:dob', label: 'Date of birth', type: 'date' },
  ];

  it('reads quoted cells, doubled quotes, line breaks in quotes and a byte order mark', () => {
    expect(parseCsv('﻿Name,Note\r\n"Kapoor, Rhea","said ""hi""\nthen left"\n\n,\n')).toEqual([['Name', 'Note'], ['Kapoor, Rhea', 'said "hi"\nthen left']]);
  });

  it('matches columns to fields with a confidence, each field once', () => {
    expect(confidence('E-mail', targets[1])).toBe(99);
    expect(confidence('Mobile', targets[2])).toBe(92);
    expect(autoMatch(['Full Name', 'Mobile', 'E-mail', 'Email', 'DOB', 'Ref By'], targets).map((m) => m.field)).toEqual(['name', 'phone', 'email', '', '', '']);
  });

  it('checks rows: required, numbers with ₹ and commas, real dates, emails', () => {
    const map = ['name', 'email', 'value', 'cf:dob'];
    expect(readRow(['Rhea', 'rhea@x.in', '₹45,00,000', '31/12/1986'], map, targets, 2)).toEqual({ values: { name: 'Rhea', email: 'rhea@x.in', value: 4500000, 'cf:dob': '1986-12-31' }, problems: [] });
    const bad = readRow(['', 'nope', 'lots', '31/02/2026'], map, targets, 7).problems.map((p) => p.message);
    expect(bad).toEqual(['"nope" is not an email address', '"lots" is not a number', '"31/02/2026" is not a date', 'Name is empty']);
  });

  it('finds the record a row looks like by email or phone', () => {
    const rows = [{ id: 'a', email: 'RHEA@x.in', phone: '' }, { id: 'b', email: '', phone: '+91 98201 44120' }];
    expect(findExisting({ email: 'rhea@x.in' }, rows)?.id).toBe('a');
    expect(findExisting({ phone: '9820144120' }, rows)).toBeUndefined();
    expect(findExisting({ phone: '919820144120' }, rows)?.id).toBe('b');
  });
});

describe('rule previews in forms', () => {
  it('assigns by the first matching one-person rule and leaves team rules to the server', () => {
    store.setupRules = [
      { id: 'r0', kind: 'assignment', module: 'leads', name: 'Team', active: true, when: { event: 'create' }, conditions: [{ field: 'Source', op: 'is', value: 'Event' }], then: { assign: { method: 'round-robin', teamId: 't' } }, order: 0 },
      { id: 'r1', kind: 'assignment', module: 'leads', name: 'Web', active: true, when: { event: 'create' }, conditions: [{ field: 'source', op: 'is one of', value: 'Web, Partner' }], then: { assign: { method: 'person', userIds: ['user-2'] } }, order: 1 },
    ];
    expect(applyAssignmentRule('leads', { source: 'partner' })).toBe('user-2');
    expect(applyAssignmentRule('leads', { source: 'Event' })).toBeNull();
    expect(applyAssignmentRule('deals', { source: 'Web' })).toBeNull();
  });

  it('reads amounts in lakh and crore, and custom fields by label', () => {
    store.customFieldDefs = [{ id: 'f', module: 'deals', key: 'loan_amt', label: 'Loan amount', type: 'currency' }];
    const deal = { customFields: { loan_amt: 12000000 } };
    expect(ruleConditionHolds(deal, { field: 'Loan amount', op: 'is over', value: '₹1 Cr' })).toBe(true);
    expect(ruleConditionHolds(deal, { field: 'loan_amt', op: 'is under', value: '50 lakh' })).toBe(false);
    expect(ruleConditionHolds({}, { field: 'Next step', op: 'is empty' })).toBe(true);
  });

  it('finds duplicates by the published duplicate checks', () => {
    store.setupRules = [{ id: 'd', kind: 'duplicate', module: 'contacts', name: 'Email', active: true, when: { event: 'save' }, conditions: [], then: { duplicate: { fields: ['email'], match: 'exact', action: 'warn' } }, order: 0 }];
    const existing = [{ id: 'a', email: 'x@y.in' }, { id: 'b', email: '' }];
    expect(findDuplicate('contacts', { id: 'n', email: 'X@y.in ' }, existing)?.id).toBe('a');
    expect(findDuplicate('contacts', { id: 'n', email: '' }, existing)).toBeNull();
    expect(findDuplicate('leads', { id: 'n', email: 'x@y.in' }, existing)).toBeNull();
  });

  it('runs a rule only for records of its layouts, older records counting as the default layout', () => {
    store.pageLayouts = [{ id: 'l1', module: 'leads', name: 'Retail', isDefault: true }, { id: 'l2', module: 'leads', name: 'Home loan', isDefault: false }];
    store.setupRules = [{ id: 'r', kind: 'assignment', module: 'leads', name: 'HL', active: true, when: { event: 'create' }, conditions: [], layouts: ['Home loan'], then: { assign: { method: 'person', userIds: ['user-3'] } }, order: 0 }];
    expect(applyAssignmentRule('leads', { layoutName: 'Home loan' })).toBe('user-3');
    expect(applyAssignmentRule('leads', { layoutName: 'Retail' })).toBeNull();
    expect(applyAssignmentRule('leads', {})).toBeNull();
    expect(ruleConditionHolds({}, { field: 'Layout', op: 'is', value: 'Retail' }, 'leads')).toBe(true);
    expect(ruleConditionHolds({ layoutName: 'Home loan' }, { field: 'Layout', op: 'is', value: 'Retail' }, 'leads')).toBe(false);
  });
});
