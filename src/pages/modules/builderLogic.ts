/**
 * Setup › Modules: the logic behind the Modules page and the builder (design/v3/modules.html). No React and
 * no fetching: tested in builderLogic.test.ts. A module's fields, links, stages and access live in Setup's
 * own settings; the builder edits them together and puts them back in one go.
 */
import type { CustomFieldDef, CustomFieldModule, CustomFieldType, ModuleScopes, RoleDef, ScopeAction, ScopeLevel, SetupSnapshot, StatusCodeSet } from '../../types';
import {
  type ModuleDef, type ModuleSetting, type OwnConfig, type OwnField, type OwnModule, type OwnStage, type StageKind,
  MEANING, OWN_COLORS, OWN_LIMITS, allModuleDefs, builtInSetting, fullConfig, moduleProblems, newModuleKey, simpleConfig,
} from '../../ownModule';
import { isOwnKey, moduleOf } from '../../modules';

/* ---------- the Modules page ---------- */

export const lowFirst = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : '');
export const titled = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The settings with this module's row put in (or replaced). */
export function putModule(defs: readonly ModuleDef[], def: ModuleDef): ModuleDef[] {
  return defs.some((d) => d.id === def.id) ? defs.map((d) => (d.id === def.id ? def : d)) : [...defs, def];
}

/** Moves a module one place up (-1) or down (1) in its group of the side menu. */
export function moveModule(defs: readonly ModuleDef[], id: string, dir: -1 | 1): ModuleDef[] {
  const me = allModuleDefs(defs).find((d) => d.id === id);
  if (!me) return [...defs];
  const group = allModuleDefs(defs).filter((d) => d.group === me.group);
  const at = group.findIndex((d) => d.id === id), to = at + dir;
  if (to < 0 || to >= group.length) return [...defs];
  const next = [...group];
  [next[at], next[to]] = [next[to], next[at]];
  // Two that share a place cannot simply swap: number the whole group again.
  const orders = group.map((d) => d.order);
  const clean = new Set(orders).size === orders.length ? orders : group.map((_, i) => i);
  return next.reduce<ModuleDef[]>((all, d, i) => (d.order === clean[i] ? all : putModule(all, { ...d, order: clean[i] })), [...defs]);
}

/** Why a new name cannot be used, or null. */
export function nameProblem(defs: readonly ModuleDef[], id: string, one: string, name: string): string | null {
  if (!one.trim() || !name.trim()) return 'Fill in both names.';
  const clash = allModuleDefs(defs).filter((d) => d.id !== id).find((d) => [d.name, d.one].some((n) => same(n, one) || same(n, name)));
  return clash ? `${clash.name} already uses this name.` : null;
}

/** The end of its new group, for a module that changes groups. */
export const endOf = (defs: readonly ModuleDef[], group: string, id = '') => Math.max(-1, ...allModuleDefs(defs).filter((d) => d.group === group && d.id !== id).map((d) => d.order)) + 1;

export function renameModule(defs: readonly ModuleDef[], id: string, patch: Pick<ModuleSetting, 'name' | 'one' | 'group'>): ModuleDef[] {
  const d = allModuleDefs(defs).find((x) => x.id === id);
  if (!d) return [...defs];
  return putModule(defs, { ...d, ...patch, order: patch.group === d.group ? d.order : endOf(defs, patch.group, id) } as ModuleDef);
}

/** The settings without a module and everything made for it. */
export function withoutModule(s: SetupSnapshot, id: string): SetupSnapshot {
  const off = <T extends { module: string }>(rows: T[]) => rows.filter((r) => r.module !== id);
  return {
    ...s,
    modules: (s.modules ?? []).filter((m) => m.id !== id),
    statusCodeSets: off(s.statusCodeSets), customFieldDefs: off(s.customFieldDefs), recordTypes: off(s.recordTypes), setupRules: off(s.setupRules),
    roleDefs: s.roleDefs.map((r) => (r.scopes?.[id] ? { ...r, scopes: Object.fromEntries(Object.entries(r.scopes).filter(([k]) => k !== id)) } : r)),
  };
}

/** Puts a deleted module and everything made for it back, as it is live. */
export function bringBack(s: SetupSnapshot, live: SetupSnapshot, id: string): SetupSnapshot {
  const bare = withoutModule(s, id);
  const add = <T extends { module: string }>(rows: T[], from: T[]) => [...rows, ...from.filter((r) => r.module === id)];
  return {
    ...bare,
    modules: [...(bare.modules ?? []), ...(live.modules ?? []).filter((m) => m.id === id)],
    statusCodeSets: add(bare.statusCodeSets, live.statusCodeSets), customFieldDefs: add(bare.customFieldDefs, live.customFieldDefs),
    recordTypes: add(bare.recordTypes, live.recordTypes), setupRules: add(bare.setupRules, live.setupRules),
    roleDefs: bare.roleDefs.map((r) => {
      const was = live.roleDefs.find((x) => x.id === r.id)?.scopes?.[id];
      return was ? { ...r, scopes: { ...r.scopes, [id]: was } } : r;
    }),
  };
}

/** Fields of other modules that point at this one: they stop it being deleted. */
export const pointedAtBy = (s: SetupSnapshot, id: string) => s.customFieldDefs.filter((f) => f.module !== id && (f.target === id || f.rollup?.module === id));

/* ---------- the builder's working copy ---------- */

/** The kinds the builder offers. Others are made in Setup › Modules & fields and shown here as they are. */
export type BuilderKind = 'text' | 'long' | 'number' | 'currency' | 'date' | 'dropdown' | 'checkbox';
export const BUILDER_KINDS: [BuilderKind, string][] = [
  ['text', 'Text'], ['long', 'Long text'], ['number', 'Number'], ['currency', 'Money'], ['date', 'Date'], ['dropdown', 'Dropdown'], ['checkbox', 'Yes or no'],
];

export interface BField { def: CustomFieldDef; meta: OwnField; /** What is typed in the choices box, kept as typed. */ raw?: string }
export interface Builder {
  m: OwnModule;
  fields: BField[];
  links: BField[];
  /** Per role id. */
  access: Record<string, ModuleScopes>;
  /** Which start it came from, for a new one. */
  start: string;
}

export const isLink = (f: BField) => f.def.type === 'lookup' && f.def.target !== 'users';
export const isMoney = (t: string) => t === 'currency' || t === 'number';
export const kindOfField = (f: BField): BuilderKind | null => (f.def.type === 'text' && f.meta.long ? 'long' : BUILDER_KINDS.some(([k]) => k === f.def.type) ? (f.def.type as BuilderKind) : null);

let seq = 0;
/** A field not saved yet: its key is made from its name when the module is saved. */
export const TEMP = 'new__';
export function blankField(label = '', kind: BuilderKind = 'text', meta: OwnField = {}, more: Partial<CustomFieldDef> = {}): BField {
  const n = ++seq;
  return {
    def: { id: `${TEMP}${n}`, module: '' as CustomFieldModule, key: `${TEMP}${n}`, label, type: (kind === 'long' ? 'text' : kind) as CustomFieldType, required: false, createdAt: '', ...(kind === 'dropdown' ? { options: [] } : {}), ...more },
    meta: { list: true, ...(kind === 'long' ? { long: true } : {}), ...meta },
  };
}
export const blankLink = (target: string, required = false, onDelete: 'block' | 'clear' = 'clear'): BField => ({
  ...blankField(titled(moduleOf(target)?.one ?? 'Record'), 'text', { onDelete, list: true }, { type: 'lookup', target: target as CustomFieldDef['target'], required }),
});

export function setKind(f: BField, kind: BuilderKind): BField {
  const { options, listId, rules, ...def } = f.def;
  const { long: _long, def: _def, ...meta } = f.meta;
  return {
    ...f, raw: undefined,
    def: { ...def, type: (kind === 'long' ? 'text' : kind) as CustomFieldType, required: kind === 'checkbox' ? false : def.required, ...(kind === 'dropdown' ? { options: options ?? [], ...(listId ? { listId } : {}) } : {}), ...(kind === 'text' && rules ? { rules } : {}) },
    meta: { ...meta, ...(kind === 'long' ? { long: true } : {}), ...(kind === 'checkbox' ? { uniq: undefined } : {}) },
  };
}
export const choicesFrom = (text: string) => [...new Set(text.split(',').map((x) => x.trim()).filter(Boolean))];

/* ---------- who can use it ---------- */

const five = (view: ScopeLevel, create: ScopeLevel, edit: ScopeLevel, del: ScopeLevel, exp: ScopeLevel): ModuleScopes => ({ view, create, edit, delete: del, export: exp });
export const tierOf = (r: RoleDef) => r.baseRole ?? (r.id === 'role-admin' ? 'admin' : r.id === 'role-viewer' ? 'viewer' : 'rep');
/** Admins everything; managers their branch; officers their own; read-only roles nothing until the admin says so. */
export function startAccess(r: RoleDef): ModuleScopes {
  const tier = tierOf(r);
  if (tier === 'admin') return five('all', 'all', 'all', 'all', 'all');
  if (tier === 'viewer') return five('none', 'none', 'none', 'none', 'none');
  return /manager|head|lead/i.test(r.name) ? five('branch', 'branch', 'branch', 'none', 'branch') : five('own', 'own', 'own', 'none', 'none');
}
const ORDER: ScopeLevel[] = ['none', 'own', 'branch', 'all'];
/** One cell of the grid. Nobody does more than they can see, so a lower View brings the others down with it. */
export function setLevel(a: ModuleScopes, action: ScopeAction, level: ScopeLevel): ModuleScopes {
  const next = { ...a, [action]: level };
  const cap = ORDER.indexOf(next.view);
  if (action !== 'view' && ORDER.indexOf(level) > cap) next.view = level;
  if (action === 'view') for (const k of ['create', 'edit', 'delete', 'export'] as const) if (ORDER.indexOf(next[k]) > cap) next[k] = level;
  return next;
}

/* ---------- where a new module starts ---------- */

interface Start { id: string; name: string; text: string; icon: string; make: () => { m: Partial<OwnModule>; fields: BField[]; links: BField[] } }
const stages = (...list: [string, StageKind][]): OwnStage[] => list.map(([name, kind]) => ({ name, kind, who: '', need: '' }));
export const STARTS: Start[] = [
  { id: 'blank', name: 'Start empty', text: 'You add everything', icon: 'plus', make: () => ({ m: { by: 'name', label: 'Name', icon: 'box', color: OWN_COLORS[0], group: 'Customers' }, fields: [], links: [] }) },
  {
    id: 'locker', name: 'Locker', text: 'Rent, keys, nominee', icon: 'key',
    make: () => ({
      m: { name: 'Lockers', one: 'Locker', label: 'Locker number', format: 'LK-0000', icon: 'key', color: OWN_COLORS[4], group: 'Service', stages: stages(['Requested', 'open'], ['Agreement signed', 'open'], ['In use', 'good'], ['Surrendered', 'bad']) },
      fields: [
        blankField('Size', 'dropdown', {}, { options: ['Small', 'Medium', 'Large'], required: true }), blankField('Yearly rent', 'currency', {}, { required: true }),
        blankField('Rent due on', 'date'), blankField('Nominee', 'text', { list: false }), blankField('Joint holders', 'checkbox', { list: false }),
      ],
      links: [blankLink('contacts', true, 'block')],
    }),
  },
  {
    id: 'collateral', name: 'Collateral', text: 'Security for a loan', icon: 'shield',
    make: () => ({
      m: { name: 'Collateral items', one: 'Collateral', label: 'Collateral number', format: 'COL-0000', icon: 'shield', color: OWN_COLORS[3], group: 'Sales', stages: stages(['Submitted', 'open'], ['Valued', 'open'], ['Accepted', 'good'], ['Released', 'bad']) },
      fields: [
        blankField('Type', 'dropdown', {}, { options: ['Property', 'Vehicle', 'Gold', 'Fixed deposit'], required: true }), blankField('Value', 'currency', {}, { required: true }),
        blankField('Valued on', 'date'), blankField('Valuer', 'text', { list: false }), blankField('Description', 'long', { list: false }),
      ],
      links: [blankLink('deals', true, 'block'), blankLink('contacts')],
    }),
  },
  {
    id: 'loan', name: 'Loan application', text: 'From form to sanction', icon: 'file',
    make: () => ({
      m: { name: 'Loan applications', one: 'Loan application', label: 'Application number', format: 'LA-0000', icon: 'file', color: OWN_COLORS[2], group: 'Sales', stages: stages(['Received', 'open'], ['Documents checked', 'open'], ['Credit review', 'open'], ['Sanctioned', 'good'], ['Declined', 'bad']) },
      fields: [
        blankField('Loan type', 'dropdown', {}, { options: ['Home loan', 'Car loan', 'Gold loan', 'Personal loan'], required: true }), blankField('Amount asked', 'currency', {}, { required: true }),
        blankField('Months to repay', 'number'), blankField('Received on', 'date'),
      ],
      links: [blankLink('contacts', true, 'block')],
    }),
  },
];

export function startBuilder(start: string, s: SetupSnapshot): Builder {
  const { m, fields, links } = (STARTS.find((x) => x.id === start) ?? STARTS[0]).make();
  const def: OwnModule = {
    id: '', own: true, name: '', one: '', group: 'Customers', order: 0, hidden: false, icon: 'box', color: OWN_COLORS[0],
    by: 'number', label: '', format: '', stages: [], fields: {}, cfg: fullConfig(), createdAt: '', ...m,
  };
  return { m: def, fields, links, access: Object.fromEntries(s.roleDefs.map((r) => [r.id, startAccess(r)])), start };
}

/** The builder's copy of a module that is already in the settings. */
export function openBuilder(id: string, s: SetupSnapshot): Builder | null {
  const m = (s.modules ?? []).find((x): x is OwnModule => x.own && x.id === id);
  if (!m) return null;
  const all = s.customFieldDefs.filter((f) => (f.module as string) === id).map((def): BField => ({ def, meta: m.fields[def.key] ?? {} }));
  const none = five('none', 'none', 'none', 'none', 'none');
  return {
    m, fields: all.filter((f) => !isLink(f)), links: all.filter(isLink), start: '',
    access: Object.fromEntries(s.roleDefs.map((r) => [r.id, r.scopes?.[id] ?? (tierOf(r) === 'admin' ? startAccess(r) : none)])),
  };
}

/** What is wrong with it, as the server will say. */
export function builderProblems(b: Builder, s: SetupSnapshot): string[] {
  const others = allModuleDefs(s.modules ?? []).filter((d) => d.id !== b.m.id);
  return moduleProblems(b.m, {
    fields: [...b.fields, ...b.links].map((f) => f.def), others,
    levels: s.roleDefs.map((r) => ({ role: r.name, scopes: b.access[r.id] as Record<string, string> | undefined })),
  });
}

function keyFrom(label: string, taken: Set<string>): string {
  let base = label.trim().toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50);
  if (!/^[a-z]/.test(base)) base = `f_${base}`.replace(/_$/, '');
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  taken.add(key);
  return key;
}

/** The settings with the module as built: its row, fields, stage list and access. Returns the module's key too. */
export function saveBuilder(b: Builder, s: SetupSnapshot, taken: readonly string[], now = new Date().toISOString()): { settings: SetupSnapshot; id: string } {
  const id = b.m.id || newModuleKey(b.m.name, [...taken, ...(s.modules ?? []).map((m) => m.id)]);
  const module = id as CustomFieldModule;
  const all = [...b.fields, ...b.links];
  const used = new Set(['name', 'stage', 'ownerId', 'nextStep', 'createdAt', 'id', ...all.map((f) => f.def.key).filter((k) => !k.startsWith(TEMP))]);
  const key = new Map(all.map((f) => [f.def.key, f.def.key.startsWith(TEMP) ? keyFrom(f.def.label, used) : f.def.key]));
  const to = (k: string) => key.get(k) ?? (k.startsWith(TEMP) ? '' : k);
  const defs = all.map(({ def }): CustomFieldDef => ({
    ...def, module, key: to(def.key), label: def.label.trim(),
    ...(def.id.startsWith(TEMP) ? { id: `field-${id}-${to(def.key)}`, createdAt: now } : {}),
  }));
  const fields = Object.fromEntries(all.map((f): [string, OwnField] => {
    const x = f.meta;
    return [to(f.def.key), {
      ...(x.list ? { list: true } : {}), ...(x.long ? { long: true } : {}), ...(x.def ? { def: x.def } : {}), ...(x.uniq ? { uniq: true } : {}), ...(x.lock ? { lock: true } : {}),
      ...(x.section?.trim() ? { section: x.section.trim() } : {}), ...(x.onDelete ? { onDelete: x.onDelete } : {}),
    }];
  }));
  const c = b.m.cfg;
  const def: OwnModule = {
    ...b.m, id, name: b.m.name.trim(), one: b.m.one.trim(), label: b.m.label.trim(), format: b.m.format.trim(), fields, createdAt: b.m.createdAt || now,
    order: b.m.id && (s.modules ?? []).some((m) => m.id === id && m.group === b.m.group) ? b.m.order : endOf(s.modules ?? [], b.m.group, id),
    stages: b.m.stages.map((x) => ({ ...x, name: x.name.trim(), need: to(x.need) })),
    cfg: {
      ...c, sum: to(c.sum), sortKey: to(c.sortKey), tellDate: to(c.tellDate), calendar: to(c.calendar), top: c.top.map(to).filter(Boolean), under: c.under.map(to).filter(Boolean),
      links: c.links.map((l) => ({ label: l.label.trim(), url: l.url.trim() })),
    },
  };
  const had = s.statusCodeSets.find((x) => (x.module as string) === id && x.field === 'stage');
  const names = def.stages.map((x) => x.name);
  const { renames: _renames, ...keep } = had ?? { id: `status-${id}-stage`, isSystem: false };
  const list = {
    ...keep, module: module as StatusCodeSet['module'], field: 'stage', name: `${def.one} stages`, options: names,
    meanings: Object.fromEntries(def.stages.flatMap((x) => (MEANING[x.kind] ? [[x.name, MEANING[x.kind]!]] : []))),
  } as StatusCodeSet;
  // Colours chosen in Setup › Picklists stay with the stages that are still there.
  if (had?.colors) list.colors = Object.fromEntries(Object.entries(had.colors).filter(([k]) => names.includes(k)));
  const sets = s.statusCodeSets.filter((x) => x !== had);
  return {
    id,
    settings: {
      ...s,
      modules: putModule(s.modules ?? [], def),
      customFieldDefs: [...s.customFieldDefs.filter((f) => (f.module as string) !== id), ...defs],
      statusCodeSets: names.length ? (had ? s.statusCodeSets.map((x) => (x === had ? list : x)) : [...sets, list]) : sets,
      roleDefs: s.roleDefs.map((r) => (b.access[r.id] ? { ...r, scopes: { ...r.scopes, [id]: b.access[r.id] } } : r)),
    },
  };
}

/* ---------- quick starts ---------- */

/** Sets the switches of step 7; which fields are used where, the owner, the branch and the links stay. */
export function preset(c: OwnConfig, which: 'full' | 'simple'): OwnConfig {
  if (which === 'simple') return simpleConfig(c);
  const { owner, give, branch, sum, sortKey, sortDir, links, top, under, tellDate, tellDays, calendar } = c;
  return { ...fullConfig(), owner, give, branch, sum, sortKey, sortDir, links, top, under, tellDate, tellDays, calendar };
}

/** The field the totals add up: the one picked, else the first money field. */
export const sumField = (m: OwnModule, fields: { key: string; type: string }[]) => fields.find((f) => f.key === m.cfg.sum && isMoney(f.type)) ?? fields.find((f) => f.type === 'currency');

/** What a module's line says when it is not as it comes. */
export function builtInChanged(d: ModuleDef): boolean {
  if (d.own) return false;
  const b = builtInSetting(d.id);
  return !!b && (b.name !== d.name || b.one !== d.one);
}
export const ownCount = (defs: readonly ModuleDef[]) => defs.filter((d) => d.own).length;
export const canAddModule = (defs: readonly ModuleDef[]) => ownCount(defs) < OWN_LIMITS.modules;
/** Modules a link can point to: any with a page of its own, once each. */
export function linkTargets(s: SetupSnapshot, b: Builder): ModuleDef[] {
  const has = new Set(b.links.map((l) => l.def.target as string));
  return allModuleDefs(s.modules ?? []).filter((d) => d.id !== b.m.id && d.id !== 'tasks' && !has.has(d.id) && (isOwnKey(d.id) || !!moduleOf(d.id)?.at.fields));
}
