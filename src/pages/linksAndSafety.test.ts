import { describe, expect, it } from 'vitest';
import { bulkMessage } from '../data/store';
import { conversionSummary, newWizard } from './leads/LeadConvertWizard';
import { changeValue, describeChanges, mergeHistory, shapeOfChange, toldElsewhere } from '../components/FieldHistory';
import { isSystemType } from './activity/activityLogic';
import type { Lead } from '../types';

/** Fix batch 2 (2026-12-10): links and safety. */

const lead: Lead = {
  id: 'l1', name: 'Meera Iyer', company: '', email: 'meera@example.com', phone: '1', status: 'New', source: 'Event',
  ownerId: 'user-4', value: 250000, productId: 'p-2', campaignId: 'c-1', createdAt: '',
};

describe('convert wizard', () => {
  it('carries the lead over: owner, product, close date, and no account for a person without a company', () => {
    const w = newWizard(lead);
    expect(w.accountMode).toBe('none');
    expect(w.dealOwnerId).toBe('user-4');
    expect(w.dealProductId).toBe('p-2');
    expect(w.dealAmount).toBe(250000);
    expect(w.dealCloseDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(w.dealName).toBe('Meera Iyer New Business');
    expect(newWizard({ ...lead, company: 'Iyer Clinic' }).accountMode).toBe('new');
  });

  it('says there is no account when none is made', () => {
    expect(conversionSummary(newWizard(lead), [])).toMatchObject({ account: null, accountIsNew: false });
  });
});

describe('bulk results', () => {
  const name = (id: string) => ({ a: 'Aarav', b: 'Bina', c: 'Chen' }[id] ?? id);
  it('says how many went through when all did', () => {
    expect(bulkMessage({ done: ['a', 'b'], failed: [] }, 'updated', 'lead', name)).toEqual({ tone: 'success', text: '2 leads updated.' });
  });

  it('names each failure and the server reason, once per reason', () => {
    const msg = bulkMessage({ done: ['a'], failed: [{ id: 'b', reason: 'Not in the list.' }, { id: 'c', reason: 'Not in the list.' }] }, 'updated', 'lead', name);
    expect(msg.tone).toBe('error');
    expect(msg.text).toBe('1 lead updated; 2 failed. Bina, Chen: Not in the list.');
    expect(bulkMessage({ done: [], failed: [{ id: 'a', reason: 'No.' }] }, 'deleted', 'contact', name).text).toBe('None deleted: 1 failed. Aarav: No.');
  });
});

describe('field history', () => {
  const shapes = [{ key: 'phone', label: 'Phone', type: 'text' }, { key: 'f1', label: 'Risk note', type: 'text', customKey: 'risk_note' }];
  it('names fields, custom ones by their label, and says empty plainly', () => {
    expect(shapeOfChange(shapes, 'customFields.risk_note').label).toBe('Risk note');
    expect(shapeOfChange(shapes, 'nextStep').label).toBe('Next step');
    expect(changeValue(shapes[0], null)).toBe('empty');
    expect(describeChanges({ changes: [{ field: 'phone', from: null, to: '99' }, { field: 'customFields.risk_note', from: 'low', to: 'high' }] }, shapes))
      .toBe('Phone: empty → 99; Risk note: low → high');
  });

  it('puts changes and the record’s own history together, newest first, without telling a stage move twice', () => {
    const rows = mergeHistory(
      [{ id: 'h1', module: 'deals', recordId: 'd1', byName: 'Alex', at: '2026-12-10T10:00:00.000Z', changes: [{ field: 'stage', from: 'A', to: 'B' }] },
        { id: 'h2', module: 'deals', recordId: 'd1', byName: 'Riya', at: '2026-12-10T11:00:00.000Z', changes: [{ field: 'phone', from: '1', to: '2' }] }],
      [{ text: 'Moved to B', at: '2026-12-10T10:00:00.000Z', by: 'Alex' }, { text: 'Created', at: '2026-12-01T00:00:00.000Z' }],
      shapes,
      toldElsewhere('deals'),
    );
    expect(rows.map((r) => r.text)).toEqual(['Phone: 1 → 2', 'Moved to B', 'Created']);
  });
});

describe('activity the CRM records', () => {
  it('knows the new kinds', () => {
    for (const t of ['Lead update', 'Quote update', 'Ticket update', 'Deal update', 'Task done']) expect(isSystemType(t)).toBe(true);
    expect(isSystemType('Call')).toBe(false);
  });
});
