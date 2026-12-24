import { afterEach, describe, expect, it, vi } from 'vitest';
import { fullConfig, moduleDefs, type OwnModule, setModuleDefs } from '../../ownModule';
import { standardViews } from '../views/viewLogic';
import { isOpen, plural, quickFilter, type OwnRecord } from './ownLogic';

vi.mock('../../data/store', () => ({ getAllSync: () => [] }));

const m: OwnModule = {
  id: 'x_lockers', own: true, name: 'Lockers', one: 'Locker', group: 'Service', order: 3, hidden: false, icon: 'key', color: '#0f97a8', by: 'number', label: 'Locker number', format: 'LK-0000',
  stages: [{ name: 'Requested', kind: 'open', who: '', need: '' }, { name: 'In use', kind: 'good', who: '', need: '' }], fields: {}, cfg: { ...fullConfig(), owner: 'team' }, createdAt: '',
};
const r = (id: string, stage: string, ownerId: string | null): OwnRecord => ({ id, module: m.id, name: id, stage, ownerId, createdAt: '2026-12-23T00:00:00.000Z', customFields: {} });
const rows = [r('LK-0001', 'Requested', 'u1'), r('LK-0002', 'In use', null)];

describe('pages of a module the bank made', () => {
  const before = moduleDefs;
  const was = before();
  afterEach(() => setModuleDefs(() => was));

  it('filters by words, owner, the team queue and stage', () => {
    const ids = (q: string, owner = '', stage = '') => quickFilter(m, rows, q, owner, stage).map((x) => x.id);
    expect(ids('')).toEqual(['LK-0001', 'LK-0002']);
    expect(ids('0002')).toEqual(['LK-0002']);
    expect(ids('', 'u1')).toEqual(['LK-0001']);
    expect(ids('', '~none')).toEqual(['LK-0002']);
    expect(ids('', '', 'In use')).toEqual(['LK-0002']);
    expect(rows.map((x) => isOpen(m, x))).toEqual([true, false]);
    expect([plural(m, 1), plural(m, 2)]).toEqual(['1 locker', '2 lockers']);
  });

  it('gives it standard views, and renamed built-in modules say their new name', () => {
    expect(standardViews('leads').map((v) => v.name)).toEqual(['All leads', 'My leads', 'New this week']);
    setModuleDefs(() => [m, { id: 'leads', own: false, name: 'Enquiries', one: 'Enquiry', group: 'Customers', order: 1, hidden: false }]);
    expect(standardViews('x_lockers').map((v) => v.name)).toEqual(['All lockers', 'My lockers', 'New this week']);
    expect(standardViews('leads').map((v) => [v.name, v.desc])).toEqual([['All enquiries', 'Every enquiry you can open.'], ['My enquiries', 'Enquiries you own.'], ['New this week', 'Enquiries made in the last 7 days.']]);
  });
});
