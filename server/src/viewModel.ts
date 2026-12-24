/**
 * Saved views (Phase 4, design/v3/saved-views.html). A view is a named way of looking at one module's list:
 * which layouts, which conditions, which columns, the order, totals and who may pick it.
 * Views are worked out in the browser from the records each person may already see, so a view never shows
 * more than its viewer's role allows. Here we keep them, check them and decide who may pick, change or share each.
 * The browser side is src/pages/views/viewLogic.ts; keep the two in step.
 */
import { type ModuleIn, isIn, isOwnKey } from './modules.js';
import { inModules } from './moduleParam.js';
import { z } from 'zod';
import { store } from './db.js';
import { roleIdOf } from './layoutModel.js';
import { OrgUnit, RoleDef, SavedView, SavedViewBody, User, ViewPrefs } from './types.js';

export type ViewModule = ModuleIn<'views'>;

/** Decision 6: 30 personal views per person per module, 50 shared views per module. */
export const VIEW_LIMITS = { personal: 30, shared: 50, conds: 20, cols: 20, totals: 10, layouts: 20 };

export const VIEW_OPS = [
  'has', 'is', 'starts', 'empty', 'filled', // text
  'in', 'nin', // pick (and empty / filled)
  'me', 'team', // person (and in / empty)
  'gte', 'gt', 'lte', 'lt', 'eq', 'btw', // number and money
  'last', 'older', 'next', 'month', 'quarter', 'before', 'after', // date
] as const;

/** The standard views every module has (built in the browser). They can be copied and hidden from roles, not changed. */
const STANDARD_VIEW_IDS: Record<ViewModule, string[]> = {
  leads: ['std-leads-all', 'std-leads-mine', 'std-leads-new'],
  contacts: ['std-contacts-all', 'std-contacts-new'],
  accounts: ['std-accounts-all', 'std-accounts-mine'],
  deals: ['std-deals-all', 'std-deals-mine', 'std-deals-month'],
  products: ['std-products-all', 'std-products-sale'],
  tickets: ['std-tickets-all', 'std-tickets-mine', 'std-tickets-open'],
  quotes: ['std-quotes-all', 'std-quotes-soon'],
  campaigns: ['std-campaigns-all', 'std-campaigns-active'],
  tasks: ['std-tasks-all', 'std-tasks-mine', 'std-tasks-open'],
  activities: ['std-activities-all', 'std-activities-week'],
};
/** A module the bank made has All, Mine and New this month. */
export const standardViewIds = (mod: string): string[] => (isOwnKey(mod) ? ['all', 'mine', 'new'].map((k) => `std-${mod}-${k}`) : STANDARD_VIEW_IDS[mod as ViewModule] ?? []);
export const standardModule = (id: string): ViewModule | null => {
  const own = /^std-(x_[a-z0-9-]+)-(?:all|mine|new)$/.exec(id)?.[1];
  if (own) return isIn('views', own) ? own : null;
  return (Object.entries(STANDARD_VIEW_IDS).find(([, ids]) => ids.includes(id))?.[0] ?? null) as ViewModule | null;
};
export const isStandard = (id: string) => standardModule(id) !== null;

const key = z.string().trim().max(120);
const sortSchema = z.object({ f: key.default(''), dir: z.enum(['asc', 'desc']).default('asc') });

export const viewBodySchema = z.object({
  mod: inModules('views'),
  name: z.string().trim().min(1, 'Give the view a name.').max(60),
  desc: z.string().trim().max(200).default(''),
  layouts: z.array(z.string().trim().min(1).max(120)).max(VIEW_LIMITS.layouts).default([]),
  show: z.enum(['page', 'table', 'board']).default('page'),
  group: key.default(''),
  logic: z.enum(['all', 'any', 'custom']).default('all'),
  custom: z.string().trim().max(200).default(''),
  conds: z.array(z.object({
    f: key.min(1),
    op: z.enum(VIEW_OPS),
    v: z.union([z.string().max(200), z.array(z.string().max(200)).max(50)]).default(''),
  })).max(VIEW_LIMITS.conds).default([]),
  cols: z.array(key.min(1)).max(VIEW_LIMITS.cols).default([]),
  sort: sortSchema.default({ f: '', dir: 'desc' }),
  then: sortSchema.default({ f: '', dir: 'asc' }),
  totals: z.array(key.min(1)).max(VIEW_LIMITS.totals).default([]),
  share: z.object({
    mode: z.enum(['me', 'some', 'all']).default('me'),
    roles: z.array(key.min(1)).max(60).default([]),
    branches: z.array(key.min(1)).max(200).default([]),
    /** The view opens first for the people it is shared with (they can still pick their own default). */
    isDefault: z.boolean().default(false),
  }).default({ mode: 'me', roles: [], branches: [], isDefault: false }),
});

/* ---------- custom logic: "1 AND (2 OR 3)" ---------- */

/** Reads a custom logic line against n conditions. Returns the problem in plain words, or null when it reads. */
export function logicProblem(text: string, n: number): string | null {
  const toks = text.toUpperCase().match(/\d+|AND|OR|NOT|\(|\)|\S/g) ?? [];
  if (!toks.length) return 'Write how the conditions combine, for example 1 AND (2 OR 3).';
  let i = 0;
  const fail = (m: string) => { throw new Error(m); };
  const atom = (): void => {
    const t = toks[i];
    if (t === undefined) fail('The logic ends too early.');
    if (t === 'NOT') { i++; atom(); return; }
    if (t === '(') { i++; or(); if (toks[i] !== ')') fail('A bracket is not closed.'); i++; return; }
    if (/^\d+$/.test(t)) { const k = Number(t); if (k < 1 || k > n) fail(`There is no condition ${k}.`); i++; return; }
    fail(`“${t}” is not expected here.`);
  };
  const and = () => { atom(); while (toks[i] === 'AND') { i++; atom(); } };
  const or = () => { and(); while (toks[i] === 'OR') { i++; and(); } };
  try {
    or();
    if (i < toks.length) fail(toks[i] === ')' ? 'There is a closing bracket with no opening one.' : `“${toks[i]}” is not expected here. Join conditions with AND or OR.`);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/* ---------- people ---------- */

/** Admins, people who run a region, branch or team, and roles named as managers may share views with roles and branches. */
export function isManager(user: Pick<User, 'id' | 'role' | 'roleId'>): boolean {
  if (user.role === 'admin') return true;
  if (user.role === 'viewer') return false;
  if ((store.orgUnits.all() as OrgUnit[]).some((u) => u.managerId === user.id)) return true;
  const role = store.roleDefs.get(roleIdOf(user)) as RoleDef | undefined;
  return !!role && /manager|head|lead/i.test(role.name);
}

/** Whether a view shows in this person's list (admins see every view). */
export function viewVisible(v: SavedView, u: User): boolean {
  if (u.role === 'admin' || v.ownerId === u.id) return true;
  if (v.share.mode === 'all') return true;
  if (v.share.mode !== 'some') return false;
  return v.share.roles.includes(roleIdOf(u)) && (!v.share.branches.length || (!!u.branchId && v.share.branches.includes(u.branchId)));
}

export const prefsId = (userId: string) => `user-${userId}`;
export const BANK_PREFS_ID = 'bank';
export function prefsOf(userId: string): ViewPrefs {
  return (store.viewPrefs.get(prefsId(userId)) as ViewPrefs | undefined) ?? { id: prefsId(userId), defaults: {}, used: {}, stdHidden: {} };
}
export function bankPrefs(): ViewPrefs {
  return (store.viewPrefs.get(BANK_PREFS_ID) as ViewPrefs | undefined) ?? { id: BANK_PREFS_ID, defaults: {}, used: {}, stdHidden: {} };
}
export function savePrefs(p: ViewPrefs) {
  if (store.viewPrefs.get(p.id)) store.viewPrefs.replace(p.id, p);
  else store.viewPrefs.create(p);
  return p;
}

/** What is wrong with a view before it is saved, in plain words (the first problem blocks the save). */
export function viewProblems(b: SavedViewBody, selfId: string | null, owner: User): string[] {
  const p: string[] = [];
  const lower = b.name.trim().toLowerCase();
  const clash = (store.savedViews.all() as SavedView[]).find((v) => v.id !== selfId && v.mod === b.mod && v.ownerId === owner.id && v.name.trim().toLowerCase() === lower);
  if (clash) p.push(`You already have a view called “${clash.name}” in this module.`);
  b.conds.forEach((c, i) => {
    const none = ['empty', 'filled', 'me', 'team', 'month', 'quarter'].includes(c.op);
    const empty = Array.isArray(c.v) ? !c.v.length : !String(c.v).trim();
    if (!none && empty) p.push(`Condition ${i + 1} needs a value.`);
    if (c.op === 'btw' && (!Array.isArray(c.v) || c.v.length !== 2 || c.v.some((x) => !String(x).trim()))) p.push(`Condition ${i + 1} needs both ends of the range.`);
  });
  if (b.logic === 'custom') {
    const why = logicProblem(b.custom, b.conds.length);
    if (why) p.push(`Logic: ${why}`);
  }
  if (b.show === 'table' && !b.cols.length) p.push('Pick at least one column.');
  if (b.share.mode === 'some' && !b.share.roles.length) p.push('Pick at least one role to share with.');
  if (b.share.mode !== 'me' && !isManager(owner)) p.push('Your role can share views only with yourself.');
  if (b.share.mode === 'all' && owner.role !== 'admin') p.push('Only admins can share a view with the whole bank.');
  if (b.share.isDefault && b.share.mode === 'me') p.push('Only a shared view can be the default for others.');
  return p;
}

/** Decision 6: room for one more view of this kind? Returns the message when there is none. */
export function limitProblem(b: SavedViewBody, ownerId: string, selfId: string | null): string | null {
  const views = (store.savedViews.all() as SavedView[]).filter((v) => v.mod === b.mod && v.id !== selfId);
  if (b.share.mode === 'me') {
    const n = views.filter((v) => v.ownerId === ownerId && v.share.mode === 'me').length;
    if (n >= VIEW_LIMITS.personal) return `You have ${VIEW_LIMITS.personal} views of your own here, the most allowed. Delete one first.`;
  } else if (views.filter((v) => v.share.mode !== 'me').length >= VIEW_LIMITS.shared) {
    return `This module has ${VIEW_LIMITS.shared} shared views, the most allowed. Delete one first or keep this one to yourself.`;
  }
  return null;
}
