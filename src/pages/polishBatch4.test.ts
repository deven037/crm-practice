import { describe, expect, it, vi } from 'vitest';

/** Fix batch 4 (2026-12-10): polish from the 2026-12-09 full system test. */

vi.mock('../data/store', () => ({
  bankProfileSync: () => null,
  getAllSync: () => [],
  getAll: async () => [],
  getById: () => undefined,
  upsert: async (_k: string, v: unknown) => v,
  newId: (p: string) => `${p}-x`,
}));

import { auditWords } from './setup/auditWords';
import { conditionMet } from './setup/layoutEditorLogic';
import { ticketRef } from './tickets/ticketLogic';
import { valueText } from '../components/LayoutRecordPages';

describe('audit log in plain words (G6)', () => {
  it('names known actions and makes unknown ones readable', () => {
    expect(auditWords('recycleBin.restore')).toBe('Restored from the Recycle Bin');
    expect(auditWords('import.undo')).toBe('Undid an import');
    expect(auditWords('deal.create')).toBe('Created a deal');
    expect(auditWords('account.update')).toBe('Updated an account');
    expect(auditWords('autoFlowProcess.delete')).toBe('Deleted an AutoFlow process');
    expect(auditWords('somethingNew')).toBe('Something new');
  });
});

describe('"show only when" with no value picked (Y5)', () => {
  const field = { key: 'notes', showWhen: { field: 'source', values: [] as string[] } };
  it('shows the field once the other one has any value', () => {
    expect(conditionMet(field, { source: '' })).toBe(false);
    expect(conditionMet(field, { source: 'Web' })).toBe(true);
  });
  it('still follows picked values', () => {
    const picked = { ...field, showWhen: { field: 'source', values: ['Referral'] } };
    expect(conditionMet(picked, { source: 'Web' })).toBe(false);
    expect(conditionMet(picked, { source: 'Referral' })).toBe(true);
  });
});

describe('ticket numbers (T4)', () => {
  it('uses the ticket number, and the old id rule for older tickets', () => {
    expect(ticketRef({ id: 'ticket-1796875521104-9', ticketNo: 15 })).toBe('TK-0015');
    expect(ticketRef({ id: 'ticket-14' })).toBe('TK-0014');
  });
});

describe('readable dates on record pages (Q3)', () => {
  it('never shows a stored timestamp raw', () => {
    const text = valueText({ id: 'q1', validUntil: '2027-01-08T14:16:59.531Z' }, { key: 'validUntil', label: 'Valid until', type: 'date' });
    expect(text).not.toContain('T14');
    expect(text).toMatch(/2027/);
    const other = valueText({ id: 'q1', note: '2027-01-08T14:16:59.531Z' }, { key: 'note', label: 'Note', type: 'text' });
    expect(other).not.toContain('T14');
  });
});
