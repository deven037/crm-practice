import { describe, expect, it, vi } from 'vitest';

vi.mock('../data/store', () => ({
  getAllSync: (key: string) => key === 'statusCodeSets'
    ? [{ id: 'list-seg', module: 'accounts', field: 'segment', name: 'Segment', options: ['Retail', 'SME'], isSystem: false }]
    : key === 'contacts' ? [{ id: 'c2', name: 'Zara' }, { id: 'c1', name: 'Aarav' }] : [],
}));

const { choicesOf, customText, isComputed, lookupChoices, lookupLink } = await import('./customFieldValue');

describe('custom field values as people read them', () => {
  it('takes choices from the shared Setup list, else the field’s own', () => {
    expect(choicesOf({ listId: 'list-seg', options: ['x'] })).toEqual(['Retail', 'SME']);
    expect(choicesOf({ options: ['A', 'B'] })).toEqual(['A', 'B']);
  });

  it('lists lookup records by name and links them', () => {
    expect(lookupChoices({ target: 'contacts' })).toEqual([{ value: 'c1', label: 'Aarav' }, { value: 'c2', label: 'Zara' }]);
    expect(lookupLink({ target: 'contacts' }, 'c1')).toBe('/contacts/c1');
    expect(lookupLink({ target: undefined }, 'c1')).toBeNull();
  });

  it('formats each kind', () => {
    expect(customText({ type: 'currency' }, 1200000)).toBe('₹12,00,000'); // the bank's currency; rupees until a profile is loaded
    expect(customText({ type: 'multi' }, ['Savings', 'Current'])).toBe('Savings, Current');
    expect(customText({ type: 'checkbox' }, true)).toBe('Yes');
    expect(customText({ type: 'checkbox' }, false)).toBe('No');
    expect(customText({ type: 'formula' }, 300000)).toBe('3,00,000'); // the bank's grouping
    expect(customText({ type: 'lookup', target: 'contacts' }, 'c2')).toBe('Zara');
    expect(customText({ type: 'text' }, '')).toBe('');
    expect(isComputed({ type: 'auto' })).toBe(true);
    expect(isComputed({ type: 'text' })).toBe(false);
  });
});
