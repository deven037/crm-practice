import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALWAYS_NEEDED, type Area, CRM_MODULES, isIn, LINK_FIELDS, moduleOf, modulesIn, oneOf, oneTitle, STAGE_FIELDS } from './modules';

const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('the shared module list', () => {
  it('is the same file in the app and the server', () => {
    expect(text('../server/src/modules.ts')).toBe(text('./modules.ts'));
  });

  it('lists modules in each place, in the order people know', () => {
    const at = (a: Area) => modulesIn(a).join(' ');
    expect(at('fields')).toBe('leads contacts accounts deals products tickets campaigns quotes');
    expect(at('guard')).toBe('leads contacts accounts deals products tickets campaigns quotes tasks meetings');
    expect(at('views')).toBe('leads contacts accounts deals products tickets quotes campaigns tasks activities');
    expect(at('documents')).toBe('leads contacts accounts deals tickets quotes products campaigns');
    expect(at('notes')).toBe('leads contacts accounts deals quotes products campaigns');
    expect(at('studio')).toBe('leads contacts accounts deals tickets campaigns products quotes');
    expect(at('search')).toBe('leads contacts accounts deals tickets quotes products campaigns meetings tasks');
    expect(at('map')).toBe('leads contacts accounts deals quotes products campaigns tickets');
    expect(at('import')).toBe('leads contacts accounts deals products tickets');
    expect(at('lists')).toBe('leads deals campaigns activities tickets products quotes accounts tasks');
    expect(at('about')).toBe('deals contacts accounts leads');
    expect(at('layoutRule')).toBe('leads contacts accounts products campaigns');
  });

  it('gives no two modules the same position in a place', () => {
    const areas = new Set(CRM_MODULES.flatMap((m) => Object.keys(m.at)));
    for (const a of areas) {
      const spots = CRM_MODULES.map((m) => (m.at as Partial<Record<string, number>>)[a]).filter((n) => n !== undefined);
      expect(new Set(spots).size, a).toBe(spots.length);
    }
    expect(new Set(CRM_MODULES.map((m) => m.key)).size).toBe(CRM_MODULES.length);
    expect(new Set(CRM_MODULES.map((m) => m.path)).size).toBe(CRM_MODULES.length);
  });

  it('answers for names that are not modules', () => {
    expect(moduleOf('users')).toBeUndefined();
    expect(moduleOf(null)).toBeUndefined();
    expect(isIn('notes', 'tickets')).toBe(false);
    expect(isIn('notes', 'nothing')).toBe(false);
    expect(oneOf('activities')).toBe('activity');
    expect(oneOf('users')).toBe('user');
    expect(oneTitle('quotes')).toBe('Quote');
  });

  it('works out links, stages and needed fields', () => {
    expect(LINK_FIELDS).toEqual({ accountId: 'accounts', contactId: 'contacts', dealId: 'deals', productId: 'products', campaignId: 'campaigns' });
    expect(STAGE_FIELDS).toEqual({ deals: 'stage', leads: 'status', tickets: 'status', quotes: 'status', campaigns: 'status' });
    expect(ALWAYS_NEEDED.tickets).toEqual(['subject']);
    expect(ALWAYS_NEEDED.quotes).toEqual([]);
  });
});
