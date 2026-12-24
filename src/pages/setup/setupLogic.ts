/** Setup 3.0 (module 12): pure helpers for the Setup screens. No React, no fetching: tested in setup3.test.ts. */
import { isOwnKey, moduleOf, modulesNow, STAGE_FIELDS } from '../../modules';
import { bringBack, withoutModule } from '../modules/builderLogic';
import type {
  CustomFieldDef,
  CustomFieldModule,
  CustomFieldType,
  FieldAccess,
  ModuleScopes,
  OrgUnit,
  RoleDef,
  ScopeAction,
  ScopeLevel,
  SetupRule,
  SetupRuleKind,
  SetupSnapshot,
  StatusCodeSet,
  User,
} from '../../types';
import type { SetupChange } from './setupApi';
import { bankLocale, bankTimeZone } from '../../bankFormat';
import { allModuleDefs } from '../../ownModule';

/* ---------- modules on the blueprint ---------- */

export interface ModuleMeta { key: CustomFieldModule; name: string; color: string; x: number; y: number }

/** Where each module sits on the blueprint map (percent of the map). */
const SPOT: Record<CustomFieldModule, [number, number]> = {
  leads: [13, 28], contacts: [38, 14], accounts: [38, 52], deals: [63, 32], quotes: [87, 20], products: [87, 62], campaigns: [13, 72], tickets: [63, 84],
};
const MAP = { height: 430, row: 92, columns: [12, 31, 50, 69, 88] };
/** The map grows by a row for every five modules the bank made. */
export const mapHeight = () => MAP.height + Math.ceil(modulesNow('map', true).filter(isOwnKey).length / MAP.columns.length) * MAP.row;
/** Every module Setup works on, hidden ones too: the built-in ones, then the bank's own in rows under them. */
export function setupModules(): ModuleMeta[] {
  const height = mapHeight();
  let n = 0;
  return modulesNow('map', true).map((k) => {
    const key = k as CustomFieldModule, m = moduleOf(k)!;
    const [x, y] = SPOT[key] ? [SPOT[key][0], (SPOT[key][1] * MAP.height) / height] : [MAP.columns[n % MAP.columns.length], ((MAP.height + 30 + Math.floor(n++ / MAP.columns.length) * MAP.row) / height) * 100];
    return { key, name: m.name, color: m.color, x, y };
  });
}
export const moduleName = (m: string) => moduleOf(m)?.name ?? m.charAt(0).toUpperCase() + m.slice(1);

/** How modules point at each other (lookups the CRM is built on). */
export const WIRES: [CustomFieldModule, CustomFieldModule][] = [
  ['leads', 'contacts'], ['leads', 'accounts'], ['leads', 'deals'], ['contacts', 'accounts'], ['accounts', 'deals'],
  ['deals', 'quotes'], ['quotes', 'products'], ['campaigns', 'leads'], ['contacts', 'tickets'], ['accounts', 'tickets'], ['products', 'deals'],
];

/** The built-in wires, then one for each link to or from a module the bank made. */
export function wiresOf(defs: CustomFieldDef[]): [CustomFieldModule, CustomFieldModule][] {
  const there = new Set(modulesNow('map', true));
  const made = defs.filter((d) => d.type === 'lookup' && d.target && (isOwnKey(d.module) || isOwnKey(d.target)) && there.has(d.module) && there.has(d.target));
  return [...WIRES, ...new Map(made.map((d) => [`${d.module}-${d.target}`, [d.module, d.target] as [CustomFieldModule, CustomFieldModule]])).values()];
}

/** A smooth wire between two nodes on a 1000 x 430 drawing. */
export function wirePath(a: ModuleMeta, b: ModuleMeta): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  const x1 = r(a.x * 10), y1 = r(a.y * 4.3), x2 = r(b.x * 10), y2 = r(b.y * 4.3), mx = r((x1 + x2) / 2);
  return `M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
}

/* ---------- field kinds ---------- */

export const KINDS: Record<CustomFieldType, { glyph: string; name: string; color: string }> = {
  text: { glyph: 'Aa', name: 'Text', color: '#2f6fe0' },
  number: { glyph: '12', name: 'Number', color: '#1f9d63' },
  currency: { glyph: '₹', name: 'Currency', color: '#1f9d63' },
  date: { glyph: '31', name: 'Date', color: '#0f97a8' },
  dropdown: { glyph: '▾', name: 'Picklist', color: '#6d4fd6' },
  multi: { glyph: '▾▾', name: 'Multi-select', color: '#6d4fd6' },
  checkbox: { glyph: '✓', name: 'Checkbox', color: '#5a6272' },
  lookup: { glyph: '→', name: 'Lookup', color: '#d9467a' },
  formula: { glyph: 'ƒx', name: 'Formula', color: '#c98a12' },
  rollup: { glyph: 'Σ', name: 'Roll-up', color: '#c98a12' },
  auto: { glyph: '#', name: 'Auto-number', color: '#5a6272' },
  file: { glyph: '⎘', name: 'File', color: '#0e7c8a' },
};
export const KIND_ORDER: CustomFieldType[] = ['text', 'number', 'currency', 'date', 'dropdown', 'multi', 'checkbox', 'lookup', 'formula', 'rollup', 'auto', 'file'];
export const kindOf = (t: string) => KINDS[t as CustomFieldType] ?? KINDS.text;

/** A key from a label that no other field of the module uses: "Loan amount" -> loan_amount, loan_amount_2... */
export function keyFor(label: string, taken: string[]): string {
  let base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!/^[a-z]/.test(base)) base = `f_${base}`;
  base = base.slice(0, 50) || 'field';
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}_${n}`)) return `${base}_${n}`;
}

let seq = 0;
export const newSetupId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** What changing a field's kind keeps and drops (a formula field has no options, etc.). */
export function withKind(def: CustomFieldDef, type: CustomFieldType): CustomFieldDef {
  const next: CustomFieldDef = { ...def, type };
  if (type !== 'dropdown' && type !== 'multi') { delete next.options; delete next.listId; }
  else if (!next.options?.length && !next.listId) next.options = ['Option 1', 'Option 2'];
  if (type !== 'formula') delete next.formula; else next.formula = next.formula ?? '';
  if (type !== 'rollup') delete next.rollup; else next.rollup = next.rollup ?? { module: 'quotes', op: 'count' };
  if (type !== 'auto') delete next.autoFormat; else next.autoFormat = next.autoFormat ?? '{YYYY}-{0000}';
  if (type !== 'lookup') delete next.target; else next.target = next.target ?? 'accounts';
  if (type === 'formula' || type === 'rollup' || type === 'auto') next.required = false;
  return next;
}

/** A preview of the next auto-number, as the server makes it ({RT}, {YYYY}, {MM}, {0000}). */
export function autoPreview(format: string, code: string, n = 1, now = new Date()): string {
  return format
    .replace(/\{RT\}/g, code)
    .replace(/\{YYYY\}/g, String(now.getFullYear()))
    .replace(/\{MM\}/g, String(now.getMonth() + 1).padStart(2, '0'))
    .replace(/\{(0+)\}/, (_m, z: string) => String(n).padStart(z.length, '0'));
}

/** What a masked value looks like (the server's mask: the last four characters show). */
export function maskPreview(value: string): string {
  if (!value) return '';
  const keep = value.length > 4 ? 4 : Math.max(0, value.length - 2);
  return 'X'.repeat(Math.max(4, value.length - keep)) + value.slice(value.length - keep);
}

/* ---------- roles and scopes ---------- */

export const ACTIONS: ScopeAction[] = ['view', 'create', 'edit', 'delete', 'export'];
export const LEVELS: ScopeLevel[] = ['none', 'own', 'branch', 'all'];
export const LEVEL_NAME: Record<ScopeLevel, string> = { none: 'None', own: 'Own', branch: 'Branch', all: 'All' };
export const levelIndex = (l: ScopeLevel) => LEVELS.indexOf(l);
export const nextLevel = (l: ScopeLevel): ScopeLevel => LEVELS[(levelIndex(l) + 1) % LEVELS.length];

const BASE: Record<'admin' | 'rep' | 'viewer', ModuleScopes> = {
  admin: { view: 'all', create: 'all', edit: 'all', delete: 'all', export: 'all' },
  rep: { view: 'all', create: 'all', edit: 'all', delete: 'own', export: 'none' },
  viewer: { view: 'all', create: 'none', edit: 'none', delete: 'none', export: 'none' },
};

const CLOSED: ModuleScopes = { view: 'none', create: 'none', edit: 'none', delete: 'none', export: 'none' };

/** Rows of the role matrix: the record modules, then tasks, activity and Data Studio (fix batch 3, S9). */
export const matrixRows = (): { key: string; name: string; note?: string }[] => [
  ...setupModules().map((m) => ({ key: m.key as string, name: m.name })),
  { key: 'tasks', name: 'Tasks & meetings' },
  { key: 'activities', name: 'Activity', note: 'Seeing activity follows the record it is about.' },
  { key: 'dataStudio', name: 'Data Studio', note: 'Create = save datasets and send runs.' },
];

/** The raw levels set on a role, before the View cap. */
export function rawScopesOf(role: RoleDef, module: string): ModuleScopes {
  const tier = role.baseRole ?? (role.id === 'role-admin' ? 'admin' : role.id === 'role-viewer' ? 'viewer' : 'rep');
  // A module the bank made is closed to a role until the bank opens it.
  const start = isOwnKey(module) && tier !== 'admin' ? CLOSED : BASE[tier];
  const set = { ...start, ...(role.scopes?.[module === 'meetings' ? 'tasks' : module] ?? {}) };
  for (const a of ACTIONS) if (BASE[tier][a] === 'none') set[a] = 'none';
  return set;
}

/** The levels a role has in a module, as the server reads them: nothing above View. */
export function scopesOf(role: RoleDef, module: string): ModuleScopes {
  const set = rawScopesOf(role, module);
  for (const a of ACTIONS) if (a !== 'view' && levelIndex(set[a]) > levelIndex(set.view)) set[a] = set.view;
  return set;
}

/** Why a cell shows less than was set, for its tooltip. */
export function cappedBy(role: RoleDef, module: string, action: ScopeAction): string | null {
  if (action === 'view') return null;
  const raw = rawScopesOf(role, module);
  return levelIndex(raw[action]) > levelIndex(raw.view) ? `Limited to ${LEVEL_NAME[raw.view]}: nobody changes what they cannot see.` : null;
}

/** Whether a cell can be changed: admins can do everything; the sign-in tier caps the rest. */
export function cellLocked(role: RoleDef, action: ScopeAction): boolean {
  const tier = role.baseRole ?? (role.id === 'role-admin' ? 'admin' : role.id === 'role-viewer' ? 'viewer' : 'rep');
  return tier === 'admin' || BASE[tier][action] === 'none';
}

/** Whether a role signs in read-only (it can never edit a field or approve). */
export const readOnlyRole = (role: RoleDef) => (role.baseRole ?? (role.id === 'role-viewer' ? 'viewer' : role.id === 'role-admin' ? 'admin' : 'rep')) === 'viewer';

/** What a field is for a role nobody has set it for, as the server reads it (fix batch 3, S2). */
export const defaultAccess = (role: RoleDef, computed: boolean): FieldAccess => (computed || readOnlyRole(role) ? 'read' : 'edit');

export function roleOfUser(u: User, roles: RoleDef[]): RoleDef | undefined {
  return roles.find((r) => r.id === (u.roleId ?? `role-${u.role}`));
}

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');

/* ---------- rules ---------- */

export const RULE_KINDS: { kind: SetupRuleKind; name: string; plural: string }[] = [
  { kind: 'assignment', name: 'Assignment', plural: 'Assignments' },
  { kind: 'duplicate', name: 'Duplicate check', plural: 'Duplicate checks' },
  { kind: 'validation', name: 'Validation', plural: 'Validations' },
  { kind: 'stage', name: 'Stage control', plural: 'Stage controls' },
  { kind: 'approval', name: 'Approval', plural: 'Approvals' },
];

export const EVENT_TEXT: Record<SetupRule['when']['event'], string> = {
  create: 'is created', save: 'is saved', 'stage-enter': 'moves to', 'stage-leave': 'leaves', delete: 'is deleted',
};

/** The field records move through, per module (stages or statuses). */
export const STAGE_FIELD = STAGE_FIELDS;

/** The stages a module's records move through, from its picklist. */
export function stagesOf(module: CustomFieldModule, sets: StatusCodeSet[]): string[] {
  const field = STAGE_FIELD[module];
  return sets.find((s) => s.module === (module as string) && s.field === field)?.options ?? [];
}

/** A fresh rule of a kind, ready to fill in. */
export function newRule(kind: SetupRuleKind, module: CustomFieldModule, order: number): SetupRule {
  const base = { id: newSetupId('rule'), kind, module, active: true, conditions: [], order };
  switch (kind) {
    case 'assignment': return { ...base, name: 'New assignment', when: { event: 'create' }, then: { assign: { method: 'round-robin', teamId: null, userIds: [] } } };
    case 'duplicate': return { ...base, name: 'New duplicate check', when: { event: 'save' }, then: { duplicate: { fields: [isOwnKey(module) ? 'name' : 'email'], match: 'exact', action: 'warn' } } };
    case 'validation': return { ...base, name: 'New validation', when: { event: 'save' }, then: { block: { message: 'Explain what must be fixed.', exceptRoleIds: [] } } };
    case 'stage': return { ...base, name: 'New stage rule', when: { event: 'stage-enter', stage: '' }, then: { block: { message: 'Explain what must be done first.', exceptRoleIds: [] } } };
    case 'approval': return { ...base, name: 'New approval', when: { event: 'stage-enter', stage: '' }, then: { approval: { approverRoleIds: ['role-admin'], escalateRoleId: null } } };
  }
}

/* ---------- branches ---------- */

export interface BranchRow extends OrgUnit { region: OrgUnit | undefined; teams: OrgUnit[] }

export function branchTree(units: OrgUnit[]): { region: OrgUnit; branches: BranchRow[] }[] {
  const regions = units.filter((u) => u.kind === 'region');
  return regions.map((region) => ({
    region,
    branches: units.filter((u) => u.kind === 'branch' && u.parentId === region.id).map((b) => ({ ...b, region, teams: units.filter((t) => t.kind === 'team' && t.parentId === b.id) })),
  }));
}

/* ---------- the draft ---------- */

const AREA_KEY: Record<string, keyof SetupSnapshot> = {
  Modules: 'modules',
  Picklists: 'statusCodeSets', Fields: 'customFieldDefs', 'Record types': 'recordTypes', Roles: 'roleDefs', 'Branches & teams': 'orgUnits', Rules: 'setupRules',
};
const labelOf = (x: { label?: string; name?: string; id: string }) => x.label ?? x.name ?? x.id;

/** Takes one change out of the draft: an added item goes, a removed one comes back, a changed one returns to what is live. */
export function dropChange(draft: SetupSnapshot, live: SetupSnapshot, c: SetupChange): SetupSnapshot {
  const key = AREA_KEY[c.area];
  if (!key) return draft;
  const next = { ...draft } as Record<keyof SetupSnapshot, { id: string; label?: string; name?: string }[]>;
  const rows = [...(next[key] ?? [])];
  const liveRows = (live[key] ?? []) as { id: string; label?: string; name?: string }[];
  if (key === 'modules') {
    // A module comes and goes with its fields, stages, rules and access.
    const row = [...allModuleDefs(draft.modules ?? []), ...liveRows].find((r) => labelOf(r) === c.name);
    if (c.change === 'add' && row) return withoutModule(draft, row.id);
    if (c.change === 'remove' && row) return bringBack(draft, live, row.id);
    const was = row && live.modules?.find((r) => r.id === row.id);
    if (row && !was) return { ...draft, modules: (draft.modules ?? []).filter((r) => r.id !== row.id) };
    // Moved back to how it comes: its row is gone from the draft, so the live one returns.
    if (!row) return draft;
    return { ...draft, modules: [...(draft.modules ?? []).filter((r) => r.id !== row.id), was!] };
  }
  if (c.change === 'add') next[key] = rows.filter((r) => labelOf(r) !== c.name);
  else if (c.change === 'remove') {
    const back = liveRows.find((r) => labelOf(r) === c.name);
    if (back) next[key] = [...rows, back];
  } else {
    const was = liveRows.find((r) => labelOf(r) === c.name);
    next[key] = rows.map((r) => (labelOf(r) === c.name && was && r.id === was.id ? was : r));
  }
  return next as unknown as SetupSnapshot;
}

export const AREA_SCREEN: Record<string, string> = {
  Modules: 'modules',
  Picklists: 'picklists', Fields: 'fields', 'Record types': 'fields', Roles: 'access', 'Branches & teams': 'branches', Branches: 'branches', Rules: 'rules',
};

/* ---------- the settings index ---------- */

export interface IndexEntry { label: string; where: string; to: string }

/** Everything the "Find a setting" box can jump to. */
export function indexEntries(s: SetupSnapshot, users: User[]): IndexEntry[] {
  const kindName = (t: string) => kindOf(t).name;
  return [
    ...allModuleDefs(s.modules ?? []).map((m) => ({ label: m.name, where: 'Module', to: m.own ? `/setup/modules/${m.id}` : '/setup/modules' })),
    ...s.customFieldDefs.map((f) => ({ label: f.label, where: `${moduleName(f.module)} › Field · ${kindName(f.type)}`, to: `/setup/fields/${f.module}?field=${encodeURIComponent(f.key)}` })),
    ...s.statusCodeSets.map((l) => ({ label: l.name, where: `Picklist · ${l.options.length} values · ${moduleName(l.module)}`, to: `/setup/picklists/${encodeURIComponent(l.id)}` })),
    ...s.setupRules.map((r) => ({ label: r.name, where: `Rule · ${RULE_KINDS.find((k) => k.kind === r.kind)?.name ?? r.kind}`, to: `/setup/rules/${r.module}/${encodeURIComponent(r.id)}` })),
    ...s.roleDefs.map((r) => ({ label: r.name, where: 'Role', to: `/setup/access?role=${encodeURIComponent(r.id)}` })),
    ...s.recordTypes.map((r) => ({ label: r.name, where: `${moduleName(r.module)} › Record type`, to: `/setup/fields/${r.module}?tab=types` })),
    ...s.orgUnits.map((u) => ({ label: u.name, where: u.kind === 'region' ? 'Region' : u.kind === 'branch' ? `Branch${u.code ? ` · ${u.code}` : ''}` : 'Team', to: `/setup/branches/${encodeURIComponent(u.kind === 'team' ? u.parentId ?? '' : u.id)}` })),
    ...users.map((u) => ({ label: u.name, where: `User · ${u.email}`, to: '/setup/access?tab=people' })),
  ];
}

export function findSettings(entries: IndexEntry[], q: string, max = 7): IndexEntry[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return entries.filter((e) => words.every((w) => `${e.label} ${e.where}`.toLowerCase().includes(w))).slice(0, max);
}

/* ---------- dates ---------- */

export function when(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const mins = Math.round((now.getTime() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString(bankLocale(), { timeZone: bankTimeZone(), hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Today ${time}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${time}`;
  return `${d.getDate()} ${d.toLocaleString(bankLocale(), { month: 'short' })}, ${time}`;
}

export const plural = (n: number, w: string) => (w === 'person' ? (n === 1 ? '1 person' : `${n} people`) : `${n} ${w}${n === 1 ? '' : 's'}`);
