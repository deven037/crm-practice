/**
 * Setup as one publishable snapshot: picklists, fields, record types, roles, branches and teams,
 * and rules. Holds the shapes (zod), the checks run before publishing (broken formulas, missing
 * references, a field still in use), and applying a published snapshot to the bank's live data.
 */
import { type Area, type ModuleIn, isIn, isOwnKey, moduleOf } from './modules.js';
import {
  type ModuleDef, type OwnModule, MODULE_GROUPS, NEVER_HIDDEN, OWN_LIMITS, allModuleDefs, builtInSetting, moduleProblems, ownCoreFields, ownModule, withModules,
} from './ownModule.js';
import { z } from 'zod';
import { store } from './db.js';
import { checkFormula, formulaName, formulaRefs, parseFormula } from './formula.js';
import { legacyRules } from './ruleEngine.js';
import { withSystemLists } from './systemLists.js';
import {
  CUSTOM_FIELD_TYPES,
  CustomFieldDef,
  CustomFieldModule,
  SetupSnapshot,
  StatusCodeSet,
} from './types.js';

/* ---------- the module's own fields (not made in Setup, but usable in formulas, rules and layouts) ---------- */

const BUILT_IN_FIELDS: Record<CustomFieldModule, { key: string; label: string; type: string }[]> = {
  leads: [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'company', label: 'Company', type: 'text' },
    { key: 'email', label: 'Email', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' },
    { key: 'status', label: 'Status', type: 'dropdown' }, { key: 'source', label: 'Source', type: 'dropdown' },
    { key: 'value', label: 'Value', type: 'currency' }, { key: 'ownerId', label: 'Owner', type: 'lookup' },
    { key: 'createdAt', label: 'Created', type: 'date' },
  ],
  contacts: [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'email', label: 'Email', type: 'text' },
    { key: 'phone', label: 'Phone', type: 'text' }, { key: 'title', label: 'Title', type: 'text' },
    { key: 'accountId', label: 'Account', type: 'lookup' }, { key: 'createdAt', label: 'Created', type: 'date' },
  ],
  accounts: [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'industry', label: 'Industry', type: 'dropdown' },
    { key: 'employees', label: 'Employees', type: 'number' }, { key: 'revenue', label: 'Revenue', type: 'currency' },
    { key: 'website', label: 'Website', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' },
    { key: 'ownerId', label: 'Owner', type: 'lookup' }, { key: 'createdAt', label: 'Created', type: 'date' },
  ],
  deals: [
    { key: 'name', label: 'Deal name', type: 'text' }, { key: 'accountId', label: 'Account', type: 'lookup' },
    { key: 'amount', label: 'Amount', type: 'currency' }, { key: 'stage', label: 'Stage', type: 'dropdown' },
    { key: 'probability', label: 'Probability', type: 'number' }, { key: 'closeDate', label: 'Close date', type: 'date' },
    { key: 'ownerId', label: 'Owner', type: 'lookup' }, { key: 'campaignId', label: 'Campaign', type: 'lookup' },
    { key: 'nextStep', label: 'Next step', type: 'text' }, { key: 'createdAt', label: 'Created', type: 'date' },
  ],
  products: [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'sku', label: 'SKU', type: 'text' },
    { key: 'category', label: 'Family', type: 'dropdown' }, { key: 'price', label: 'Price', type: 'currency' },
    { key: 'description', label: 'Description', type: 'text' }, { key: 'active', label: 'On sale', type: 'checkbox' },
  ],
  tickets: [
    { key: 'subject', label: 'Subject', type: 'text' }, { key: 'requester', label: 'Requester', type: 'text' },
    { key: 'contactId', label: 'Contact', type: 'lookup' }, { key: 'accountId', label: 'Account', type: 'lookup' },
    { key: 'priority', label: 'Priority', type: 'dropdown' }, { key: 'status', label: 'Status', type: 'dropdown' },
    { key: 'description', label: 'Description', type: 'text' }, { key: 'channel', label: 'Channel', type: 'dropdown' },
    { key: 'category', label: 'Category', type: 'dropdown' }, { key: 'ownerId', label: 'Owner', type: 'lookup' },
    { key: 'createdAt', label: 'Created', type: 'date' },
  ],
  campaigns: [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'channel', label: 'Channel', type: 'dropdown' },
    { key: 'budget', label: 'Budget', type: 'currency' }, { key: 'spent', label: 'Spent', type: 'currency' },
    { key: 'status', label: 'Status', type: 'dropdown' }, { key: 'startDate', label: 'Start date', type: 'date' },
    { key: 'endDate', label: 'End date', type: 'date' }, { key: 'targetLeads', label: 'Target leads', type: 'number' },
  ],
  quotes: [
    { key: 'quoteNumber', label: 'Quote number', type: 'text' }, { key: 'accountId', label: 'Account', type: 'lookup' },
    { key: 'dealId', label: 'Deal', type: 'lookup' }, { key: 'status', label: 'Status', type: 'dropdown' },
    { key: 'validUntil', label: 'Valid until', type: 'date' }, { key: 'total', label: 'Total', type: 'currency' },
  ],
};

/** By module; a module the bank made has its name, stage, owner, next step and created date (ownModule.ts). */
export const CORE_FIELDS: Record<CustomFieldModule, { key: string; label: string; type: string }[]> = new Proxy(BUILT_IN_FIELDS, {
  get(target, key) {
    if (typeof key !== 'string' || !isOwnKey(key)) return Reflect.get(target, key);
    const own = ownModule(key);
    return own ? ownCoreFields(own) : [];
  },
});

/** Every field a module has: its own fields, then the ones made in Setup. */
export function moduleFields(module: CustomFieldModule, defs: CustomFieldDef[]) {
  return [
    ...CORE_FIELDS[module].map((f) => ({ ...f, core: true as const })),
    ...defs.filter((d) => d.module === module).map((d) => ({ key: d.key, label: d.label, type: d.type as string, core: false as const })),
  ];
}

/** The names a formula on this module may use: each field's key and its label. */
export function formulaNames(module: CustomFieldModule, defs: CustomFieldDef[]): string[] {
  return moduleFields(module, defs).flatMap((f) => [f.key, f.label]);
}

/* ---------- shapes ---------- */

const id = z.string().trim().min(1).max(80);
const name = z.string().trim().min(1, 'A name is needed.').max(120);
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colours are #rrggbb.');
/**
 * A module of the bank, in one of the places modules are listed. A key of the bank's own passes here even when
 * it is only in the draft being saved; checkSnapshot says when it does not exist.
 */
const settingModule = <A extends Area>(area: A) => z.string().max(80).refine((m): m is ModuleIn<A> => isOwnKey(m) || isIn(area, m), 'That module does not exist.');
const moduleEnum = settingModule('fields');

export const statusSetSchema = z.object({
  id,
  module: settingModule('lists'),
  field: z.string().trim().min(1).max(80),
  name,
  options: z.array(z.string().trim().min(1).max(120)).min(1, 'Add at least one value.').max(300),
  isSystem: z.boolean().default(false),
  colors: z.record(colour).optional(),
  meanings: z.record(z.enum(['won', 'lost', 'closed'])).optional(),
  locked: z.array(z.string().max(120)).max(50).optional(),
  renames: z.record(z.object({ to: z.string().trim().min(1).max(120), move: z.boolean() })).optional(),
  recordTypes: z.record(z.array(id).max(50)).optional(),
  dependsOn: z.object({ setId: id, map: z.record(z.array(z.string()).max(300)) }).nullable().optional(),
});

const access = z.enum(['edit', 'read', 'masked', 'hidden']);

export const fieldDefSchema = z.object({
  id,
  module: moduleEnum,
  key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,59}$/, 'Keys are lower case letters, digits and _, starting with a letter.'),
  label: name,
  type: z.enum(CUSTOM_FIELD_TYPES as [string, ...string[]]),
  options: z.array(z.string().trim().min(1).max(120)).max(300).optional(),
  required: z.boolean().default(false),
  createdAt: z.string().default(() => new Date().toISOString()),
  listId: id.optional(),
  target: z.union([moduleEnum, z.literal('users')]).optional(),
  rules: z.object({
    pattern: z.string().max(200).optional(),
    patternLabel: z.string().max(80).optional(),
    minLength: z.number().int().min(0).max(5000).optional(),
    maxLength: z.number().int().min(1).max(5000).optional(),
    decimals: z.number().int().min(0).max(6).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  }).optional(),
  formula: z.string().max(2000).optional(),
  rollup: z.object({
    module: moduleEnum, op: z.enum(['count', 'sum', 'min', 'max', 'avg']), field: z.string().max(80).optional(),
    where: z.object({ field: z.string().max(80), values: z.array(z.string().max(120)).min(1).max(50) }).nullable().optional(),
  }).optional(),
  autoFormat: z.string().max(60).optional(),
  help: z.string().max(300).optional(),
  recordTypes: z.array(id).max(50).optional(),
  access: z.record(access).optional(),
});

export const recordTypeSchema = z.object({
  id,
  module: moduleEnum,
  name,
  code: z.string().trim().regex(/^[A-Z0-9]{1,6}$/, 'Codes are 1 to 6 capital letters or digits.'),
  description: z.string().max(300).default(''),
  active: z.boolean().default(true),
  order: z.number().int().min(0).max(1000).default(0),
});

const level = z.enum(['none', 'own', 'branch', 'all']);
const scopes = z.object({ view: level, create: level, edit: level, delete: level, export: level });

export const roleSchema = z.object({
  id,
  name,
  description: z.string().max(300).default(''),
  isSystem: z.boolean().default(false),
  permissions: z
    .array(z.object({ module: moduleEnum, operations: z.array(z.enum(['view', 'create', 'edit', 'delete'])) }))
    .optional(),
  baseRole: z.enum(['admin', 'rep', 'viewer']).optional(),
  scopes: z.record(scopes).optional(),
});

export const orgUnitSchema = z.object({
  id,
  kind: z.enum(['region', 'branch', 'team']),
  name,
  parentId: id.nullable(),
  code: z.string().trim().max(20).optional(),
  city: z.string().trim().max(80).optional(),
  managerId: id.nullable().optional(),
});

const condition = z.object({
  field: z.string().trim().min(1).max(120),
  op: z.enum(['is', 'is not', 'contains', 'is over', 'is under', 'is empty', 'is not empty', 'is one of', 'is before']),
  value: z.string().max(500).optional(),
});

export const ruleSchema = z.object({
  id,
  kind: z.enum(['assignment', 'duplicate', 'validation', 'stage', 'approval']),
  module: moduleEnum,
  name,
  description: z.string().trim().max(500).optional(),
  active: z.boolean().default(true),
  /** Layout names the rule applies to; empty = every layout of the module. */
  layouts: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
  when: z.object({ event: z.enum(['create', 'save', 'stage-enter', 'stage-leave', 'delete']), stage: z.string().max(120).optional() }),
  conditions: z.array(condition).max(20).default([]),
  formula: z.string().max(2000).optional(),
  then: z.object({
    assign: z.object({ method: z.enum(['round-robin', 'least-busy', 'person']), teamId: id.nullable().optional(), userIds: z.array(id).max(100).optional() }).optional(),
    duplicate: z.object({ fields: z.array(z.string().max(80)).min(1).max(10), match: z.enum(['exact', 'similar']), action: z.enum(['warn', 'block']) }).optional(),
    block: z.object({ message: z.string().trim().min(1).max(300), exceptRoleIds: z.array(id).max(50).optional() }).optional(),
    approval: z.object({ approverRoleIds: z.array(id).min(1).max(10), escalateRoleId: id.nullable().optional(), escalateAfterHours: z.number().min(1).max(720).optional() }).optional(),
  }),
  order: z.number().int().min(0).max(10000).default(0),
});

const key80 = z.string().trim().max(80);
const moduleBase = { name: z.string().trim().max(40), one: z.string().trim().max(40), group: z.enum(MODULE_GROUPS), order: z.number().min(0).max(1000), hidden: z.boolean().default(false) };
const showAs = z.enum(['page', 'table', 'board']);
const ownConfigSchema = z.object({
  views: z.boolean(), modes: z.object({ page: z.boolean(), table: z.boolean(), board: z.boolean() }), first: showAs,
  figures: z.boolean(), sum: key80, sortKey: key80, sortDir: z.enum(['asc', 'desc']), filter: z.boolean(), bulk: z.boolean(), export: z.boolean(),
  form: z.enum(['page', 'panel']), split: z.enum(['one', 'sections', 'tabs']), next: z.boolean(), tasks: z.boolean(), notes: z.boolean(), docs: z.boolean(),
  top: z.array(key80).max(OWN_LIMITS.top), under: z.array(key80).max(OWN_LIMITS.under),
  back: z.boolean(), reason: z.boolean(), warn: z.number().int().min(0).max(365),
  owner: z.enum(['one', 'team', 'none']), give: key80.min(1), branch: z.boolean(),
  tellNew: z.boolean(), tellStage: z.boolean(), tellDate: key80, tellDays: z.number().int().min(1, 'Tell people at least a day before.').max(OWN_LIMITS.dateDays),
  search: z.boolean(), reports: z.boolean(), cards: z.boolean(), flow: z.boolean(), studio: z.boolean(), calendar: key80,
  toolbox: z.boolean(),
  tools: z.object({ settings: z.boolean(), layouts: z.boolean(), fields: z.boolean(), picklists: z.boolean(), rules: z.boolean(), import: z.boolean(), access: z.boolean() }),
  links: z.array(z.object({ label: z.string().trim().max(40), url: z.string().trim().max(500) })).max(OWN_LIMITS.toolLinks),
});
export const moduleDefSchema = z.discriminatedUnion('own', [
  z.object({ id, own: z.literal(false), ...moduleBase }),
  z.object({
    id: z.string().regex(/^x_[a-z0-9][a-z0-9-]{0,40}$/, 'That module key is not valid.'), own: z.literal(true), ...moduleBase,
    icon: z.string().trim().min(1).max(30), color: colour,
    by: z.enum(['number', 'name']), label: z.string().trim().max(40), format: z.string().trim().max(20),
    stages: z.array(z.object({ name: z.string().trim().max(120), kind: z.enum(['open', 'good', 'bad']), who: z.enum(['', 'managers']), need: key80 })).max(OWN_LIMITS.stages),
    fields: z.record(z.object({
      list: z.boolean().optional(), long: z.boolean().optional(), def: z.string().max(200).optional(), uniq: z.boolean().optional(), lock: z.boolean().optional(),
      section: z.string().trim().max(40).optional(), onDelete: z.enum(['block', 'clear']).optional(),
    })),
    cfg: ownConfigSchema, createdAt: z.string().max(40),
  }),
]);

export const snapshotSchema = z
  .object({
    modules: z.array(moduleDefSchema).max(OWN_LIMITS.modules + 20).default([]),
    statusCodeSets: z.array(statusSetSchema).max(200),
    customFieldDefs: z.array(fieldDefSchema).max(800).default([]),
    recordTypes: z.array(recordTypeSchema).max(200).default([]),
    roleDefs: z.array(roleSchema).max(60).default([]),
    orgUnits: z.array(orgUnitSchema).max(1000).default([]),
    setupRules: z.array(ruleSchema).max(300).default([]),
  })
  .strict()
  .superRefine((s, ctx) => {
    for (const [key, label] of [
      ['modules', 'module'],
      ['statusCodeSets', 'picklist'], ['customFieldDefs', 'field'], ['recordTypes', 'record type'],
      ['roleDefs', 'role'], ['orgUnits', 'branch or team'], ['setupRules', 'rule'],
    ] as const) {
      const rows = s[key] as { id: string }[];
      if (new Set(rows.map((r) => r.id)).size !== rows.length) {
        ctx.addIssue({ code: 'custom', path: [key], message: `Each ${label} needs a unique ID.` });
      }
    }
  });

export function liveSettings(): SetupSnapshot {
  return {
    modules: store.modules.all(),
    statusCodeSets: withSystemLists(store.statusCodeSets.all()),
    customFieldDefs: store.customFieldDefs.all(),
    recordTypes: store.recordTypes.all(),
    roleDefs: store.roleDefs.all(),
    orgUnits: store.orgUnits.all(),
    // Before the first publish the 2.x assignment and dedupe rules are the rules in force:
    // show them, so publishing carries them over instead of dropping them.
    setupRules: legacyInForce() ? legacyRules() : store.setupRules.all(),
  };
}

export const legacyInForce = () => !store.setupVersions.all().length && !store.setupRules.all().length;

/** JSON with keys sorted, so the same settings always give the same text (Postgres JSONB reorders keys). */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/* ---------- where a field is used ---------- */

export interface Usage {
  kind: 'Formula' | 'Roll-up' | 'Rule' | 'Layout' | 'Picklist';
  name: string;
}

/** Everything in the snapshot (and the layouts) that reads this module field. */
export function fieldUsage(module: CustomFieldModule, field: { key: string; label: string }, s: SetupSnapshot, exceptFieldId?: string): Usage[] {
  const out: Usage[] = [];
  const names = new Set([formulaName(field.key), formulaName(field.label)]);
  const readsIt = (src?: string) => {
    if (!src) return false;
    try {
      return [...formulaRefs(parseFormula(src))].some((r) => names.has(formulaName(r)));
    } catch {
      return false;
    }
  };
  for (const d of s.customFieldDefs) {
    if (d.id === exceptFieldId) continue;
    if (d.module === module && d.type === 'formula' && readsIt(d.formula)) out.push({ kind: 'Formula', name: d.label });
    if (d.type === 'rollup' && d.rollup?.module === module && d.rollup.field === field.key) out.push({ kind: 'Roll-up', name: d.label });
  }
  for (const r of s.setupRules) {
    if (r.module !== module) continue;
    const inConditions = r.conditions.some((c) => names.has(formulaName(c.field)));
    const inDuplicate = r.then.duplicate?.fields.some((f) => names.has(formulaName(f)));
    if (inConditions || inDuplicate || readsIt(r.formula)) out.push({ kind: 'Rule', name: r.name });
  }
  for (const l of store.pageLayouts.all()) {
    if (l.module !== module) continue;
    const onPages = [...(l.draft ?? []), ...(l.pages ?? [])].some((p) =>
      p.tabs.some((t) => (t.sections ?? []).some((sec) => sec.fields.some((f) => f.key === field.key)) || (t.cards ?? []).some((c) => c.fields?.includes(field.key)))
    );
    if (onPages || l.tabs.some((t) => t.fieldKeys.includes(field.key))) out.push({ kind: 'Layout', name: l.name });
  }
  return out;
}

/* ---------- checks before publishing ---------- */

export interface SetupProblem {
  level: 'error' | 'warning';
  area: 'Modules' | 'Picklists' | 'Fields' | 'Record types' | 'Roles' | 'Branches' | 'Rules';
  itemId: string;
  message: string;
}

/** Problems in a draft. Errors block publishing; warnings are shown in Review & publish. */
export function checkSnapshot(s: SetupSnapshot, live: SetupSnapshot = liveSettings()): SetupProblem[] {
  // The draft's own modules count, with their fields and stages, not the live ones.
  return withModules(s.modules ?? [], () => check(s, live));
}

/** The bank's own modules, and the names and places of the built-in ones. */
function checkModules(s: SetupSnapshot, live: SetupSnapshot, err: (area: 'Modules', id: string, message: string) => void) {
  const mods = s.modules ?? [];
  const own = mods.filter((m): m is OwnModule => m.own);
  if (own.length > OWN_LIMITS.modules) err('Modules', own[OWN_LIMITS.modules].id, `A bank can have up to ${OWN_LIMITS.modules} modules of its own.`);
  const named = (id: string): { name: string; one: string } => { const m = mods.find((x) => x.id === id) ?? builtInSetting(id) ?? moduleOf(id)!; return { name: m.name, one: m.one }; };
  const ids = [...new Set(['leads', 'contacts', 'accounts', 'deals', 'quotes', 'products', 'campaigns', 'tasks', 'tickets', 'meetings', 'activities', ...own.map((m) => m.id)])];
  const low = (x: string) => x.trim().toLowerCase();
  for (const m of mods) {
    const others = ids.filter((x) => x !== m.id).map(named);
    if (!m.own) {
      if (!builtInSetting(m.id)) err('Modules', m.id, 'That module does not exist.');
      else if (!m.name.trim() || !m.one.trim()) err('Modules', m.id, `${builtInSetting(m.id)!.name}: give the module a name, for one record and for many.`);
      else if (others.some((o) => [low(o.name), low(o.one)].some((n) => n === low(m.name) || n === low(m.one)))) err('Modules', m.id, `Another module is already called ${m.name}.`);
      if (m.hidden && NEVER_HIDDEN.includes(m.id)) err('Modules', m.id, `${m.name} cannot be hidden: other modules depend on it.`);
      continue;
    }
    const mine = s.customFieldDefs.filter((f) => f.module === (m.id as CustomFieldModule));
    const levels = s.roleDefs.map((r) => ({ role: r.name, scopes: r.scopes?.[m.id] as Record<string, string> | undefined }));
    for (const p of moduleProblems(m, { fields: mine, levels, others })) err('Modules', m.id, `${m.name || 'New module'}: ${p}`);
    if (!['maker', 'turns'].includes(m.cfg.give) && m.cfg.owner === 'one' && store.users.get(m.cfg.give)?.active === false) err('Modules', m.id, `${m.name}: new records go to someone who has left. Pick someone else in Features.`);
    if (!(live.modules ?? []).some((x) => x.id === m.id)) continue;
    // Published fields keep their kind: the values already saved are of it.
    for (const f of mine) {
      const old = live.customFieldDefs.find((x) => x.module === f.module && x.key === f.key);
      if (old && old.type !== f.type) err('Modules', m.id, `${m.name}: ${f.label} is published, so its kind cannot change. Add a new field instead.`);
      if (old && old.type === 'lookup' && old.target !== f.target) err('Modules', m.id, `${m.name}: ${f.label} is published, so what it points to cannot change. Add a new link instead.`);
    }
    const set = s.statusCodeSets.find((x) => x.module === (m.id as never) && x.field === 'stage');
    const held = new Map<string, number>();
    for (const r of store.ownRecords.all()) if (r.module === m.id && r.stage) held.set(r.stage, (held.get(r.stage) ?? 0) + 1);
    for (const [stage, n] of held) {
      const to = set?.renames?.[stage];
      if (set && (set.options.includes(stage) || (to?.move && set.options.includes(to.to)))) continue;
      err('Modules', m.id, `${m.name}: ${n} record${n === 1 ? ' is' : 's are'} in ${stage}, so that stage must stay. Move them to another stage first.`);
    }
  }
}

function check(s: SetupSnapshot, live: SetupSnapshot): SetupProblem[] {
  const out: SetupProblem[] = [];
  const err = (area: SetupProblem['area'], itemId: string, message: string) => out.push({ level: 'error', area, itemId, message });
  const warn = (area: SetupProblem['area'], itemId: string, message: string) => out.push({ level: 'warning', area, itemId, message });

  const sets = new Map(s.statusCodeSets.map((x) => [x.id, x]));
  const rts = new Map(s.recordTypes.map((x) => [x.id, x]));
  const roles = new Map(s.roleDefs.map((x) => [x.id, x]));
  const units = new Map(s.orgUnits.map((x) => [x.id, x]));
  const users = new Map(store.users.all().map((u) => [u.id, u]));

  checkModules(s, live, err);
  // Everything a part of Setup belongs to, or points at, must be there.
  const there = (m: string | undefined) => !m || !isOwnKey(m) || !!moduleOf(m);
  for (const f of s.customFieldDefs) {
    if (!there(f.module)) err('Fields', f.id, `${f.label} belongs to a module that no longer exists.`);
    if (!there(f.target)) err('Fields', f.id, `${f.label} links to a module that is being deleted. Delete the field first.`);
    if (!there(f.rollup?.module)) err('Fields', f.id, `${f.label} adds up records of a module that is being deleted. Delete the field first.`);
  }

  // Picklists
  for (const set of s.statusCodeSets) {
    if (new Set(set.options.map((o) => o.toLowerCase())).size !== set.options.length) err('Picklists', set.id, `${set.name} has the same value twice.`);
    const twin = s.statusCodeSets.find((o) => o.id !== set.id && o.module === set.module && o.field === set.field);
    if (twin && twin.id > set.id) err('Picklists', set.id, `${set.name} and ${twin.name} are both lists for the same field. Keep one.`);
    for (const [value, ids] of Object.entries(set.recordTypes ?? {})) {
      if (!set.options.includes(value)) err('Picklists', set.id, `${set.name}: record types are set for "${value}", which is not in the list.`);
      for (const rt of ids) if (!rts.has(rt)) err('Picklists', set.id, `${set.name}: "${value}" is limited to a record type that no longer exists.`);
    }
    for (const value of Object.keys(set.colors ?? {})) if (!set.options.includes(value)) err('Picklists', set.id, `${set.name}: a colour is set for "${value}", which is not in the list.`);
    const missingColour = set.options.filter((o) => !set.colors?.[o]);
    if (set.colors && missingColour.length) warn('Picklists', set.id, `${set.name}: ${missingColour.length} value${missingColour.length === 1 ? ' has' : 's have'} no colour and show grey.`);
    if (set.dependsOn) {
      const parent = sets.get(set.dependsOn.setId);
      if (!parent || parent.id === set.id) err('Picklists', set.id, `${set.name} depends on a list that does not exist.`);
      else {
        for (const [pv, children] of Object.entries(set.dependsOn.map)) {
          if (!parent.options.includes(pv)) err('Picklists', set.id, `${set.name}: "${pv}" is not a value of ${parent.name}.`);
          for (const c of children) if (!set.options.includes(c)) err('Picklists', set.id, `${set.name}: "${c}" (under ${pv}) is not in the list.`);
        }
        const seen = new Set([set.id]);
        let cur: typeof parent | undefined = parent;
        while (cur?.dependsOn) {
          if (seen.has(cur.dependsOn.setId)) { err('Picklists', set.id, `${set.name} depends on itself through other lists.`); break; }
          seen.add(cur.id);
          cur = sets.get(cur.dependsOn.setId);
        }
      }
    }
  }
  for (const old of withSystemLists(live.statusCodeSets)) {
    if (old.isSystem && !sets.has(old.id)) err('Picklists', old.id, `${old.name} is used by the app and cannot be deleted. Its values can be changed.`);
    const now = sets.get(old.id);
    const gone = (old.locked ?? []).filter((v) => now && !now.options.includes(v));
    if (gone.length) err('Picklists', old.id, `${old.name}: ${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} used by the CRM's own steps and must stay, under the same name.`);
  }

  // Record types
  for (const rt of s.recordTypes) {
    const clash = s.recordTypes.find((o) => o.id !== rt.id && o.module === rt.module && (o.code === rt.code || o.name.toLowerCase() === rt.name.toLowerCase()));
    if (clash) err('Record types', rt.id, `${rt.name} has the same name or code as ${clash.name}.`);
  }

  // Fields
  for (const f of s.customFieldDefs) {
    const core = CORE_FIELDS[f.module].find((c) => c.key === f.key);
    if (core) err('Fields', f.id, `${f.label}: the key "${f.key}" is already a ${moduleOf(f.module)?.name ?? f.module} field.`);
    const clash = s.customFieldDefs.find((o) => o.id !== f.id && o.module === f.module && (o.key === f.key || o.label.toLowerCase() === f.label.toLowerCase()));
    if (clash) err('Fields', f.id, `${f.label} has the same name or key as ${clash.label}.`);
    if ((f.type === 'dropdown' || f.type === 'multi') && !f.listId && !f.options?.length) err('Fields', f.id, `${f.label} needs a list of values.`);
    if (f.listId && !sets.has(f.listId)) err('Fields', f.id, `${f.label} uses a picklist that no longer exists.`);
    if (f.type === 'lookup' && !f.target) err('Fields', f.id, `${f.label}: choose what it points to.`);
    if (f.rules) {
      const r = f.rules;
      if (r.pattern) { try { new RegExp(r.pattern); } catch { err('Fields', f.id, `${f.label}: the pattern is not a valid pattern.`); } }
      if (r.minLength !== undefined && r.maxLength !== undefined && r.minLength > r.maxLength) err('Fields', f.id, `${f.label}: the shortest length is more than the longest.`);
      if (r.min !== undefined && r.max !== undefined && r.min > r.max) err('Fields', f.id, `${f.label}: the lowest value is more than the highest.`);
    }
    if (f.type === 'rollup' && f.rollup?.where && !moduleFields(f.rollup.module, s.customFieldDefs).some((x) => x.key === f.rollup!.where!.field)) {
      err('Fields', f.id, `${f.label} filters on a field that does not exist.`);
    }
    if (f.type === 'rollup') {
      if (!f.rollup) err('Fields', f.id, `${f.label}: choose what it adds up.`);
      else if (f.rollup.op !== 'count' && !moduleFields(f.rollup.module, s.customFieldDefs).some((x) => x.key === f.rollup!.field)) {
        err('Fields', f.id, `${f.label} adds up a field that does not exist.`);
      }
    }
    if (f.type === 'auto' && !/\{0+\}/.test(f.autoFormat ?? '')) err('Fields', f.id, `${f.label}: the number pattern needs a counter such as {0000}.`);
    if (f.type === 'formula') {
      if (!f.formula?.trim()) err('Fields', f.id, `${f.label} has no formula.`);
      else {
        const names = formulaNames(f.module, s.customFieldDefs).filter((n) => n !== f.key && n !== f.label);
        const problem = checkFormula(f.formula, names);
        if (problem) err('Fields', f.id, `${f.label}: ${problem.message}.`);
      }
    }
    for (const rt of f.recordTypes ?? []) if (!rts.has(rt)) err('Fields', f.id, `${f.label} is limited to a record type that no longer exists.`);
    for (const rid of Object.keys(f.access ?? {})) if (!roles.has(rid)) err('Fields', f.id, `${f.label}: access is set for a role that no longer exists.`);
  }
  // Formula fields reading each other in a circle never finish.
  for (const f of s.customFieldDefs.filter((x) => x.type === 'formula' && x.formula)) {
    const byName = new Map(s.customFieldDefs.filter((x) => x.module === f.module).flatMap((x) => [[formulaName(x.key), x], [formulaName(x.label), x]] as const));
    const stack = [f];
    const seen = new Set<string>();
    while (stack.length) {
      const cur = stack.pop()!;
      let refs: Set<string>;
      try { refs = formulaRefs(parseFormula(cur.formula ?? '')); } catch { continue; }
      for (const r of refs) {
        const next = byName.get(formulaName(r));
        if (!next || next.type !== 'formula') continue;
        if (next.id === f.id) { err('Fields', f.id, `${f.label} reads itself through other formulas.`); stack.length = 0; break; }
        if (!seen.has(next.id)) { seen.add(next.id); stack.push(next); }
      }
    }
  }
  // A field that is going away must not be in use.
  const keep = new Set(s.customFieldDefs.map((f) => f.id));
  for (const gone of live.customFieldDefs.filter((f) => !keep.has(f.id))) {
    const uses = fieldUsage(gone.module, gone, s, gone.id).filter((u) => u.kind !== 'Layout');
    if (uses.length) err('Fields', gone.id, `${gone.label} cannot be deleted: it is used in ${uses.map((u) => `${u.kind.toLowerCase()} ${u.name}`).join(', ')}.`);
  }

  // Roles
  for (const old of live.roleDefs.filter((r) => r.isSystem)) {
    if (!roles.has(old.id)) err('Roles', old.id, `${old.name} is a built-in role and cannot be deleted.`);
  }
  for (const r of s.roleDefs) {
    if (s.roleDefs.some((o) => o.id !== r.id && o.name.toLowerCase() === r.name.toLowerCase())) err('Roles', r.id, `Two roles are called ${r.name}.`);
  }
  for (const u of store.users.all()) {
    if (u.roleId && !roles.has(u.roleId)) err('Roles', u.roleId, `${u.name} has a role that is being deleted. Give them another role first.`);
    if (u.branchId && !units.has(u.branchId)) err('Branches', u.branchId, `${u.name} is in a branch that is being deleted. Move them first.`);
    if (u.teamId && !units.has(u.teamId)) err('Branches', u.teamId, `${u.name} is in a team that is being deleted. Move them first.`);
  }

  // Branches and teams
  const parentKind = { region: null, branch: 'region', team: 'branch' } as const;
  for (const u of s.orgUnits) {
    const want = parentKind[u.kind];
    const parent = u.parentId ? units.get(u.parentId) : undefined;
    if (want === null && u.parentId) err('Branches', u.id, `${u.name}: a region sits at the top.`);
    if (want && (!parent || parent.kind !== want)) err('Branches', u.id, `${u.name}: a ${u.kind} belongs to a ${want}.`);
    if (u.managerId && !users.has(u.managerId)) err('Branches', u.id, `${u.name}: its manager is not a user of this bank.`);
    if (u.kind === 'branch' && !u.managerId) warn('Branches', u.id, `${u.name} has no branch manager; its approvals go to the region head.`);
    if (u.kind === 'branch' && u.code && s.orgUnits.some((o) => o.id !== u.id && o.kind === 'branch' && o.code === u.code)) err('Branches', u.id, `Two branches have the code ${u.code}.`);
  }

  // Rules
  for (const r of s.setupRules) {
    const names = new Set(formulaNames(r.module, s.customFieldDefs).map(formulaName));
    for (const extra of ['recordtype', 'layout', 'newstage', 'newstatus', 'oldstage']) names.add(extra);
    const layoutNames = new Set(store.pageLayouts.all().filter((l) => l.module === r.module).map((l) => l.name.toLowerCase()));
    for (const l of r.layouts ?? []) {
      if (!layoutNames.has(l.toLowerCase())) err('Rules', r.id, `${r.name}: there is no ${r.module} layout called ${l}.`);
    }
    if (new Set((r.layouts ?? []).map((l) => l.toLowerCase())).size !== (r.layouts ?? []).length) err('Rules', r.id, `${r.name} lists the same layout twice.`);
    for (const c of r.conditions.filter((x) => formulaName(x.field) === 'layout' && x.value)) {
      for (const v of c.value!.split(/,|\bor\b/i).map((x) => x.trim()).filter(Boolean)) {
        if (!layoutNames.has(v.toLowerCase())) err('Rules', r.id, `${r.name}: there is no ${r.module} layout called ${v}.`);
      }
    }
    if (r.kind === 'approval' && !['stage-enter', 'stage-leave', 'delete'].includes(r.when.event)) {
      err('Rules', r.id, `${r.name}: approvals are asked when a record moves stage or is deleted.`);
    }
    if (r.kind === 'stage' && !['stage-enter', 'stage-leave'].includes(r.when.event)) err('Rules', r.id, `${r.name}: a stage control runs when a record enters or leaves a stage.`);
    if (r.kind === 'assignment' && r.when.event !== 'create') err('Rules', r.id, `${r.name}: an assignment runs when a record is created.`);
    if (r.kind === 'duplicate' && !['create', 'save'].includes(r.when.event)) err('Rules', r.id, `${r.name}: a duplicate check runs when a record is created or saved.`);
    for (const c of r.conditions) {
      if (!names.has(formulaName(c.field))) err('Rules', r.id, `${r.name}: there is no field called ${c.field}.`);
      if (!['is empty', 'is not empty'].includes(c.op) && !c.value?.trim()) err('Rules', r.id, `${r.name}: "${c.field} ${c.op}" needs a value.`);
    }
    if (r.formula) {
      const problem = checkFormula(r.formula, formulaNames(r.module, s.customFieldDefs));
      if (problem) err('Rules', r.id, `${r.name}: ${problem.message}.`);
    }
    const need: Record<string, keyof typeof r.then> = { assignment: 'assign', duplicate: 'duplicate', validation: 'block', stage: 'block', approval: 'approval' };
    if (!r.then[need[r.kind]]) err('Rules', r.id, `${r.name}: say what happens (THEN).`);
    if ((r.when.event === 'stage-enter' || r.when.event === 'stage-leave') && !r.when.stage) err('Rules', r.id, `${r.name}: choose the stage.`);
    if (r.when.stage && (r.module === 'deals' || isOwnKey(r.module))) {
      const stages = s.statusCodeSets.find((x) => x.module === r.module && x.field === 'stage');
      if (stages && !stages.options.includes(r.when.stage)) err('Rules', r.id, `${r.name}: there is no stage called ${r.when.stage}.`);
    }
    const a = r.then.assign;
    if (a?.teamId && units.get(a.teamId)?.kind !== 'team') err('Rules', r.id, `${r.name} assigns to a team that does not exist.`);
    if (a && !a.teamId && !a.userIds?.length) err('Rules', r.id, `${r.name}: choose who gets the records.`);
    for (const uid of a?.userIds ?? []) if (!users.has(uid)) err('Rules', r.id, `${r.name} assigns to someone who is not a user of this bank.`);
    const ap = r.then.approval;
    for (const rid of [...(ap?.approverRoleIds ?? []), ...(ap?.escalateRoleId ? [ap.escalateRoleId] : []), ...(r.then.block?.exceptRoleIds ?? [])]) {
      if (!roles.has(rid)) err('Rules', r.id, `${r.name} names a role that no longer exists.`);
    }
    for (const rid of [...(ap?.approverRoleIds ?? []), ...(ap?.escalateRoleId ? [ap.escalateRoleId] : [])]) {
      const role = roles.get(rid);
      if (role && (role.baseRole ?? (rid === 'role-viewer' ? 'viewer' : 'rep')) === 'viewer') err('Rules', r.id, `${r.name}: ${role.name} signs in read-only, so it cannot approve. Choose another role.`);
    }
  }
  return out;
}

/* ---------- publishing ---------- */

/** Makes a snapshot the bank's live setup. Values of deleted fields are removed from records. */
export function applySnapshot(s: SetupSnapshot) {
  const keep = new Set(s.customFieldDefs.map((f) => f.id));
  // A deleted module's records wait with their values: it can be restored for 30 days (ownSetup.ts).
  const stays = (m: string) => !isOwnKey(m) || (s.modules ?? []).some((x) => x.id === m);
  for (const gone of store.customFieldDefs.all().filter((f) => !keep.has(f.id) && stays(f.module))) {
    const collection = (store as any)[gone.module] as { all: () => { id: string; customFields?: Record<string, unknown> }[]; update: (id: string, patch: object) => unknown };
    for (const r of collection.all()) {
      if (r.customFields && gone.key in r.customFields) {
        const rest = { ...r.customFields };
        delete rest[gone.key];
        collection.update(r.id, { customFields: rest });
      }
    }
    store.layouts.all().forEach((l) => {
      if (l.fieldIds.includes(gone.id)) store.layouts.update(l.id, { fieldIds: l.fieldIds.filter((x) => x !== gone.id) });
    });
  }
  const copy = structuredClone(s);
  moveRenamedValues(copy.statusCodeSets);
  for (const set of copy.statusCodeSets) delete set.renames;
  store.statusCodeSets.seed(copy.statusCodeSets);
  store.customFieldDefs.seed(copy.customFieldDefs);
  store.recordTypes.seed(copy.recordTypes);
  store.roleDefs.seed(copy.roleDefs);
  store.orgUnits.seed(copy.orgUnits);
  store.setupRules.seed(copy.setupRules);
}

/**
 * Renamed values move the records that hold them, when the admin chose to (fix batch 3, P7):
 * the built-in field, and custom picklists that use the list.
 */
export function moveRenamedValues(sets: StatusCodeSet[]): number {
  let moved = 0;
  const col = (m: string) => (store as unknown as Record<string, { all?: () => Record<string, unknown>[]; update?: (id: string, patch: Record<string, unknown>) => unknown }>)[m];
  for (const set of sets) {
    const renames = Object.entries(set.renames ?? {}).filter(([from, r]) => r.move && r.to !== from);
    if (!renames.length) continue;
    const map = new Map(renames.map(([from, r]) => [from, r.to]));
    const listFields = (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.listId === set.id);
    const modules = new Set([set.module, ...listFields.map((d) => d.module)]);
    for (const m of modules) {
      const c = col(m);
      if (!c?.all || !c.update) continue;
      for (const r of c.all()) {
        const patch: Record<string, unknown> = {};
        if (m === set.module && typeof r[set.field] === 'string' && map.has(r[set.field] as string)) patch[set.field] = map.get(r[set.field] as string);
        const cf = r.customFields as Record<string, unknown> | undefined;
        if (cf) {
          let changed = false;
          const next = { ...cf };
          for (const d of listFields.filter((x) => x.module === m)) {
            const v = next[d.key];
            if (typeof v === 'string' && map.has(v)) { next[d.key] = map.get(v); changed = true; }
            if (Array.isArray(v) && v.some((x) => map.has(x))) { next[d.key] = v.map((x) => map.get(x) ?? x); changed = true; }
          }
          if (changed) patch.customFields = next;
        }
        if (Object.keys(patch).length) { c.update(r.id as string, patch); moved++; }
      }
    }
  }
  return moved;
}

/** Rules saved before rules had layouts or a description count the same as ones with none. */
function sameShape<T extends object>(x: T): T {
  const r = x as { layouts?: string[]; description?: string };
  return { ...x, layouts: r.layouts?.length ? r.layouts : undefined, description: r.description || undefined } as T;
}

/** A short list of what changed between two snapshots, for the version history. */
export function diffSnapshots(before: SetupSnapshot, after: SetupSnapshot): { change: 'add' | 'change' | 'remove'; area: string; name: string }[] {
  const out: { change: 'add' | 'change' | 'remove'; area: string; name: string }[] = [];
  const areas: [keyof SetupSnapshot, string][] = [
    ['modules', 'Modules'], ['statusCodeSets', 'Picklists'], ['customFieldDefs', 'Fields'], ['recordTypes', 'Record types'],
    ['roleDefs', 'Roles'], ['orgUnits', 'Branches & teams'], ['setupRules', 'Rules'],
  ];
  for (const [key, area] of areas) {
    // A built-in module the bank renames or moves is a change, not a new one: compare it with how it comes.
    const rows = (s: SetupSnapshot) => (key === 'modules' ? allModuleDefs(s.modules ?? []) : s[key] ?? []) as { id: string }[];
    const a = new Map(rows(before).map((x) => [x.id, sameShape(x)]));
    const b = new Map(rows(after).map((x) => [x.id, sameShape(x)]));
    const label = (x: any) => (key === 'modules' ? x.name : x.label ?? x.name) ?? x.id;
    for (const [k, x] of b) {
      if (!a.has(k)) out.push({ change: 'add', area, name: label(x) });
      else if (stableJson(a.get(k)) !== stableJson(x)) out.push({ change: 'change', area, name: label(x) });
    }
    for (const [k, x] of a) if (!b.has(k)) out.push({ change: 'remove', area, name: label(x) });
  }
  return out;
}
