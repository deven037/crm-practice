import { describe, expect, it, vi } from 'vitest';
import type { SetupRule } from '../../types';

vi.mock('../../data/store', () => ({ getAllSync: () => [] }));
const { blankDraft, draftOf, eventsFor, layoutsOf, moneyHint, problemsOf, sameRule, sentence, toRule, withKind } = await import('./ruleForm');

const names = { role: (id: string) => id, team: (id: string) => `${id} team`, person: (id: string) => id, field: (k: string) => k };

describe('rule form', () => {
  it('offers only the moments a kind of rule can run at', () => {
    expect(eventsFor('assignment', true)).toEqual(['create']);
    expect(eventsFor('duplicate', true)).toEqual(['create', 'save']);
    expect(eventsFor('stage', true)).toEqual(['stage-enter', 'stage-leave']);
    expect(eventsFor('approval', false)).toEqual(['delete']);
  });

  it('starts a rule for a layout with that layout ticked', () => {
    const d = blankDraft('deals', 3, 'Home loan');
    expect(d.scope).toBe('some');
    expect(d.layouts).toEqual(['Home loan']);
    expect(blankDraft('deals', 3).scope).toBe('all');
  });

  it('lists what is missing before a rule can be saved', () => {
    const empty = blankDraft('deals', 0);
    expect(problemsOf(empty, ['Default']).map((p) => p.key)).toEqual(['name', 'kind']);
    const v = { ...withKind({ ...empty, name: 'Big deals', scope: 'some' as const, layouts: ['Gone'] }, 'validation', true, ['Won']), conditions: [{ field: 'Amount', op: 'is over' as const, value: '' }] };
    expect(problemsOf(v, ['Default']).map((p) => p.key)).toEqual(['layouts', 'cond0', 'message']);
  });

  it('keeps layouts only when the rule is limited to some, and drops an empty formula', () => {
    const d = { ...withKind({ ...blankDraft('deals', 0, 'Default'), name: ' X ' }, 'validation', true, []), formula: ' ' };
    expect(toRule(d).layouts).toEqual(['Default']);
    expect(toRule(d).name).toBe('X');
    expect(toRule(d).formula).toBeUndefined();
    expect(toRule({ ...d, scope: 'all' }).layouts).toEqual([]);
  });

  it('says the rule in plain words, with the layouts', () => {
    const d = { ...withKind({ ...blankDraft('deals', 0, 'Default'), name: 'X' }, 'validation', true, []) };
    d.then = { block: { message: 'Add a next step.' } };
    const text = sentence(d, names).map((w) => w.t).join('');
    expect(text).toBe('When a deal is saved on the Default layout, block the save and show “Add a next step.”');
  });

  it('reads amounts typed in words or digits', () => {
    expect(moneyHint('5000000')).toBe('₹50 L');
    expect(moneyHint('50 lakh')).toBe('₹50,00,000');
    expect(moneyHint('abc')).toBe('');
  });

  it('counts records per layout, older records counting as the default', () => {
    const layouts = [{ id: 'a', module: 'deals', name: 'Default', isDefault: true }, { id: 'b', module: 'deals', name: 'Home loan', isDefault: false }] as never;
    expect(layoutsOf('deals', layouts, [{}, { layoutName: 'Home loan' }, { layoutName: null }])).toEqual([{ name: 'Default', count: 2 }, { name: 'Home loan', count: 1 }]);
  });

  it('treats an older rule without layouts as the same rule', () => {
    const r = { id: 'r', kind: 'validation', module: 'deals', name: 'X', active: true, order: 0, when: { event: 'save' }, conditions: [], then: {} } as SetupRule;
    expect(sameRule(r, { ...r, layouts: [], description: '' })).toBe(true);
    expect(sameRule(r, { ...r, layouts: ['Default'] })).toBe(false);
    expect(draftOf({ ...r, layouts: ['Default'] }).scope).toBe('some');
  });
});
