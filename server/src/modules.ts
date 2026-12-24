/**
 * The one list of the CRM's modules: what each is called, where it opens, and which screens list it.
 * Every page, check and menu reads it, so a module is described once.
 *
 * The app and the server build separately, so this file exists twice: src/modules.ts and
 * server/src/modules.ts. The two must be identical (src/modules.test.ts checks). It imports nothing.
 *
 * A module's own fields, pages and routes are not here: they stay with the module.
 */

/** The places that list modules. */
export type Area =
  /** Setup's fields, layouts and rules; reports and cards. */
  | 'fields'
  /** Records are guarded by role (server/src/access.ts). */
  | 'guard'
  | 'views' | 'documents' | 'notes' | 'studio' | 'search'
  /** Setup's module map, and the lists that follow its order. */
  | 'map'
  | 'import'
  /** Picklists and stages may belong to it. */
  | 'lists'
  /** Activities, tasks and meetings can be about its records. */
  | 'about'
  /** A rule may ask which layout a record was made with. */
  | 'layoutRule';

export interface ModuleEntry {
  key: string;
  /** "Leads", and one of them in a sentence: "lead". */
  name: string;
  one: string;
  path: string;
  /** The field that names a record. */
  title: string;
  /** The CRM gives the title itself (a quote number), so nobody has to type it. */
  numbered?: boolean;
  color: string;
  /** The field its records move through. */
  stage?: string;
  /** The field other modules use to point at it. */
  link?: string;
  /** Who a record belongs to: its owner field, its account's owner, or nobody. */
  owner: 'field' | 'account' | 'none';
  /** Its branch: its own, its account's, its owner's, or none. */
  branch: 'own' | 'account' | 'owner' | 'none';
  /** The places that list it, and its position in each. A place left out does not list it. */
  at: Partial<Record<Area, number>>;
  /** A module the bank made itself (Setup › Modules, ownModule.ts). */
  own?: boolean;
  /** Left out of the side menu, search and the lists people pick a module from. Its records stay. */
  hidden?: boolean;
}

export const CRM_MODULES = [
  {
    key: 'leads', name: 'Leads', one: 'lead', path: '/leads', title: 'name', color: '#2f6fe0', stage: 'status', owner: 'field', branch: 'own',
    at: { fields: 1, guard: 1, views: 1, documents: 1, notes: 1, studio: 1, search: 1, map: 1, import: 1, lists: 1, about: 4, layoutRule: 1 },
  },
  {
    key: 'contacts', name: 'Contacts', one: 'contact', path: '/contacts', title: 'name', color: '#0f97a8', link: 'contactId', owner: 'account', branch: 'account',
    at: { fields: 2, guard: 2, views: 2, documents: 2, notes: 2, studio: 2, search: 2, map: 2, import: 2, about: 2, layoutRule: 2 },
  },
  {
    key: 'accounts', name: 'Accounts', one: 'account', path: '/accounts', title: 'name', color: '#6d4fd6', link: 'accountId', owner: 'field', branch: 'own',
    at: { fields: 3, guard: 3, views: 3, documents: 3, notes: 3, studio: 3, search: 3, map: 3, import: 3, lists: 8, about: 3, layoutRule: 3 },
  },
  {
    key: 'deals', name: 'Deals', one: 'deal', path: '/deals', title: 'name', color: '#1f9d63', stage: 'stage', link: 'dealId', owner: 'field', branch: 'own',
    at: { fields: 4, guard: 4, views: 4, documents: 4, notes: 4, studio: 4, search: 4, map: 4, import: 4, lists: 2, about: 1 },
  },
  {
    key: 'products', name: 'Products', one: 'product', path: '/products', title: 'name', color: '#b8860b', link: 'productId', owner: 'none', branch: 'none',
    at: { fields: 5, guard: 5, views: 5, documents: 7, notes: 6, studio: 7, search: 7, map: 6, import: 5, lists: 6, layoutRule: 4 },
  },
  {
    // Tickets have no Notes card: they keep their own conversation.
    key: 'tickets', name: 'Tickets', one: 'ticket', path: '/tickets', title: 'subject', color: '#d33a3a', stage: 'status', owner: 'field', branch: 'own',
    at: { fields: 6, guard: 6, views: 6, documents: 5, studio: 5, search: 5, map: 8, import: 6, lists: 5 },
  },
  {
    key: 'campaigns', name: 'Campaigns', one: 'campaign', path: '/campaigns', title: 'name', color: '#d9467a', stage: 'status', link: 'campaignId', owner: 'field', branch: 'own',
    at: { fields: 7, guard: 7, views: 8, documents: 8, notes: 7, studio: 6, search: 8, map: 7, lists: 3, layoutRule: 5 },
  },
  {
    key: 'quotes', name: 'Quotes', one: 'quote', path: '/quotes', title: 'quoteNumber', numbered: true, color: '#7a4fd6', stage: 'status', owner: 'field', branch: 'own',
    at: { fields: 8, guard: 8, views: 7, documents: 6, notes: 5, studio: 8, search: 6, map: 5, lists: 7 },
  },
  {
    key: 'tasks', name: 'Tasks', one: 'task', path: '/tasks', title: 'title', color: '#c98a12', owner: 'field', branch: 'owner',
    at: { guard: 9, views: 9, search: 10, lists: 9 },
  },
  {
    key: 'meetings', name: 'Meetings', one: 'meeting', path: '/calendar', title: 'title', color: '#0e7c8a', owner: 'field', branch: 'owner',
    at: { guard: 10, search: 9 },
  },
  {
    key: 'activities', name: 'Activity', one: 'activity', path: '/activity', title: 'text', color: '#5a6272', owner: 'field', branch: 'owner',
    at: { views: 10, lists: 4 },
  },
] as const satisfies readonly ModuleEntry[];

type Entry = (typeof CRM_MODULES)[number];
export type ModuleKey = Entry['key'];
/** The modules one place lists: ModuleIn<'notes'> leaves tickets out. */
export type ModuleIn<A extends Area> = Extract<Entry, { at: Record<A, number> }>['key'];

const ENTRIES: readonly ModuleEntry[] = CRM_MODULES;
const BY_KEY = new Map(ENTRIES.map((m) => [m.key, m]));

/* ---------- modules a bank made itself, and what it renamed or hid ---------- */

/** Keys of modules a bank made start with this, so they never meet a built-in name or address. */
export const OWN_PREFIX = 'x_';
export const isOwnKey = (key: string | null | undefined): boolean => !!key && key.startsWith(OWN_PREFIX);

/** This bank's entries by key: its own modules, and built-in ones it renamed or hid. Set by ownModule.ts. */
let bankEntries: () => ReadonlyMap<string, ModuleEntry> = () => new Map();
export function setBankEntries(read: () => ReadonlyMap<string, ModuleEntry>): void { bankEntries = read; }

/** A module's entry, or undefined for a name that is not a module. */
export const moduleOf = (key: string | null | undefined): ModuleEntry | undefined => bankEntries().get(key ?? '') ?? BY_KEY.get(key ?? '');

/** The modules a place lists for this bank right now: the built-in ones, then its own. Read it when needed, never once at load. */
export function modulesNow(area: Area, withHidden = false): string[] {
  const own = [...bankEntries().values()].filter((m) => m.own && m.at[area] !== undefined).sort((a, b) => a.at[area]! - b.at[area]!).map((m) => m.key);
  return [...modulesIn(area), ...own].filter((k) => withHidden || !moduleOf(k)?.hidden);
}

/** The modules a place lists, in that place's order. */
export function modulesIn<A extends Area>(area: A): readonly [ModuleIn<A>, ...ModuleIn<A>[]] {
  return ENTRIES.filter((m) => m.at[area] !== undefined).sort((a, b) => a.at[area]! - b.at[area]!).map((m) => m.key) as unknown as [ModuleIn<A>, ...ModuleIn<A>[]];
}
export const isIn = <A extends Area>(area: A, key: string | null | undefined): key is ModuleIn<A> => moduleOf(key)?.at[area] !== undefined;

/** One of them, in a sentence: "lead". A name that is not a module loses its last s. */
export const oneOf = (key: string): string => moduleOf(key)?.one ?? key.replace(/s$/, '');
/** Many of them, in a sentence: "leads". */
export const manyOf = (key: string): string => moduleOf(key)?.name.toLowerCase() ?? key;
/** The same as oneOf, starting a line: "Lead". */
export const oneTitle = (key: string): string => oneOf(key).replace(/^./, (c) => c.toUpperCase());

/** Search calls each kind of result by the word for one: "lead". */
export type SearchOne = Extract<Entry, { at: { search: number } }>['one'];
export const SEARCH_ONES = modulesIn('search').map(oneOf) as unknown as readonly [SearchOne, ...SearchOne[]];

/** Fields that point at another module, by name: accountId → accounts. */
export const LINK_FIELDS: Readonly<Record<string, ModuleIn<'fields'>>> = Object.fromEntries(ENTRIES.filter((m) => m.link).map((m) => [m.link, m.key as ModuleIn<'fields'>]));
/** The field each module's records move through. */
export const STAGE_FIELDS: Readonly<Partial<Record<ModuleIn<'fields'>, string>>> = new Proxy(
  Object.fromEntries(ENTRIES.filter((m) => m.stage).map((m) => [m.key, m.stage])),
  { get: (t, key) => (typeof key === 'string' ? moduleOf(key)?.stage : Reflect.get(t, key)) },
);
/** Fields a record cannot be saved without, beyond those marked required in Setup. */
export const ALWAYS_NEEDED: Readonly<Record<ModuleKey, string[]>> = new Proxy({} as Record<ModuleKey, string[]>, {
  get: (_t, key) => { const m = typeof key === 'string' ? moduleOf(key) : undefined; return !m || m.numbered ? [] : [m.title]; },
});
