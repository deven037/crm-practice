import { describe, expect, it, vi } from 'vitest';
import type { PageLayout } from '../types';

const data: Record<string, unknown[]> = {
  users: [{ id: 'u1', name: 'Sam Sales' }],
  accounts: [{ id: 'a1', name: 'Zenith' }],
  contacts: [{ id: 'c1', name: 'Asha', accountId: 'a1', title: 'CFO' }, { id: 'c2', name: 'Other', accountId: 'a2', title: '' }],
  quotes: [{ id: 'q1', quoteNumber: 'Q-1', dealId: 'd1', accountId: 'a1', status: 'Sent', lineItems: [{ productId: 'p1' }] }],
  tasks: [{ id: 't1', title: 'Call back', dueDate: '2026-12-10', completed: false, recordModule: 'deals', recordId: 'd1' }],
  customFieldDefs: [{ id: 'cf1', module: 'deals', key: 'emi', label: 'Monthly payment', type: 'currency' }],
};
vi.mock('../data/store', () => ({ getAllSync: (k: string) => data[k] ?? [] }));
vi.mock('../utils/moduleFields', () => ({ getAllModuleFields: () => [{ key: 'amount', label: 'Amount', kind: 'number' }, { key: 'ownerId', label: 'Owner', kind: 'select' }, { key: 'cf1', label: 'Monthly payment' }] }));
vi.mock('../pages/deals/dealBits', () => ({ bankStages: () => [{ name: 'New' }, { name: 'Won' }] }));

const { recordPages, valueText, fieldShapes, relatedLines, historyOf, shapeFor } = await import('./LayoutRecordPages');

const deal = { id: 'd1', name: 'Loan', amount: 250000, ownerId: 'u1', accountId: 'a1', customFields: { emi: 1200 }, createdAt: '2026-12-01T00:00:00Z' };

describe('record pages drawn from a layout', () => {
  it('lists only published record pages, with the tabs the role may see, and none for a 2.x layout', () => {
    const layout = { pages: [
      { id: 'f', name: 'New/Edit', kind: 'form', tabs: [{ id: 'x', name: 'Main', roles: [] }] },
      { id: 'd', name: 'Detail', kind: 'record', tabs: [{ id: 't1', name: 'Overview', roles: [] }, { id: 't2', name: 'Credit', roles: ['role-admin'] }] },
      { id: 'o', name: 'Admin', kind: 'record', tabs: [{ id: 't3', name: 'Only', roles: ['role-admin'] }] },
    ] } as unknown as PageLayout;
    expect(recordPages(layout, { role: 'rep' }).map((p) => [p.name, p.tabs.map((t) => t.name)])).toEqual([['Detail', ['Overview']]]);
    expect(recordPages(layout, { role: 'admin' }).map((p) => p.name)).toEqual(['Detail', 'Admin']);
    expect(recordPages({ tabs: [] } as unknown as PageLayout, { role: 'rep' })).toEqual([]);
  });

  it('shows values as text: money, names for lookups, custom fields by their key', () => {
    const shapes = fieldShapes('deals');
    const f = (k: string) => shapes.find((s) => s.key === k)!;
    expect(valueText(deal, f('ownerId'))).toBe('Sam Sales');
    expect(valueText(deal, f('cf1'))).toMatch(/1,200/);
    expect(valueText(deal, f('amount'))).toMatch(/2,50,000/);
    expect(shapeFor('closeDate')).toMatchObject({ label: 'Close date', type: 'date' });
    expect(shapeFor('contactId')).toMatchObject({ label: 'Contact', type: 'lookup' });
  });

  it('finds related records for each related card', () => {
    expect(relatedLines('deals', 'contacts', deal).map((l) => l.text)).toEqual(['Asha']);
    expect(relatedLines('deals', 'quotes', deal).map((l) => l.to)).toEqual(['/quotes/q1']);
    expect(relatedLines('deals', 'tasks', deal).map((l) => l.text)).toEqual(['Call back']);
    expect(relatedLines('products', 'quotes', { id: 'p1' }).length).toBe(1);
  });

  it('reads the history the record keeps, newest first, else when it was made', () => {
    const h = historyOf('deals', { ...deal, stageHistory: [{ stage: 'New', at: '2026-12-01' }, { stage: 'Won', at: '2026-12-05', by: 'Sam' }] });
    expect(h.map((l) => l.text)).toEqual(['Moved to Won', 'Created in New']);
    expect(historyOf('deals', deal).map((l) => l.text)).toEqual(['Deal created']);
  });
});
