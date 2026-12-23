import { describe, expect, it } from 'vitest';
import type { RoleDef, SetupSnapshot } from '../../types';
import type { OwnModule } from '../../ownModule';
import { allModuleDefs } from '../../ownModule';
import { blankField, bringBack, builderProblems, choicesFrom, linkTargets, moveModule, nameProblem, openBuilder, preset, renameModule, saveBuilder, setKind, setLevel, startAccess, startBuilder, withoutModule } from './builderLogic';

const role = (id: string, name: string, baseRole: RoleDef['baseRole']): RoleDef => ({ id, name, description: '', isSystem: false, baseRole });
const settings = (): SetupSnapshot => ({ modules: [], statusCodeSets: [], customFieldDefs: [], recordTypes: [], orgUnits: [], setupRules: [], roleDefs: [role('role-admin', 'Admin', 'admin'), role('r-bm', 'Branch manager', 'rep'), role('r-ro', 'Officer', 'rep'), role('role-viewer', 'Viewer', 'viewer')] });
const order = (s: SetupSnapshot, g: string) => allModuleDefs(s.modules!).filter((d) => d.group === g).map((d) => d.id);

describe('Setup › Modules', () => {
  it('saves a ready-made start as a module with fields, a stage list and access', () => {
    const s = settings(), b = startBuilder('locker', s);
    expect(builderProblems(b, s)).toEqual([]);
    b.m = { ...b.m, cfg: { ...b.m.cfg, sum: b.fields[1].def.key, calendar: b.fields[2].def.key }, stages: b.m.stages.map((x, i) => (i === 2 ? { ...x, need: b.fields[3].def.key } : x)) };
    const { id, settings: next } = saveBuilder(b, s, [], '2026-12-23T00:00:00.000Z');
    const m = next.modules![0] as OwnModule;
    expect(id).toBe('x_lockers');
    expect(next.customFieldDefs.map((f) => f.key)).toEqual(['size', 'yearly_rent', 'rent_due_on', 'nominee', 'joint_holders', 'contact']);
    expect([m.cfg.sum, m.cfg.calendar, m.stages[2].need]).toEqual(['yearly_rent', 'rent_due_on', 'nominee']);
    expect(next.statusCodeSets[0]).toMatchObject({ id: 'status-x_lockers-stage', module: id, field: 'stage', options: ['Requested', 'Agreement signed', 'In use', 'Surrendered'], meanings: { 'In use': 'won', Surrendered: 'closed' } });
    expect(m.fields.contact.onDelete).toBe('block');
    expect(next.roleDefs.map((r) => r.scopes![id].view)).toEqual(['all', 'branch', 'own', 'none']);
    expect(m.order).toBe(3);
    // Opening and saving it again changes nothing.
    expect(saveBuilder(openBuilder(id, next)!, next, [id]).settings).toEqual(next);
  });

  it('takes a module out with all its parts, and brings them back', () => {
    const s = settings();
    const { id, settings: live } = saveBuilder(startBuilder('loan', s), s, []);
    const gone = withoutModule(live, id);
    expect([gone.modules!.length, gone.customFieldDefs.length, gone.statusCodeSets.length]).toEqual([0, 0, 0]);
    expect(gone.roleDefs[0].scopes).toEqual({});
    expect(bringBack(gone, live, id)).toEqual(live);
  });

  it('moves, renames and refuses names already in use', () => {
    const s = settings();
    s.modules = moveModule([], 'deals', 1);
    expect(order(s, 'Sales')).toEqual(['quotes', 'deals', 'products', 'campaigns']);
    expect(moveModule([], 'leads', -1)).toEqual([]);
    s.modules = renameModule([], 'leads', { name: 'Enquiries', one: 'Enquiry', group: 'Service' });
    expect(order(s, 'Service')).toEqual(['tasks', 'tickets', 'leads']);
    expect(nameProblem(s.modules, 'deals', 'Enquiry', 'Deals')).toBe('Enquiries already uses this name.');
    expect(nameProblem(s.modules, 'deals', 'Loan', 'Loans')).toBeNull();
  });

  it('keeps the choices, kinds and levels sound', () => {
    expect(choicesFrom('Small, Large, , Small')).toEqual(['Small', 'Large']);
    const f = setKind({ ...blankField('Kind', 'dropdown', { def: 'A' }, { required: true }) }, 'checkbox');
    expect([f.def.type, f.def.required, f.def.options, f.meta.def]).toEqual(['checkbox', false, undefined, undefined]);
    const a = startAccess(role('r', 'Officer', 'rep'));
    expect(setLevel(a, 'edit', 'all').view).toBe('all');
    expect(setLevel(a, 'view', 'none')).toEqual({ view: 'none', create: 'none', edit: 'none', delete: 'none', export: 'none' });
  });

  it('offers quick starts that keep the owner, and links to each module once', () => {
    const s = settings(), b = startBuilder('locker', s);
    const c = preset({ ...b.m.cfg, owner: 'team', branch: false }, 'simple');
    expect([c.modes.board, c.form, c.owner, c.branch]).toEqual([false, 'panel', 'team', false]);
    expect(preset(c, 'full')).toMatchObject({ owner: 'team', branch: false, form: 'page', toolbox: true });
    expect(linkTargets(s, b).map((d) => d.id)).not.toContain('contacts');
    expect(builderProblems({ ...b, m: { ...b.m, cfg: { ...b.m.cfg, owner: 'none' } } }, s).join()).toMatch(/Nobody owns/);
  });
});
