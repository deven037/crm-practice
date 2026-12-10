import { describe, expect, it, vi } from 'vitest';

vi.mock('../../components/Modal', () => ({ Modal: () => null }));
vi.mock('../../components/Select', () => ({ SearchableSelect: () => null, Select: () => null }));
vi.mock('../../data/store', () => ({
  getAllSync: (key: string) => key === 'customFieldDefs'
    ? [
      { id: 'cf1', module: 'accounts', key: 'rm_note', label: 'RM Note', type: 'text', required: true },
      { id: 'cf2', module: 'accounts', key: 'per_branch', label: 'Per branch', type: 'formula', required: true },
      { id: 'cf3', module: 'accounts', key: 'segment', label: 'Segment', type: 'dropdown', required: false },
    ]
    : [],
  setCached: () => undefined,
}));

import { missingOnStep, newWizard, requiredKeys } from './LeadConvertWizard';
import type { Lead } from '../../types';

const lead = { id: 'l1', name: 'Meera', company: 'Joshi Exports', email: 'm@example.com', phone: '', value: 1, ownerId: 'user-1' } as Lead;

describe('convert asks for required fields (re-test 2026-12-10)', () => {
  it('asks for the required account fields a person fills in, not worked-out ones', () => {
    expect(requiredKeys('accounts')).toEqual(['rm_note']);
  });
  it('holds the account step until RM Note is filled, only when a new account is made', () => {
    const w = newWizard(lead);
    expect(missingOnStep(w, 2)).toEqual({ 'accounts.rm_note': 'RM Note is required.' });
    expect(missingOnStep({ ...w, customFields: { accounts: { rm_note: 'Met at branch' } } }, 2)).toEqual({});
    expect(missingOnStep({ ...w, accountMode: 'existing' }, 2)).toEqual({});
    expect(missingOnStep(w, 1)).toEqual({});
  });
});
