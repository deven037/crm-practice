import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { STAGE_FIELDS, isIn, moduleOf, modulesNow } from './modules';
import { OwnModule, allModuleDefs, builtInSetting, fullConfig, moduleProblems, newModuleKey, numberIn, numbered, opensAs, setModuleDefs, showsAs, simpleConfig, stuckDays, withModules } from './ownModule';

const text = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const lockers = (o: Partial<OwnModule> = {}): OwnModule => ({
  id: 'x_lockers', own: true, name: 'Lockers', one: 'Locker', group: 'Service', order: 5, hidden: false, icon: 'key', color: '#0f97a8',
  by: 'number', label: 'Locker number', format: 'LK-0000', fields: {}, cfg: fullConfig(), createdAt: '2026-12-23T00:00:00.000Z',
  stages: [{ name: 'Requested', kind: 'open', who: '', need: '' }, { name: 'In use', kind: 'good', who: '', need: '' }], ...o,
});
const parts = { fields: [], levels: [], others: [{ name: 'Leads', one: 'lead' }] };
afterEach(() => setModuleDefs(() => []));

describe('own modules', () => {
  it('has the same file on the server', () => expect(text('./ownModule.ts')).toBe(text('../server/src/ownModule.ts')));

  it('joins the shared module list, and leaves with its switches', () => {
    expect(moduleOf('x_lockers')).toBeUndefined();
    const m = lockers();
    setModuleDefs(() => list);
    let list = [m];
    expect(moduleOf('x_lockers')).toMatchObject({ name: 'Lockers', one: 'locker', path: '/m/lockers', stage: 'stage', owner: 'field', branch: 'own' });
    expect(modulesNow('notes').at(-1)).toBe('x_lockers');
    expect((STAGE_FIELDS as Record<string, string>).x_lockers).toBe('stage');
    list = [{ ...m, cfg: { ...m.cfg, notes: false } }];
    expect(isIn('notes', 'x_lockers')).toBe(false);
    list = [{ ...m, hidden: true }];
    expect(modulesNow('search')).not.toContain('x_lockers');
    expect(modulesNow('search', true)).toContain('x_lockers');
  });

  it('renames and hides built-in modules', () => {
    withModules([{ ...builtInSetting('leads')!, name: 'Prospects', one: 'Prospect', hidden: true }], () => {
      expect(moduleOf('leads')).toMatchObject({ name: 'Prospects', one: 'prospect', hidden: true, path: '/leads', stage: 'status' });
      expect(modulesNow('search')).not.toContain('leads');
    });
    expect(moduleOf('leads')!.name).toBe('Leads');
  });

  it('lists every module in menu order', () => {
    const l = allModuleDefs([lockers({ order: 1 })]).filter((d) => d.group === 'Service').map((d) => d.id);
    expect(l).toEqual(['tasks', 'x_lockers', 'tickets']);
  });

  it('gives numbers', () => {
    expect(numbered('LK-0000', 7)).toBe('LK-0007');
    expect(numbered('LK-0000', 12345)).toBe('LK-12345');
    expect(numberIn('LK-0000', 'LK-0042')).toBe(42);
    expect(numberIn('LK-0000', 'Other')).toBe(0);
    expect(newModuleKey('Loan applications', ['x_loan-applications'])).toBe('x_loan-applications-2');
  });

  it('says what is wrong before publishing', () => {
    expect(moduleProblems(lockers(), parts)).toEqual([]);
    expect(moduleProblems(lockers({ name: 'Leads' }), parts)[0]).toMatch(/already uses this name/);
    expect(moduleProblems(lockers({ format: 'LK' }), parts)[0]).toMatch(/three zeros/);
    expect(moduleProblems(lockers({ stages: lockers().stages.slice(0, 1) }), parts)[0]).toMatch(/two stages/);
    const cfg = { ...fullConfig(), owner: 'none' as const };
    expect(moduleProblems(lockers({ cfg }), { ...parts, levels: [{ role: 'r', scopes: { view: 'own' } }] })[0]).toMatch(/Nobody owns/);
    expect(moduleProblems(lockers({ cfg: { ...fullConfig(), links: [{ label: 'Policy', url: 'http://x.y' }] } }), parts)[0]).toMatch(/https/);
    expect(moduleProblems(lockers(), { ...parts, fields: [{ key: 'stage2', label: 'Stage', type: 'text' }] })[0]).toMatch(/same name/);
  });

  it('shows only the ways that are on, and a board only with stages', () => {
    expect(showsAs(lockers())).toEqual(['page', 'table', 'board']);
    expect(showsAs(lockers({ stages: [] }))).toEqual(['page', 'table']);
    expect(opensAs(lockers({ cfg: simpleConfig(fullConfig()) }))).toBe('table');
  });

  it('counts days in a stage', () => {
    const m = lockers({ cfg: { ...fullConfig(), warn: 14 } }), now = Date.parse('2026-12-23T00:00:00Z');
    expect(stuckDays(m, { stage: 'Requested', stageAt: '2026-12-01T00:00:00Z' }, now)).toBe(22);
    expect(stuckDays(m, { stage: 'Requested', stageAt: '2026-12-20T00:00:00Z' }, now)).toBe(0);
    expect(stuckDays(m, { stage: 'In use', stageAt: '2026-01-01T00:00:00Z' }, now)).toBe(0);
  });
});
