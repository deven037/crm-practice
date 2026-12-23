/**
 * Setup's side of the modules a bank makes itself (design/v3/modules.html): keeping a module and its parts
 * (fields, stage list, rules, record types, access, layouts) together through draft, publish, delete and restore.
 *
 * Deleting a module puts it in the recycle bin with its parts; its records stay in own_records, out of
 * sight, for as long as the module can be restored, and go when it goes for good (recycleBin.ts).
 */
import { store } from './db.js';
import { isOwnKey } from './modules.js';
import {
  type ModuleDef, type OwnField, type OwnModule, type OwnStage, OWN_LIMITS, builtInSetting, kindOf, ownFormKeys, withModules,
} from './ownModule.js';
import { conflict } from './errors.js';
import { openCategoriesTo } from './documents.js';
import { newId } from './db.js';
import type { BinEntry, CustomFieldDef, CustomFieldModule, LayoutPage, LayoutSection, ModuleScopes, PageLayout, RoleDef, SetupSnapshot, StatusCodeSet } from './types.js';

export const stageSetId = (key: string) => `status-${key}-stage`;
const ownIn = (mods: readonly ModuleDef[]) => mods.filter((m): m is OwnModule => m.own);

/* ---------- keeping a draft in step ---------- */

/** The stages as the module's stage list says, keeping who may move there and what must be filled in. */
function stagesFrom(set: StatusCodeSet | undefined, had: OwnStage[]): OwnStage[] {
  if (!set) return [];
  const left = had.filter((s) => !set.options.includes(s.name));
  return set.options.map((name, i) => {
    const same = had.find((s) => s.name === name)
      ?? left.find((s) => set.renames?.[s.name]?.to === name)
      ?? (had.length === set.options.length && left.includes(had[i]) ? had[i] : undefined);
    return { name, kind: kindOf(set.meanings?.[name]), who: same?.who ?? '', need: same?.need ?? '' };
  });
}

/**
 * A snapshot with nothing left over from modules that are not in it, each module's stages as its list has
 * them, and no switch pointing at a field that is gone. Built-in modules left as they come are not kept.
 */
export function tidySnapshot(s: SetupSnapshot): SetupSnapshot {
  const all = s.modules ?? [];
  const keys = new Set(ownIn(all).map((m) => m.id));
  const here = (m: string | undefined) => !isOwnKey(m) || keys.has(m!);
  const modules = all.filter((m) => {
    if (m.own) return true;
    const b = builtInSetting(m.id);
    return !!b && (b.name !== m.name || b.one !== m.one || b.group !== m.group || b.order !== m.order || m.hidden);
  }).map((m): ModuleDef => {
    if (!m.own) return m;
    const mine = s.customFieldDefs.filter((f) => f.module === (m.id as CustomFieldModule));
    const has = new Set(mine.map((f) => f.key));
    const stages = stagesFrom(s.statusCodeSets.find((x) => x.module === (m.id as never) && x.field === 'stage'), m.stages);
    const known = (k: string) => (!k || has.has(k) || ['name', 'stage', 'ownerId', 'nextStep', 'createdAt', 'stageAt'].includes(k) ? k : '');
    const fields: Record<string, OwnField> = {};
    for (const k of has) if (m.fields[k]) fields[k] = m.fields[k];
    const c = m.cfg;
    return {
      ...m, stages, fields,
      cfg: {
        ...c, sum: known(c.sum), sortKey: known(c.sortKey), tellDate: known(c.tellDate), calendar: known(c.calendar),
        top: c.top.filter(known).slice(0, OWN_LIMITS.top), under: c.under.filter(known).slice(0, OWN_LIMITS.under),
      },
    };
  });
  return {
    ...s,
    modules,
    statusCodeSets: s.statusCodeSets.filter((x) => here(x.module)),
    customFieldDefs: s.customFieldDefs.filter((x) => here(x.module)),
    recordTypes: s.recordTypes.filter((x) => here(x.module)),
    setupRules: s.setupRules.filter((x) => here(x.module)),
    roleDefs: s.roleDefs.map((r) => (r.scopes && Object.keys(r.scopes).some((k) => !here(k))
      ? { ...r, scopes: Object.fromEntries(Object.entries(r.scopes).filter(([k]) => here(k))) } : r)),
  };
}

/** An old Setup version from before own modules: today's modules and their parts stay as they are. */
export function carryOwn(old: Partial<SetupSnapshot>, live: SetupSnapshot): SetupSnapshot {
  const next = { ...live, ...old } as SetupSnapshot;
  if (old.modules) return next;
  const add = <T extends { module: string }>(rows: T[], from: T[]) => [...rows.filter((x) => !isOwnKey(x.module)), ...from.filter((x) => isOwnKey(x.module))];
  return {
    ...next,
    modules: live.modules ?? [],
    statusCodeSets: add(next.statusCodeSets, live.statusCodeSets),
    customFieldDefs: add(next.customFieldDefs, live.customFieldDefs),
    recordTypes: add(next.recordTypes, live.recordTypes),
    setupRules: add(next.setupRules, live.setupRules),
    roleDefs: next.roleDefs.map((r) => {
      const now = live.roleDefs.find((x) => x.id === r.id)?.scopes ?? {};
      const mine = Object.fromEntries(Object.entries(now).filter(([k]) => isOwnKey(k)));
      return Object.keys(mine).length ? { ...r, scopes: { ...r.scopes, ...mine } } : r;
    }),
  };
}

/* ---------- its page layout ---------- */

const MADE_BY = 'Module builder';
const layoutId = (key: string) => `layout-default-${key}`;
const categoryId = (key: string) => `cat-general-${key}`;

/** The pages a module starts with: its form in one page, sections or tabs, a Details card, and History. */
export function ownPages(m: OwnModule, defs: CustomFieldDef[]): LayoutPage[] {
  const core = ownFormKeys(m).filter((k) => k !== 'name');
  const first = m.by === 'name' ? ['name'] : [];
  const mine = defs.filter((d) => d.module === (m.id as CustomFieldModule));
  const groups = new Map<string, string[]>([['Basics', [...first]]]);
  for (const d of mine) {
    const at = m.cfg.split === 'one' ? 'Basics' : m.fields[d.key]?.section?.trim() || 'Basics';
    groups.set(at, [...(groups.get(at) ?? []), d.key]);
  }
  const names = [...groups.keys()];
  if (core.length) groups.set(names[0], [...groups.get(names[0])!, ...core]);
  const section = (title: string, i: number): LayoutSection => ({ id: `sec-${m.id}-${i}`, title, columns: 2, fields: groups.get(title)!.map((key) => ({ key })) });
  const filled = names.filter((n, i) => i === 0 || groups.get(n)!.length);
  const tabs = m.cfg.split === 'tabs'
    ? filled.map((n, i) => ({ id: `ptab-form-${m.id}-${i}`, name: n, roles: [], sections: [section(n, i)] }))
    : [{ id: `ptab-form-${m.id}-0`, name: 'Details', roles: [], sections: filled.map(section) }];
  const keys = [...first, ...mine.map((d) => d.key), ...core];
  return [
    { id: `page-form-${m.id}`, name: 'New/Edit', kind: 'form', tabs },
    { id: `page-detail-${m.id}`, name: 'Detail', kind: 'record', tabs: [{ id: `ptab-detail-${m.id}`, name: 'Overview', roles: [], cards: [{ id: `card-details-${m.id}`, kind: 'details', w: 12, h: 6, fields: keys }] }] },
    { id: `page-history-${m.id}`, name: 'History', kind: 'record', tabs: [{ id: `ptab-history-${m.id}`, name: 'All changes', roles: [], cards: [{ id: `card-history-${m.id}`, kind: 'history', w: 12, h: 8 }] }] },
  ];
}
const tabsOf = (pages: LayoutPage[]) => (pages.find((p) => p.kind === 'form')?.tabs ?? []).map((t) => ({ id: t.id, label: t.name, fieldKeys: (t.sections ?? []).flatMap((x) => x.fields.map((f) => f.key)) }));

/** Pages without fields that are gone, and with new ones at the end of the form and of the Details card. */
function fixPages(pages: LayoutPage[], gone: Set<string>, added: string[]): LayoutPage[] {
  const out = pages.map((p) => ({
    ...p,
    tabs: p.tabs.map((t) => ({
      ...t,
      ...(t.sections ? { sections: t.sections.map((x) => ({ ...x, fields: x.fields.filter((f) => !gone.has(f.key)) })) } : {}),
      ...(t.cards ? { cards: t.cards.map((c) => (c.fields ? { ...c, fields: c.fields.filter((k) => !gone.has(k)) } : c)) } : {}),
    })),
  }));
  if (added.length) {
    const has = new Set(out.flatMap((p) => p.tabs.flatMap((t) => (t.sections ?? []).flatMap((x) => x.fields.map((f) => f.key)))));
    const secs = out.find((p) => p.kind === 'form')?.tabs.flatMap((t) => t.sections ?? []);
    const last = secs?.[secs.length - 1];
    if (last) last.fields = [...last.fields, ...added.filter((k) => !has.has(k)).map((key) => ({ key }))];
    const card = out.flatMap((p) => p.tabs.flatMap((t) => t.cards ?? [])).find((c) => c.kind === 'details');
    if (card) card.fields = [...(card.fields ?? []), ...added.filter((k) => !card.fields?.includes(k))];
  }
  return out;
}

/** After a publish: every own module has a layout, with its new fields on it and none that are gone. */
function syncLayouts(m: OwnModule, was: OwnModule | undefined, before: CustomFieldDef[], defs: CustomFieldDef[]) {
  const module = m.id as CustomFieldModule;
  if (!store.layoutCategories.all().some((c) => c.module === module)) {
    store.layoutCategories.create({ id: categoryId(m.id), module, name: 'General', description: 'Layouts for any record.', color: '#8a93a6', order: 0 });
  }
  const pages = ownPages(m, defs);
  const at = new Date().toISOString();
  const mine = store.pageLayouts.all().filter((l) => l.module === module);
  if (!mine.length) {
    store.pageLayouts.create({
      id: layoutId(m.id), module, name: 'Default', isDefault: true, tabs: tabsOf(pages), description: 'Any record no other layout covers.',
      categoryId: store.layoutCategories.all().find((c) => c.module === module)!.id, products: [], roles: [], branches: [], active: true, order: 0,
      draft: pages, pages: structuredClone(pages), version: 1, updatedBy: MADE_BY, updatedAt: at,
    });
    return;
  }
  const keysOf = (x: OwnModule | undefined, rows: CustomFieldDef[]) => (x ? [...ownFormKeys(x).filter((k) => k !== 'name' || x.by === 'name'), ...rows.filter((d) => d.module === module).map((d) => d.key)] : []);
  const now = keysOf(m, defs), old = keysOf(was, before);
  const gone = new Set(old.filter((k) => !now.includes(k)));
  const added = now.filter((k) => !old.includes(k));
  for (const l of mine) {
    // Nobody has changed it in Customise page layout yet: it follows the builder in full.
    const next = l.updatedBy === MADE_BY ? pages : null;
    const add = l.isDefault ? added : [];
    if (!next && !gone.size && !add.length) continue;
    const live = next ?? (l.pages ? fixPages(l.pages, gone, add) : l.pages);
    store.pageLayouts.replace(l.id, {
      ...l, pages: live, draft: next ? structuredClone(next) : fixPages(l.draft ?? [], gone, add), ...(live ? { tabs: tabsOf(live) } : {}),
    } as PageLayout);
  }
}

/* ---------- publish, delete, restore ---------- */

const recordsOf = (key: string) => store.ownRecords.all().filter((r) => r.module === key);
export const recordCount = (key: string) => recordsOf(key).length;

type Binned = OwnModule & { scopes?: Record<string, ModuleScopes>; records?: number };
export const isModuleEntry = (e: BinEntry) => (e.module as string) === 'modules';

/** Puts a module and its parts in the bin. Its records stay where they are, out of sight. */
function binModule(m: OwnModule, live: SetupSnapshot, by: string) {
  const mine = <T extends { module: string }>(rows: T[]) => rows.filter((x) => x.module === m.id);
  const layouts = mine(store.pageLayouts.all()), cats = mine(store.layoutCategories.all());
  const scopes = Object.fromEntries(live.roleDefs.flatMap((r) => (r.scopes?.[m.id] ? [[r.id, r.scopes[m.id]]] : [])));
  const part = (module: string, rows: { id: string }[]) => rows.map((record) => ({ module, record: structuredClone(record) as BinEntry['record'] }));
  store.recycleBin.create({
    id: newId('bin'), module: 'modules' as BinEntry['module'], label: m.name,
    record: structuredClone({ ...m, scopes, records: recordCount(m.id) }) as unknown as BinEntry['record'],
    related: [
      ...part('statusCodeSets', mine(live.statusCodeSets)), ...part('customFieldDefs', mine(live.customFieldDefs)), ...part('recordTypes', mine(live.recordTypes)),
      ...part('setupRules', mine(live.setupRules)), ...part('layoutCategories', cats), ...part('pageLayouts', layouts),
    ],
    deletedBy: by, deletedAt: new Date().toISOString(),
  });
  store.pageLayouts.removeMany(layouts.map((l) => l.id));
  store.layoutCategories.removeMany(cats.map((c) => c.id));
}

/** The modules part of a publish, once fields, lists and roles are live. `live` is what was live before it. */
export function applyModules(next: SetupSnapshot, live: SetupSnapshot, by: string) {
  const was = new Map(ownIn(live.modules ?? []).map((m) => [m.id, m]));
  const now = new Map(ownIn(next.modules ?? []).map((m) => [m.id, m]));
  for (const m of was.values()) if (!now.has(m.id)) binModule(m, live, by);
  for (const m of now.values()) {
    if (was.has(m.id)) continue;
    // Brought back from Setup › History while it was in the bin: its layouts come back too.
    const entry = store.recycleBin.all().find((e) => isModuleEntry(e) && e.record.id === m.id);
    if (!entry) continue;
    putBack(entry, ['layoutCategories', 'pageLayouts']);
    store.recycleBin.remove(entry.id);
  }
  store.modules.seed(structuredClone(next.modules ?? []));
  withModules(next.modules ?? [], () => {
    for (const m of now.values()) {
      syncLayouts(m, was.get(m.id), live.customFieldDefs, next.customFieldDefs);
      if (m.cfg.docs && !was.get(m.id)?.cfg.docs) openCategoriesTo(m.id);
    }
  });
}

type AnyCol = { all: () => { id: string }[]; get: (id: string) => unknown; seed: (rows: unknown[]) => void };
function putBack(entry: BinEntry, only?: string[]) {
  const names = [...new Set(entry.related.map((r) => r.module))].filter((n) => !only || only.includes(n));
  for (const n of names) {
    const col = (store as unknown as Record<string, AnyCol>)[n];
    col.seed([...col.all(), ...structuredClone(entry.related.filter((r) => r.module === n && !col.get(r.record.id)).map((r) => r.record))]);
  }
}

/** A deleted module back as it was: live at once, and in the draft being worked on. */
export function restoreModule(entry: BinEntry): OwnModule {
  const { scopes = {}, records: _records, ...def } = structuredClone(entry.record) as unknown as Binned;
  const mods = store.modules.all();
  if (mods.some((m) => m.id === def.id)) throw conflict('module_exists', `${def.name} is already there.`);
  if (ownIn(mods).length >= OWN_LIMITS.modules) throw conflict('module_limit', `The bank already has ${OWN_LIMITS.modules} modules of its own, the most allowed. Delete one first.`);
  const low = (x: string) => x.trim().toLowerCase();
  const clash = mods.find((m) => [low(m.name), low(m.one)].some((n) => n === low(def.name) || n === low(def.one)));
  if (clash) throw conflict('name_taken', `Another module is now called ${clash.name}. Rename it first, then restore this one.`);
  const giveScopes = (r: RoleDef): RoleDef => (scopes[r.id] ? { ...r, scopes: { ...r.scopes, [def.id]: scopes[r.id] } } : r);
  putBack(entry);
  store.modules.seed([...mods, def]);
  store.roleDefs.seed(store.roleDefs.all().map(giveScopes));
  store.recycleBin.remove(entry.id);
  const draft = store.setupDrafts.get('draft');
  if (draft && !(draft.settings.modules ?? []).some((m) => m.id === def.id)) {
    const part = <T extends { id: string }>(name: string, rows: T[]) => [...rows, ...entry.related.filter((r) => r.module === name && !rows.some((x) => x.id === r.record.id)).map((r) => structuredClone(r.record) as unknown as T)];
    const s = draft.settings;
    store.setupDrafts.seed([{
      ...draft,
      settings: {
        ...s, modules: [...(s.modules ?? []), def],
        statusCodeSets: part('statusCodeSets', s.statusCodeSets), customFieldDefs: part('customFieldDefs', s.customFieldDefs),
        recordTypes: part('recordTypes', s.recordTypes), setupRules: part('setupRules', s.setupRules), roleDefs: s.roleDefs.map(giveScopes),
      },
    }]);
  }
  return def;
}

/** What the Modules page and the builder need besides the settings. */
export function moduleFacts(draft: SetupSnapshot) {
  const live = ownIn(store.modules.all());
  const keys = new Set([...live, ...ownIn(draft.modules ?? [])].map((m) => m.id));
  const records: Record<string, number> = {};
  const stages: Record<string, Record<string, number>> = {};
  for (const r of store.ownRecords.all()) {
    if (!keys.has(r.module)) continue;
    records[r.module] = (records[r.module] ?? 0) + 1;
    if (r.stage) (stages[r.module] ??= {})[r.stage] = (stages[r.module][r.stage] ?? 0) + 1;
  }
  return {
    published: live.map((m) => m.id),
    /** Keys no new module may take: live, drafted, in the bin, or still holding records. */
    taken: [...new Set([...keys, ...store.recycleBin.all().filter(isModuleEntry).map((e) => e.record.id), ...store.ownRecords.all().map((r) => r.module)])],
    records, stages,
  };
}
