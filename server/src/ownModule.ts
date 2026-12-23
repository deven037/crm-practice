/**
 * Modules a bank makes itself (Setup › Modules, design/v3/modules.html): what one is made of, what can be
 * switched on or off in it, and the checks before it is saved. Also what a bank changed about the
 * built-in modules: their name, menu group, place and whether they show.
 *
 * Its fields, links, stages, access and rules are kept where every module's are (Setup's fields, picklists,
 * roles and rules), so everything that works on those works on it.
 *
 * The app and the server build separately, so this file exists twice: src/ownModule.ts and
 * server/src/ownModule.ts. The two must be identical (src/ownModule.test.ts checks).
 */
import { type Area, CRM_MODULES, type ModuleEntry, OWN_PREFIX, setBankEntries } from './modules.js';

export const MODULE_GROUPS = ['Customers', 'Sales', 'Service'] as const;
export type ModuleGroup = (typeof MODULE_GROUPS)[number];
export const OWN_LIMITS = { modules: 15, fields: 100, links: 5, stages: 20, toolLinks: 5, top: 4, under: 3, dateDays: 30 };
export const OWN_COLORS = ['#2f6fe0', '#1f9d63', '#c98a12', '#6d4fd6', '#0f97a8', '#d33a3a', '#d9467a', '#5a6272'];

/** What a bank changed about a built-in module. */
export interface ModuleSetting {
  id: string;
  own: false;
  name: string;
  one: string;
  group: ModuleGroup;
  order: number;
  hidden: boolean;
}

export type StageKind = 'open' | 'good' | 'bad';
export interface OwnStage {
  name: string;
  kind: StageKind;
  /** 'managers': only managers and admins may move a record here. */
  who: '' | 'managers';
  /** The key of the field that must be filled in first. */
  need: string;
}

/** What the builder knows about a field beyond Setup's own settings. */
export interface OwnField {
  /** A column of the list to start with. */
  list?: boolean;
  /** Text typed in a large box. */
  long?: boolean;
  /** The value a new record starts with ('today' for a date, 'true' for yes/no). */
  def?: string;
  /** No two records may have the same value. */
  uniq?: boolean;
  /** Cannot be changed once the record is saved. */
  lock?: boolean;
  /** The section or tab of the form it is in; empty = Basics. */
  section?: string;
  /** A link: what happens to this record when the one it points at is deleted. */
  onDelete?: 'block' | 'clear';
}

export type ShowAs = 'page' | 'table' | 'board';
export type ToolKey = 'settings' | 'layouts' | 'fields' | 'picklists' | 'rules' | 'import' | 'access';
export interface OwnConfig {
  views: boolean;
  modes: Record<ShowAs, boolean>;
  first: ShowAs;
  figures: boolean;
  /** The number or money field added up; empty = the first money field. */
  sum: string;
  sortKey: string;
  sortDir: 'asc' | 'desc';
  filter: boolean;
  bulk: boolean;
  export: boolean;
  form: 'page' | 'panel';
  split: 'one' | 'sections' | 'tabs';
  next: boolean;
  tasks: boolean;
  notes: boolean;
  docs: boolean;
  top: string[];
  under: string[];
  /** A record may go back to an earlier stage. */
  back: boolean;
  /** Ask why when a record is closed. */
  reason: boolean;
  /** Warn after this many days in one open stage; 0 = no warning. */
  warn: number;
  owner: 'one' | 'team' | 'none';
  /** 'maker', 'turns' or a person's id. */
  give: string;
  branch: boolean;
  tellNew: boolean;
  tellStage: boolean;
  /** A date field whose coming up is told to the owner, and how many days before. */
  tellDate: string;
  tellDays: number;
  search: boolean;
  reports: boolean;
  cards: boolean;
  flow: boolean;
  studio: boolean;
  /** The date field the calendar shows each record on; empty = not shown. */
  calendar: string;
  toolbox: boolean;
  tools: Record<ToolKey, boolean>;
  links: { label: string; url: string }[];
}

export interface OwnModule extends Omit<ModuleSetting, 'own'> {
  own: true;
  icon: string;
  color: string;
  /** What each record is called: a number the CRM gives, or a name people type. */
  by: 'number' | 'name';
  label: string;
  /** e.g. LK-0000: the zeros become the number. */
  format: string;
  /** In order; kept in step with the module's stage list in Setup › Picklists. */
  stages: OwnStage[];
  fields: Record<string, OwnField>;
  cfg: OwnConfig;
  createdAt: string;
}
export type ModuleDef = ModuleSetting | OwnModule;

export const TOOLS: [ToolKey, string][] = [
  ['settings', 'Module settings'], ['layouts', 'Customise page layout'], ['fields', 'Fields'], ['picklists', 'Picklists & stages'],
  ['rules', 'Rules'], ['import', 'Import'], ['access', 'Who can do what'],
];

/** Everything on: how a new module starts ("Full module"). */
export function fullConfig(): OwnConfig {
  return {
    views: true, modes: { page: true, table: true, board: true }, first: 'page', figures: true, sum: '', sortKey: '', sortDir: 'asc', filter: true, bulk: true, export: true,
    form: 'page', split: 'one', next: true, tasks: true, notes: true, docs: true, top: [], under: [],
    back: true, reason: false, warn: 0, owner: 'one', give: 'maker', branch: true,
    tellNew: true, tellStage: true, tellDate: '', tellDays: 7,
    search: true, reports: true, cards: true, flow: true, studio: true, calendar: '',
    toolbox: true, tools: { settings: true, layouts: true, fields: true, picklists: true, rules: true, import: true, access: true }, links: [],
  };
}
/** "Simple list": the same module with the extras off. What it is made of (owner, branch, links) stays. */
export function simpleConfig(c: OwnConfig): OwnConfig {
  return {
    ...c, views: false, modes: { page: false, table: true, board: false }, first: 'table', figures: false, filter: true, bulk: false,
    form: 'panel', split: 'one', next: false, tasks: false, notes: true, docs: false, top: [], under: [],
    reason: false, warn: 0, tellNew: false, tellStage: false, tellDate: '', cards: false, flow: false, studio: false, calendar: '', toolbox: false,
  };
}

/* ---------- its place in the shared module list ---------- */

const OWN_AREAS: Area[] = ['fields', 'guard', 'views', 'documents', 'notes', 'studio', 'search', 'map', 'import', 'lists', 'about', 'layoutRule'];
/** Places a switch in the module turns off. Reports and cards read 'fields' and check their own switch. */
const SWITCH: Partial<Record<Area, (c: OwnConfig) => boolean>> = {
  views: (c) => c.views, documents: (c) => c.docs, notes: (c) => c.notes, studio: (c) => c.studio, search: (c) => c.search,
};

/** /m/lockers for x_lockers. */
export const ownPath = (key: string) => `/m/${key.slice(OWN_PREFIX.length)}`;
export const ownKeyOf = (slug: string | undefined) => `${OWN_PREFIX}${slug ?? ''}`;

function entryOf(m: OwnModule): ModuleEntry {
  const at: ModuleEntry['at'] = {};
  for (const a of OWN_AREAS) if (!SWITCH[a] || SWITCH[a]!(m.cfg)) at[a] = 100 + m.order;
  return {
    key: m.id, name: m.name, one: m.one.toLowerCase(), path: ownPath(m.id), title: 'name', numbered: m.by === 'number', color: m.color,
    ...(m.stages.length ? { stage: 'stage' } : {}), owner: m.cfg.owner === 'none' ? 'none' : 'field', branch: m.cfg.branch ? 'own' : 'none', at, own: true, hidden: m.hidden,
  };
}

const entriesCache = new WeakMap<object, ReadonlyMap<string, ModuleEntry>>();
export function entriesOf(defs: readonly ModuleDef[]): ReadonlyMap<string, ModuleEntry> {
  const had = entriesCache.get(defs);
  if (had) return had;
  const base = new Map<string, ModuleEntry>(CRM_MODULES.map((m) => [m.key, m]));
  const out = new Map<string, ModuleEntry>();
  for (const d of defs) {
    if (d.own) out.set(d.id, entryOf(d));
    else { const b = base.get(d.id); if (b) out.set(d.id, { ...b, name: d.name, one: d.one.toLowerCase(), hidden: d.hidden }); }
  }
  entriesCache.set(defs, out);
  return out;
}

let read: () => readonly ModuleDef[] = () => [];
let instead: readonly ModuleDef[] | null = null;
const defsNow = () => instead ?? read();
setBankEntries(() => entriesOf(defsNow()));
/** Where this bank's module settings are read from (the store). */
export function setModuleDefs(source: () => readonly ModuleDef[]): void { read = source; }
/** Runs fn as if these were the bank's modules: checks on a Setup draft. fn must not wait for anything. */
export function withModules<T>(defs: readonly ModuleDef[], fn: () => T): T {
  const was = instead;
  instead = defs;
  try { return fn(); } finally { instead = was; }
}

export const moduleDefs = (): readonly ModuleDef[] => defsNow();
export const ownModules = (): OwnModule[] => defsNow().filter((m): m is OwnModule => m.own).sort((a, b) => a.order - b.order);
export const ownModule = (key: string | null | undefined): OwnModule | undefined => defsNow().find((m): m is OwnModule => m.own && m.id === key);
/** Whether one of its switches is on. Built-in modules have none, so they always answer yes. */
export const featureOn = (key: string, name: 'reports' | 'cards' | 'flow' | 'export'): boolean => ownModule(key)?.cfg[name] ?? true;

/* ---------- built-in modules ---------- */

const PLACE: Record<string, [ModuleGroup, number]> = {
  leads: ['Customers', 0], contacts: ['Customers', 1], accounts: ['Customers', 2],
  deals: ['Sales', 0], quotes: ['Sales', 1], products: ['Sales', 2], campaigns: ['Sales', 3],
  tasks: ['Service', 0], tickets: ['Service', 2],
};
/** Contacts and Accounts stay in the menu: other modules depend on them. Tasks is part of every record page. */
export const NEVER_HIDDEN = ['contacts', 'accounts', 'tasks'];
/** A built-in module as it comes. */
export function builtInSetting(key: string): ModuleSetting | undefined {
  const m = CRM_MODULES.find((x) => x.key === key), p = PLACE[key];
  return m && p ? { id: key, own: false, name: m.name, one: m.one, group: p[0], order: p[1], hidden: false } : undefined;
}
/** Every module on the Modules page and in the menu: the built-in ones (as the bank set them) and its own, in order. */
export function allModuleDefs(defs: readonly ModuleDef[]): ModuleDef[] {
  const set = new Map(defs.map((d) => [d.id, d]));
  const list: ModuleDef[] = [...Object.keys(PLACE).map((k) => set.get(k) ?? builtInSetting(k)!), ...defs.filter((d) => d.own)];
  return list.map((d, i) => ({ d, i })).sort((a, b) => a.d.order - b.d.order || a.i - b.i).map((x) => x.d);
}

/* ---------- its own fields ---------- */

export interface CoreField { key: string; label: string; type: string }
/** The fields every record of the module has, besides the ones made for it. */
export function ownCoreFields(m: OwnModule): CoreField[] {
  return [
    { key: 'name', label: m.label || 'Name', type: 'text' },
    ...(m.stages.length ? [{ key: 'stage', label: 'Stage', type: 'dropdown' }] : []),
    ...(m.cfg.owner !== 'none' ? [{ key: 'ownerId', label: 'Owner', type: 'lookup' }] : []),
    ...(m.cfg.next ? [{ key: 'nextStep', label: 'Next step', type: 'text' }] : []),
    { key: 'createdAt', label: 'Created', type: 'date' },
  ];
}
/** The ones people fill in on New and Edit. */
export const ownFormKeys = (m: OwnModule): string[] => ownCoreFields(m).map((f) => f.key).filter((k) => k !== 'createdAt');

/** LK-0000 and 7 give LK-0007. */
export function numbered(format: string, n: number): string {
  return format.replace(/0+$/, (z) => String(n).padStart(z.length, '0'));
}
/** The number inside a name the pattern gave, or 0. */
export function numberIn(format: string, name: string): number {
  const head = format.replace(/0+$/, '');
  const tail = name.startsWith(head) ? name.slice(head.length) : '';
  return /^\d+$/.test(tail) ? Number(tail) : 0;
}

/* ---------- stages ---------- */

export const stageOf = (m: OwnModule, name: unknown): OwnStage | undefined => m.stages.find((s) => s.name === name);
export const firstStage = (m: OwnModule): string => m.stages[0]?.name ?? '';
export const MEANING: Record<StageKind, 'won' | 'closed' | undefined> = { open: undefined, good: 'won', bad: 'closed' };
export const kindOf = (meaning: string | undefined): StageKind => (meaning === 'won' ? 'good' : meaning ? 'bad' : 'open');

/** Whole days a record has been in its stage, when that is longer than the bank expects; otherwise 0. */
export function stuckDays(m: OwnModule, r: { stage?: string | null; stageAt?: string | null; createdAt?: string }, now = Date.now()): number {
  if (!m.cfg.warn || stageOf(m, r.stage)?.kind !== 'open') return 0;
  const days = Math.floor((now - Date.parse(r.stageAt ?? r.createdAt ?? '')) / 86_400_000);
  return days > m.cfg.warn ? days : 0;
}

/* ---------- checks ---------- */

/** The parts of Setup a module is made of, for the checks. */
export interface ModuleParts {
  fields: { key: string; label: string; type: string; options?: string[]; listId?: string; target?: string }[];
  /** Per role: the levels it has here. */
  levels: { role: string; scopes: Record<string, string> | undefined }[];
  /** The other modules, by the names people see. */
  others: { name: string; one: string }[];
}

/** What stops a module being published, in plain words. */
export function moduleProblems(m: OwnModule, p: ModuleParts): string[] {
  const out: string[] = [];
  const low = (s: string) => s.trim().toLowerCase();
  if (!m.one.trim() || !m.name.trim()) out.push('Give the module a name, for one record and for many.');
  else {
    const taken = new Set(p.others.flatMap((o) => [low(o.name), low(o.one)]));
    if (taken.has(low(m.name)) || taken.has(low(m.one))) out.push('Another module already uses this name.');
  }
  if (!m.label.trim()) out.push('Say what the name or number of a record is called.');
  if (m.by === 'number' && !/0{3,}$/.test(m.format)) out.push('End the number pattern with at least three zeros, for example LK-0000.');
  const labels = p.fields.map((f) => low(f.label));
  if (labels.some((l) => !l)) out.push('Every field needs a name.');
  const own = ownCoreFields(m).map((f) => low(f.label));
  const twice = labels.filter((l, i) => l && (labels.indexOf(l) !== i || own.includes(l)));
  if (twice.length) out.push(`Two fields have the same name: ${twice[0]}.`);
  for (const f of p.fields) if ((f.type === 'dropdown' || f.type === 'multi') && !f.listId && !f.options?.length) out.push(`${f.label || 'A dropdown'}: add at least one choice.`);
  const links = p.fields.filter((f) => f.type === 'lookup' && f.target !== 'users');
  if (links.length > OWN_LIMITS.links) out.push(`A module can have up to ${OWN_LIMITS.links} links.`);
  if (p.fields.length > OWN_LIMITS.fields) out.push(`A module can have up to ${OWN_LIMITS.fields} fields.`);
  if (m.stages.length === 1) out.push('Use at least two stages, or none.');
  if (m.stages.some((s) => !s.name.trim())) out.push('Every stage needs a name.');
  const names = m.stages.map((s) => low(s.name)).filter(Boolean);
  if (new Set(names).size < names.length) out.push('Two stages have the same name.');
  if (m.stages.length > 1 && !m.stages.some((s) => s.kind === 'open')) out.push('Keep at least one stage that is still open.');
  const keys = new Set([...p.fields.map((f) => f.key), 'ownerId', 'nextStep']);
  for (const s of m.stages) if (s.need && !keys.has(s.need)) out.push(`${s.name || 'A stage'}: the field that must be filled in first is gone.`);
  const c = m.cfg;
  const uses = (level: string) => p.levels.some((l) => Object.values(l.scopes ?? {}).includes(level));
  if (c.owner === 'none' && uses('own')) out.push('Nobody owns these records, so change “Own” in step 6 to None, Branch or All.');
  if (!c.branch && uses('branch')) out.push('These records have no branch, so change “Branch” in step 6 to None, Own or All.');
  if (!c.modes.page && !c.modes.table && !(c.modes.board && m.stages.length)) out.push('Keep at least one way to show the module page.');
  if (c.links.some((l) => !l.label.trim() || !/^https:\/\/[^\s]+\.[^\s]+$/.test(l.url.trim()))) out.push('Each ToolBox link needs a name and an address starting with https://.');
  return out;
}

/** The ways the module page can show, in order; a board needs stages. */
export const showsAs = (m: OwnModule): ShowAs[] => (['page', 'table', 'board'] as ShowAs[]).filter((k) => m.cfg.modes[k] && (k !== 'board' || m.stages.length > 0));
export const opensAs = (m: OwnModule): ShowAs => { const l = showsAs(m); return l.includes(m.cfg.first) ? m.cfg.first : l[0] ?? 'table'; };

/** A key for a new module: x_loan_applications, with a number when it is taken. */
export function newModuleKey(name: string, taken: readonly string[]): string {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'module';
  let key = `${OWN_PREFIX}${slug}`;
  for (let n = 2; taken.includes(key); n++) key = `${OWN_PREFIX}${slug}-${n}`;
  return key;
}
