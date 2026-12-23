/**
 * Who may see and change which records and fields.
 *
 * Roles (Setup › Users & roles) give each module None / Own / Branch / All for view, create,
 * edit, delete and export. Own = records the person owns; Branch = records owned by anyone
 * in the person's branch (someone with no branch gets Own). Records with no owner (products)
 * count as everyone's. Contacts belong to their account's owner.
 *
 * Fields made in Setup can be Edit, Read, Masked or Hidden per role. Masked values show the
 * last four characters only (XXXXXX471M).
 */
import { type ModuleIn, isOwnKey, moduleOf, modulesNow } from './modules.js';
import { ownModule } from './ownModule.js';
import { store } from './db.js';
import { allValues } from './fieldValues.js';
import { formulaName, formulaRefs, parseFormula } from './formula.js';
import { roleIdOf } from './layoutModel.js';
import {
  COMPUTED_FIELD_TYPES,
  CustomFieldDef,
  FieldAccess,
  ModuleScopes,
  Role,
  RoleDef,
  ScopeAction,
  ScopeLevel,
  User,
} from './types.js';

/** A module whose records are guarded. Tasks and meetings follow their owner too. */
export type GuardedModule = ModuleIn<'guard'>;

/** Who is asking: enough to decide access. */
export interface Viewer {
  id: string;
  role: Role;
  roleId: string;
  branchId: string | null;
}

export function viewerOf(user: { id: string; role: Role }): Viewer {
  const u = store.users.get(user.id) as User | undefined;
  return { id: user.id, role: user.role, roleId: roleIdOf(u ?? user), branchId: u?.branchId ?? null };
}

const BASE: Record<Role, ModuleScopes> = {
  admin: { view: 'all', create: 'all', edit: 'all', delete: 'all', export: 'all' },
  // A rep deletes only their own records unless the bank says otherwise (fix batch 3, S9).
  rep: { view: 'all', create: 'all', edit: 'all', delete: 'own', export: 'none' },
  viewer: { view: 'all', create: 'none', edit: 'none', delete: 'none', export: 'none' },
};

const NOTHING: ModuleScopes = { view: 'none', create: 'none', edit: 'none', delete: 'none', export: 'none' };

const ORDER: ScopeLevel[] = ['none', 'own', 'branch', 'all'];
const lower = (a: ScopeLevel, b: ScopeLevel) => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);

/** Rows of the role matrix that are not record modules of their own. Meetings follow Tasks. */
export const SCOPE_ROW: Record<string, string> = { meetings: 'tasks' };

/**
 * The person's level for one module and action. A role can never give more than its sign-in tier
 * allows, and never lets someone change or export what they cannot see (View None with Edit All
 * means no edit: finding S9).
 */
export function levelOf(v: Viewer, module: string, action: ScopeAction): ScopeLevel {
  const row = SCOPE_ROW[module] ?? module;
  const role = store.roleDefs.get(v.roleId) as RoleDef | undefined;
  const base = BASE[role?.baseRole ?? v.role] ?? BASE[v.role];
  // A module the bank made is closed to a role until the bank opens it, and to everyone once it is deleted.
  const own = isOwnKey(module);
  if (own && !ownModule(module)) return 'none';
  const start = own && (role?.baseRole ?? v.role) !== 'admin' ? NOTHING : base;
  const raw = (a: ScopeAction) => role?.scopes?.[row]?.[a] ?? start[a];
  // The tier still decides what is possible at all (e.g. a viewer never edits).
  if (BASE[v.role][action] === 'none') return 'none';
  return action === 'view' ? raw('view') : lower(raw(action), raw('view'));
}

type Rec = { id: string; ownerId?: string | null; accountId?: string | null } & Record<string, unknown>;

/** The owner a record counts as belonging to; undefined = nobody's (everyone's). */
export function ownerOf(module: string, r: Rec): string | null | undefined {
  const owner = moduleOf(module)?.owner;
  if (owner === 'account') return r.accountId ? store.accounts.get(r.accountId)?.ownerId ?? null : null;
  if (owner === 'none') return undefined;
  return (r.ownerId as string | null | undefined) ?? null;
}

export const branchOfUser = (id: string | null | undefined) => (id ? (store.users.get(id) as User | undefined)?.branchId ?? null : null);

/** Modules whose records keep a branch of their own (fix batch 4, W2). Contacts follow their account; tasks and meetings their owner. */
export const keepsBranch = (module: string): boolean => moduleOf(module)?.branch === 'own';
export const branchedModules = (): string[] => modulesNow('guard', true).filter(keepsBranch);

/** The branch a record belongs to: its own when stamped, else its owner's (records made before branches were kept). */
export function branchOfRecord(module: string, r: Rec): string | null {
  if (moduleOf(module)?.branch === 'account') {
    const acc = r.accountId ? (store.accounts.get(String(r.accountId)) as Rec | undefined) : undefined;
    return acc ? branchOfRecord('accounts', acc) : null;
  }
  if (keepsBranch(module) && typeof r.branchId === 'string' && r.branchId) return r.branchId;
  const owner = ownerOf(module, r);
  return owner ? branchOfUser(owner) : null;
}

/** Whether the level lets this person reach this record. */
export function inScope(v: Viewer, module: string, level: ScopeLevel, r: Rec): boolean {
  if (level === 'all') return true;
  if (level === 'none') return false;
  const owner = ownerOf(module, r);
  if (owner === undefined) return true;
  if (owner === v.id) return true;
  // Waiting in a team's queue: everyone who works in the module can see it and take it, in its branch if it has one.
  if (!owner && ownModule(module)?.cfg.owner === 'team') return !r.branchId || r.branchId === v.branchId;
  if (level === 'own' || !v.branchId) return false;
  return branchOfRecord(module, r) === v.branchId;
}

export const can = (v: Viewer, module: string, action: ScopeAction, r: Rec) => inScope(v, module, levelOf(v, module, action), r);

/** The records of a module this person may see. */
export function visible<T extends Rec>(v: Viewer, module: string, rows: T[]): T[] {
  const level = levelOf(v, module, 'view');
  if (level === 'all') return rows;
  return rows.filter((r) => inScope(v, module, level, r));
}

/**
 * An activity is visible when the record it is about is visible to the person. Activities about no
 * record (or about one that has since been deleted) stay visible, as before.
 */
export function activityVisible(v: Viewer, a: { recordModule?: string | null; recordId?: string | null }): boolean {
  if (!a.recordModule || !a.recordId) return true;
  const col = (store as unknown as Record<string, { get?: (id: string) => Rec | undefined }>)[a.recordModule];
  const record = col?.get?.(a.recordId);
  return !record || can(v, a.recordModule, 'view', record);
}

/* ---------- fields ---------- */

export function fieldAccess(v: Viewer, def: CustomFieldDef): FieldAccess {
  const set = def.access?.[v.roleId];
  if (set) return set === 'edit' && v.role === 'viewer' ? 'read' : set;
  return COMPUTED_FIELD_TYPES.includes(def.type) || v.role === 'viewer' ? 'read' : 'edit';
}

export function mask(value: unknown): string {
  // Yes/No and lists cannot be partly shown.
  if (typeof value === 'boolean' || Array.isArray(value)) return 'Hidden';
  const s = String(value ?? '');
  if (!s) return '';
  const keep = s.length > 4 ? 4 : Math.max(0, s.length - 2);
  return 'X'.repeat(Math.max(4, s.length - keep)) + s.slice(s.length - keep);
}

/**
 * A record as this person may see it: hidden fields left out, masked ones masked, and
 * formula and roll-up values worked out (they are never stored).
 */
export function shapeRecord<T extends Rec>(v: Viewer, module: string, r: T): T {
  const defs = (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === module);
  if (!defs.length) return r;
  const computed = defs.some((d) => d.type === 'formula' || d.type === 'rollup') ? allValues(module as never, r) : null;
  const out: Record<string, unknown> = { ...((r.customFields as Record<string, unknown>) ?? {}) };
  const leaks = formulasOnLimitedFields(v, defs);
  for (const d of defs) {
    if (computed && (d.type === 'formula' || d.type === 'rollup')) out[d.key] = computed[d.key] ?? null;
    const a = leaks.get(d.key) ?? fieldAccess(v, d);
    if (a === 'hidden') delete out[d.key];
    else if (a === 'masked' && out[d.key] !== undefined && out[d.key] !== null) out[d.key] = mask(out[d.key]);
  }
  return { ...r, customFields: out };
}

/**
 * Formulas that read a field this person may not see in full: they are limited the same way
 * (hidden or masked), or the hidden value could be worked out from the result. Follows formulas
 * that read other formulas.
 */
export function formulasOnLimitedFields(v: Viewer, defs: CustomFieldDef[]): Map<string, FieldAccess> {
  const out = new Map<string, FieldAccess>();
  const limit = (d: CustomFieldDef): FieldAccess | undefined => {
    const a = out.get(d.key) ?? fieldAccess(v, d);
    return a === 'hidden' || a === 'masked' ? a : undefined;
  };
  const formulas = defs.filter((d) => d.type === 'formula' && d.formula);
  const refsOf = new Map<string, Set<string>>();
  for (const f of formulas) {
    try { refsOf.set(f.key, new Set([...formulaRefs(parseFormula(f.formula!))].map(formulaName))); } catch { refsOf.set(f.key, new Set()); }
  }
  for (let pass = 0; pass <= formulas.length; pass++) {
    let changed = false;
    for (const f of formulas) {
      if (out.get(f.key) === 'hidden') continue;
      const refs = refsOf.get(f.key)!;
      let worst: FieldAccess | undefined;
      for (const d of defs) {
        if (d.key === f.key || (!refs.has(formulaName(d.key)) && !refs.has(formulaName(d.label)))) continue;
        const a = limit(d);
        if (a === 'hidden') { worst = 'hidden'; break; }
        if (a === 'masked') worst = 'masked';
      }
      const own = fieldAccess(v, f);
      if (worst && own !== 'hidden' && out.get(f.key) !== worst) { out.set(f.key, worst); changed = true; }
    }
    if (!changed) break;
  }
  return out;
}

/**
 * Custom field values from a save, keeping only what this person may change: computed kinds
 * are never stored, and Read / Masked / Hidden fields keep their saved value.
 */
export function writableCustomFields(v: Viewer, module: string, incoming: Record<string, unknown> | undefined, existing: Record<string, unknown> | undefined) {
  if (!incoming && !existing) return incoming;
  const defs = (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === module);
  const out: Record<string, unknown> = { ...(incoming ?? existing ?? {}) };
  for (const d of defs) {
    const keepOld = COMPUTED_FIELD_TYPES.includes(d.type) || fieldAccess(v, d) !== 'edit';
    if (!keepOld) continue;
    if (d.type === 'formula' || d.type === 'rollup') delete out[d.key];
    else if (existing && d.key in existing) out[d.key] = existing[d.key];
    else delete out[d.key];
  }
  return out;
}

/** Custom fields this person may search in (not hidden or masked). */
export function searchableDefs(v: Viewer, module: string): CustomFieldDef[] {
  return (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === module && fieldAccess(v, d) !== 'hidden' && fieldAccess(v, d) !== 'masked');
}
