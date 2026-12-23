/**
 * What a module the bank made itself does with its records beyond what every module does: numbers, starting
 * values, no duplicates, locked fields, who may move a record to a stage and what must be filled in first,
 * who a new record goes to, and links that must not break. Used by recordGuard.ts and routes/ownModule.ts.
 */
import { newId, store } from './db.js';
import { ApiError, conflict, forbidden } from './errors.js';
import { type Viewer, branchOfUser, levelOf, viewerOf } from './access.js';
import { isOwnKey, moduleOf, oneOf } from './modules.js';
import { type OwnModule, firstStage, numberIn, numbered, ownModule, ownModules, stageOf } from './ownModule.js';
import { isManager } from './viewModel.js';
import { notify, recordLink } from './notify.js';
import type { BinEntry, CustomFieldDef, CustomFieldModule, OwnRecord, User } from './types.js';

type Rec = { id: string } & Record<string, unknown>;
const blank = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
const defsOf = (key: string) => (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === (key as CustomFieldModule));
const cfOf = (r: Rec | undefined) => (r?.customFields ?? {}) as Record<string, unknown>;
const problem = (message: string, field: string) => new ApiError(422, 'invalid_value', message, { field, fields: [{ field, message }] });
const collection = (module: string) => (store as unknown as Record<string, { get: (id: string) => Rec | undefined; all: () => Rec[]; update: (id: string, p: object) => Rec | undefined }>)[module];

/* ---------- a new record ---------- */

/** The next number, never one used before (even by a record deleted since). */
export function nextName(m: OwnModule): string {
  const saved = store.moduleCounters.get(m.id)?.last ?? 0;
  let last = Math.max(saved, ...store.ownRecords.all().filter((r) => r.module === m.id).map((r) => numberIn(m.format, r.name)));
  const taken = new Set(store.ownRecords.all().filter((r) => r.module === m.id).map((r) => r.name));
  do last++; while (taken.has(numbered(m.format, last)));
  if (store.moduleCounters.get(m.id)) store.moduleCounters.update(m.id, { last });
  else store.moduleCounters.create({ id: m.id, last });
  return numbered(m.format, last);
}

/** Who a new record goes to when nobody was picked: the maker, each in turn, or one person; nobody for a team's queue. */
export function firstOwner(m: OwnModule, v: Viewer): string | null {
  if (m.cfg.owner !== 'one') return null;
  if (m.cfg.give === 'maker') return v.id;
  const active = (store.users.all() as User[]).filter((u) => u.active !== false);
  if (m.cfg.give !== 'turns') return active.some((u) => u.id === m.cfg.give) ? m.cfg.give : v.id;
  const works = active.filter((u) => u.role === 'rep' && levelOf(viewerOf(u), m.id, 'edit') !== 'none');
  const near = m.cfg.branch && v.branchId ? works.filter((u) => u.branchId === v.branchId) : [];
  const pool = near.length ? near : works;
  if (!pool.length) return v.id;
  const last = new Map<string, number>();
  for (const r of store.ownRecords.all()) if (r.module === m.id && r.ownerId) last.set(r.ownerId, Math.max(last.get(r.ownerId) ?? 0, Date.parse(r.createdAt) || 0));
  return [...pool].sort((a, b) => (last.get(a.id) ?? 0) - (last.get(b.id) ?? 0) || a.name.localeCompare(b.name))[0].id;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Fills in what the form left out. Returns true when the CRM chose the owner. */
export function startValues(m: OwnModule, body: Rec, v: Viewer): boolean {
  if (m.stages.length) {
    const want = String(body.stage ?? '').trim();
    body.stage = m.stages.find((s) => s.name.toLowerCase() === want.toLowerCase())?.name ?? (want || firstStage(m));
  } else delete body.stage;
  const cf = { ...cfOf(body) };
  for (const d of defsOf(m.id)) {
    const def = m.fields[d.key]?.def;
    if (!def || d.key in cf) continue;
    cf[d.key] = d.type === 'date' && def === 'today' ? today() : d.type === 'checkbox' ? def === 'true' : d.type === 'number' || d.type === 'currency' ? Number(def) : def;
  }
  body.customFields = cf;
  if (m.by === 'number') delete body.name;
  if (m.cfg.owner === 'none') { body.ownerId = null; return true; }
  if (typeof body.ownerId === 'string' && body.ownerId) {
    if (!store.users.get(body.ownerId)) throw problem('Pick an owner from the list.', 'ownerId');
    return false;
  }
  body.ownerId = firstOwner(m, v);
  return true;
}

/* ---------- saving ---------- */

/** Fields locked after the first save keep what they had. */
export function keepLocked(m: OwnModule, body: Rec, before: Rec) {
  const cf = body.customFields as Record<string, unknown> | undefined;
  if (cf) for (const [key, f] of Object.entries(m.fields)) if (f.lock && !blank(cfOf(before)[key])) cf[key] = cfOf(before)[key];
  if (m.by === 'number') delete body.name;
}

/** No two records may share a value the admin said is unique. Records are counted even when this person cannot open them. */
export function checkUnique(m: OwnModule, next: Rec, before?: Rec) {
  const same = (v: unknown) => String(v).trim().toLowerCase();
  for (const d of defsOf(m.id)) {
    if (!m.fields[d.key]?.uniq) continue;
    const v = cfOf(next)[d.key];
    if (blank(v) || (before && same(cfOf(before)[d.key] ?? '') === same(v))) continue;
    const other = store.ownRecords.all().some((r) => r.module === m.id && r.id !== next.id && !blank(cfOf(r as unknown as Rec)[d.key]) && same(cfOf(r as unknown as Rec)[d.key]) === same(v));
    if (other) throw problem(`Another ${m.one.toLowerCase()} already has this ${d.label}.`, d.key);
  }
}

export function checkName(m: OwnModule, next: Rec) {
  if (m.by === 'name' && !String(next.name ?? '').trim()) throw problem(`${m.label} is required.`, 'name');
}

const fieldLabel = (m: OwnModule, key: string) => (key === 'ownerId' ? 'Owner' : key === 'nextStep' ? 'Next step' : defsOf(m.id).find((d) => d.key === key)?.label ?? key);

/** Whether a record may come into its stage: the way it moves, who moves it, what must be filled in, and why when it closes. */
export function checkStage(m: OwnModule, next: Rec, before: Rec | undefined, user: User, reason: string) {
  if (!m.stages.length) return;
  const to = stageOf(m, next.stage);
  if (!to) throw problem(`“${String(next.stage ?? '')}” is not a stage of ${m.name}. Pick one from the list.`, 'stage');
  if (before && before.stage === next.stage) return;
  const one = m.one.toLowerCase();
  if (before && !m.cfg.back) {
    const from = m.stages.findIndex((s) => s.name === before.stage), at = m.stages.indexOf(to);
    if (from >= 0 && at < from) throw new ApiError(422, 'stage_back', `A ${one} only moves forward: it cannot go back to ${to.name}.`);
  }
  // The first stage is where a new record starts, whoever makes it.
  const starts = !before && to === m.stages[0];
  if (to.who === 'managers' && !starts && !isManager(user)) throw forbidden(`Only managers and admins can move a ${one} to ${to.name}.`);
  if (to.need && !starts) {
    const v = to.need === 'ownerId' || to.need === 'nextStep' ? next[to.need] : cfOf(next)[to.need];
    if (blank(v)) throw new ApiError(422, 'stage_needs', `Fill in ${fieldLabel(m, to.need)} before moving this ${one} to ${to.name}.`, { field: to.need, fields: [{ field: to.need, message: `Needed for ${to.name}.` }] });
  }
  if (before && m.cfg.reason && to.kind !== 'open' && !reason.trim()) throw new ApiError(422, 'reason_needed', `Say why this ${one} is moving to ${to.name}.`, { field: 'reason' });
}

/** The record with its new stage, and the move in its history. */
export function moved(r: OwnRecord, stage: string, by: string, reason = ''): OwnRecord {
  if (r.stage === stage) return r;
  const at = new Date().toISOString();
  return { ...r, stage, stageAt: at, stageHistory: [...(r.stageHistory ?? []), { stage, at, by, ...(reason.trim() ? { reason: reason.trim() } : {}) }] };
}

/** Tells the owner that someone else moved their record. */
export function tellStage(m: OwnModule, before: Rec, after: Rec, by: { id: string; name: string }) {
  const owner = after.ownerId as string | null | undefined;
  if (!m.cfg.tellStage || !after.stage || before.stage === after.stage || !owner || owner === by.id) return;
  notify([owner], `${by.name} moved your ${m.one.toLowerCase()} ${String(after.name)} to ${String(after.stage)}`, {
    kind: 'stage', link: recordLink(m.id, after.id), actorId: by.id, actorName: by.name, recordModule: m.id, recordId: after.id,
  });
}

/** The branch a record belongs to: its owner's, or the maker's while nobody owns it. */
export const branchFor = (ownerId: string | null | undefined, v: Viewer) => (ownerId ? branchOfUser(ownerId) : v.branchId);

/**
 * Dates coming up on this person's own records, as bell items. Worked out when the bell is read (there is no
 * clock running on the server); the id says which record and date, so each is told once.
 */
export function tellDates(userId: string, now = Date.now()) {
  const from = new Date(now).toISOString().slice(0, 10);
  for (const m of ownModules()) {
    const d = m.cfg.tellDate ? defsOf(m.id).find((x) => x.key === m.cfg.tellDate) : undefined;
    if (!d) continue;
    const to = new Date(now + m.cfg.tellDays * 86_400_000).toISOString().slice(0, 10);
    for (const r of store.ownRecords.all()) {
      if (r.module !== m.id || r.ownerId !== userId) continue;
      if (m.stages.length && stageOf(m, r.stage)?.kind !== 'open') continue;
      const day = String(r.customFields?.[d.key] ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < from || day > to) continue;
      const id = `due-${r.id}-${d.key}-${day}`;
      if (store.notifications.get(id)) continue;
      const [made] = notify([userId], `${d.label} of ${r.name} is on ${day.split('-').reverse().join('-')}`, { kind: 'date', link: recordLink(m.id, r.id), recordModule: m.id, recordId: r.id });
      if (made) { store.notifications.remove(made.id); store.notifications.create({ ...made, id }); }
    }
  }
}

/* ---------- links to a record that is being deleted ---------- */

export interface LinkedHere { module: string; def: CustomFieldDef; block: boolean; records: Rec[] }

/** Records of the bank's own modules (or links to one) that point at this record. */
export function linksTo(module: string, id: string): LinkedHere[] {
  const out: LinkedHere[] = [];
  for (const def of store.customFieldDefs.all() as CustomFieldDef[]) {
    if (def.type !== 'lookup' || def.target !== module || !moduleOf(def.module)) continue;
    const own = ownModule(def.module);
    // Links between two built-in modules behave as they always have.
    if (!own && !isOwnKey(module)) continue;
    const records = collection(def.module).all().filter((r) => cfOf(r)[def.key] === id);
    if (records.length) out.push({ module: def.module, def, block: own?.fields[def.key]?.onDelete === 'block', records });
  }
  return out;
}

const many = (module: string, n: number) => `${n} ${n === 1 ? oneOf(module) : (moduleOf(module)?.name ?? module).toLowerCase()}`;
export function blockedByLinks(module: string, id: string): string | undefined {
  const stop = linksTo(module, id).find((l) => l.block);
  return stop && `${many(stop.module, stop.records.length)} ${stop.records.length === 1 ? 'needs' : 'need'} this ${oneOf(module)}. Change or delete ${stop.records.length === 1 ? 'it' : 'them'} first.`;
}
export const linkGroups = (module: string, id: string) => linksTo(module, id).filter((l) => !l.block).map((l) => ({
  module: l.module, label: many(l.module, l.records.length), count: l.records.length,
  effect: `stay, with ${l.def.label} left empty; the link comes back if this is restored`, changes: true,
}));

/** Refuses a delete that would leave a needed link pointing at nothing, for the record and what goes with it. */
export function refuseIfNeeded(going: { module: string; id: string }[]) {
  for (const g of going) {
    const why = blockedByLinks(g.module, g.id);
    if (why) throw conflict('linked_records', why);
  }
}

/** Once a record is in the bin: empties the links to it (and to what went with it), and notes them so a restore puts them back. */
export function clearLinks(entry: BinEntry) {
  const relink = [...(entry.relink ?? [])];
  for (const { module, record } of [{ module: entry.module as string, record: entry.record }, ...entry.related]) {
    for (const l of linksTo(module, record.id)) {
      for (const r of l.records) {
        collection(l.module).update(r.id, { customFields: { ...cfOf(r), [l.def.key]: null } });
        relink.push({ module: l.module, id: r.id, field: `customFields.${l.def.key}`, to: record.id });
      }
    }
  }
  if (relink.length !== (entry.relink ?? []).length) store.recycleBin.update(entry.id, { relink });
}

export const newRecordId = () => newId('own');
