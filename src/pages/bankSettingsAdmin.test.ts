import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Fix batch 3 (2026-12-10): bank settings and admin. */

const state = vi.hoisted(() => ({
  profile: null as null | { locale?: string; currency?: string; timezone?: string },
  data: {} as Record<string, unknown[]>,
}));
vi.mock('../data/store', () => ({
  bankProfileSync: () => state.profile,
  getAllSync: (key: string) => state.data[key] ?? [],
  getAll: async (key: string) => state.data[key] ?? [],
  getById: () => undefined,
  upsert: async (_k: string, v: unknown) => v,
  newId: (p: string) => `${p}-x`,
}));

import { bankMoney, bankDate, currencySymbol, usesLakh } from '../bankFormat';
import { readRow, repeatsInFile, matchedBy, type Target } from './setup/importLogic';
import { numberProblem, ruleProblem, textProblem, PATTERN_PRESETS } from '../components/fieldRules';
import { fittingChoices } from '../components/customFieldValue';
import { noteRename } from './setup/Picklists';
import { walkAuto } from './LeadForm';
import type { AutoFlowProcess, CustomFieldDef } from '../types';

beforeEach(() => { state.profile = null; state.data = {}; });

describe('money and dates follow the bank profile', () => {
  it('uses rupees and lakh grouping when the profile says nothing', () => {
    expect(bankMoney(1200000)).toBe('₹12,00,000');
    expect(usesLakh()).toBe(true);
  });

  it('uses dollars and thousands for a US bank, and never shifts a plain date', () => {
    state.profile = { locale: 'en-US', currency: 'USD', timezone: 'America/New_York' };
    expect(bankMoney(1200000)).toBe('$1,200,000');
    expect(currencySymbol()).toBe('$');
    expect(usesLakh()).toBe(false);
    expect(bankDate('2026-12-10')).toMatch(/Dec(ember)? 10, 2026/);
  });

  it('falls back to rupees when the profile holds a bad currency', () => {
    state.profile = { locale: 'en-IN', currency: 'rupees' };
    expect(bankMoney(500)).toBe('₹500');
  });
});

describe('import checks every value', () => {
  const targets: Target[] = [
    { key: 'name', label: 'Name', type: 'text', required: true },
    { key: 'cf:kyc', label: 'KYC done', type: 'checkbox', custom: true },
    { key: 'cf:segment', label: 'Segment', type: 'dropdown', custom: true, choices: ['Retail', 'SME'] },
    { key: 'cf:products', label: 'Products', type: 'multi', custom: true, choices: ['Savings', 'Loan'] },
    { key: 'cf:dob', label: 'Born', type: 'date', custom: true },
  ];
  const map = ['name', 'cf:kyc', 'cf:segment', 'cf:products', 'cf:dob'];

  it('turns yes into a tick, matches list values whatever their case, and keeps plain dates', () => {
    expect(readRow(['Rhea', 'Yes', 'sme', 'savings; LOAN', '2026-02-28'], map, targets, 2)).toEqual({
      values: { name: 'Rhea', 'cf:kyc': true, 'cf:segment': 'SME', 'cf:products': ['Savings', 'Loan'], 'cf:dob': '2026-02-28' },
      problems: [],
    });
  });

  it('lists every problem in a row, not only the first', () => {
    const r = readRow(['', 'maybe', 'Galaxy', 'Savings, Gold', '2026-02-30'], map, targets, 5);
    expect(r.problems.map((p) => p.field)).toEqual(['KYC done', 'Segment', 'Products', 'Born', 'Name']);
    expect(r.problems[1].message).toMatch(/"Galaxy" is not in the list/);
  });

  it('finds rows that repeat an earlier row of the same file', () => {
    const rows = [{ row: 2, values: { name: 'Acme' } }, { row: 3, values: { name: 'Other' } }, { row: 4, values: { name: 'ACME' } }];
    expect([...repeatsInFile(rows, (v) => String(v.name).toLowerCase())]).toEqual([[4, 2]]);
    expect(matchedBy('accounts')).toBe('same name');
  });
});

describe('field value rules', () => {
  it('checks a PAN, lengths, ranges and decimals with plain messages', () => {
    const pan = PATTERN_PRESETS.find((p) => p.id === 'pan')!;
    const def = { label: 'PAN', rules: { pattern: pan.pattern, patternLabel: pan.label } };
    expect(textProblem(def, 'ABCDE1234F')).toBeNull();
    expect(textProblem(def, 'abcde1234f')).toBe('PAN must be a PAN like ABCDE1234F.');
    expect(textProblem({ label: 'Code', rules: { maxLength: 3 } }, 'ABCD')).toBe('Code takes at most 3 characters.');
    expect(numberProblem({ label: 'Tenure', rules: { min: 1, max: 30, decimals: 0 } }, 2.5)).toBe('Tenure must be a whole number.');
    expect(numberProblem({ label: 'Tenure', rules: { min: 1, max: 30 } }, 31)).toBe('Tenure must be 30 or less.');
    expect(ruleProblem({ label: 'Rate', type: 'currency', rules: { decimals: 2 } } as CustomFieldDef, '₹1,000.255')).toMatch(/2 digits/);
  });
});

describe('lists on forms', () => {
  it('a dependent list offers only what its parent value allows, and a record type limits values', () => {
    state.data.statusCodeSets = [
      { id: 'l-prod', name: 'Product', module: 'leads', field: 'x', options: ['Loan', 'Card'] },
      { id: 'l-sub', name: 'Sub', module: 'leads', field: 'y', options: ['Home', 'Car', 'Gold', 'Platinum'], dependsOn: { setId: 'l-prod', map: { Loan: ['Home', 'Car', 'Gold'], Card: ['Platinum'] } }, recordTypes: { Gold: ['rt-rural'] } },
    ];
    state.data.customFieldDefs = [{ id: 'f1', module: 'leads', key: 'product', listId: 'l-prod' }, { id: 'f2', module: 'leads', key: 'sub', listId: 'l-sub' }];
    const sub = { options: [], listId: 'l-sub' };
    expect(fittingChoices(sub, { product: 'Card' })).toEqual(['Platinum']);
    expect(fittingChoices(sub, { product: 'Loan' }, 'rt-city')).toEqual(['Home', 'Car']);
    expect(fittingChoices(sub, { product: 'Loan' }, 'rt-rural')).toEqual(['Home', 'Car', 'Gold']);
    expect(fittingChoices(sub, { product: 'Card' }, undefined, 'Home')).toEqual(['Platinum', 'Home']);
  });

  it('a rename is noted once, follows later renames, and goes away when undone', () => {
    let r = noteRename(undefined, 'Event', 'Events');
    expect(r).toEqual({ Event: { to: 'Events', move: true } });
    r = noteRename(r, 'Events', 'Events and fairs');
    expect(r).toEqual({ Event: { to: 'Events and fairs', move: true } });
    expect(noteRename(r, 'Events and fairs', 'Event')).toBeUndefined();
  });
});

describe('AutoFlow runs every step', () => {
  const process = {
    id: 'af', name: 'Current account', productId: 'p1', allowedRoles: ['admin'], targetModule: 'leads', status: 'published', lanes: [], milestones: [],
    nodes: [
      { id: 's', type: 'start', data: { label: 'Start' } },
      { id: 'd', type: 'decision', data: { label: 'Big ticket?' } },
      { id: 'w', type: 'wait', data: { label: 'Call back', waitMinutes: 1440 } },
      { id: 'screen', type: 'state', data: { label: 'Details', fieldKeys: ['name'] } },
      { id: 'e', type: 'end', data: { label: 'End' } },
    ],
    edges: [
      { id: '1', source: 's', target: 'd' },
      { id: '2', source: 'd', target: 'w', branchLabel: 'Yes', condition: { field: 'value', operator: 'equals', value: '500000' } },
      { id: '3', source: 'd', target: 'screen', branchLabel: 'No' },
      { id: '4', source: 'w', target: 'screen' },
      { id: '5', source: 'screen', target: 'e' },
    ],
  } as unknown as AutoFlowProcess;

  it('tells which way a decision went and the follow-up a wait sets up', () => {
    const big = walkAuto(process, 's', { value: 500000 });
    expect(big.step).toMatchObject({ kind: 'state' });
    expect(big.passed.map((p) => p.label)).toEqual(['Big ticket?', 'Call back']);
    expect(big.passed[0].note).toBe('Went "Yes" to Call back');
    expect(big.waits).toEqual([{ label: 'Call back', minutes: 1440 }]);
    expect(big.passed[1].note).toMatch(/1 day after/);
    const small = walkAuto(process, 's', { value: 10 });
    expect(small.passed.map((p) => p.note)).toEqual(['Went "No" to Details']);
    expect(small.waits).toEqual([]);
  });
});
