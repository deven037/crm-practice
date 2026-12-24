/**
 * Deleted records wait 30 days in the recycle bin, with whatever was deleted along with them
 * (an account's contacts and deals), then go for good. Restore puts them back as they were.
 */
import { newId, store } from './db.js';
import { BinEntry } from './types.js';
import { purgeOrphanNotes } from './notes.js';
import { isOwnKey } from './modules.js';

export const BIN_DAYS = 30;
/** The bin is part of the bank's small database: keep it bounded. */
export const BIN_MAX = 500;

type Rec = { id: string } & Record<string, unknown>;
type Col = { get: (id: string) => Rec | undefined; create: (r: Rec) => Rec; update: (id: string, p: object) => unknown };
const col = (module: string) => (store as unknown as Record<string, Col>)[module];

/** Removes entries older than 30 days (and the oldest beyond BIN_MAX). */
export function purgeBin(now = Date.now()) {
  const cutoff = now - BIN_DAYS * 86_400_000;
  const all = store.recycleBin.all();
  const old = all.filter((e) => Date.parse(e.deletedAt) < cutoff).map((e) => e.id);
  // A deleted module keeps its 30 days however full the bin is: all its records wait on it.
  const extra = all.filter((e) => !old.includes(e.id) && (e.module as string) !== 'modules').slice(BIN_MAX).map((e) => e.id);
  if (old.length || extra.length) {
    removeForGood([...old, ...extra]);
    // Notes stay with a deleted record while it can be restored, then go with it.
    purgeOrphanNotes();
  }
}

/** Takes entries out of the bin; a module takes its records, and those of it in the bin, along. */
export function removeForGood(ids: string[]) {
  const modules = store.recycleBin.all().filter((e) => ids.includes(e.id) && (e.module as string) === 'modules').map((e) => e.record.id);
  store.recycleBin.removeMany(ids);
  for (const key of modules) {
    if (!isOwnKey(key) || store.modules.get(key)) continue;
    store.ownRecords.removeMany(store.ownRecords.all().filter((r) => r.module === key).map((r) => r.id));
    store.recycleBin.removeMany(store.recycleBin.all().filter((e) => (e.module as string) === key).map((e) => e.id));
    store.fieldHistory.removeMany(store.fieldHistory.all().filter((h) => h.module === key).map((h) => h.id));
    store.savedViews.removeMany(store.savedViews.all().filter((w) => w.mod === (key as never)).map((w) => w.id));
    store.reports.removeMany(store.reports.all().filter((r) => r.mod === (key as never)).map((r) => r.id));
    store.moduleCounters.remove(key);
  }
  if (modules.length) purgeOrphanNotes();
}

/** Call right before (or after) removing a record from its collection. */
export function toBin(
  module: BinEntry['module'],
  record: object,
  label: string,
  deletedBy: string,
  related: { module: string; record: object }[] = [],
  relink: BinEntry['relink'] = []
): BinEntry {
  const entry: BinEntry = {
    id: newId('bin'),
    module,
    label,
    record: structuredClone(record) as BinEntry['record'],
    related: structuredClone(related) as BinEntry['related'],
    relink,
    deletedBy,
    deletedAt: new Date().toISOString(),
  };
  store.recycleBin.create(entry);
  purgeBin();
  return entry;
}

/** Puts a record (and what went with it) back. Records whose id is taken again are skipped. */
export function restoreFromBin(entry: BinEntry): { restored: number; skipped: number } {
  let restored = 0;
  let skipped = 0;
  for (const { module, record } of [{ module: entry.module as string, record: entry.record }, ...entry.related]) {
    const c = col(module);
    if (!c || c.get(record.id)) { skipped++; continue; }
    c.create(structuredClone(record));
    restored++;
  }
  for (const link of entry.relink ?? []) {
    const r = col(link.module)?.get(link.id);
    if (r && link.field.startsWith('customFields.')) {
      const key = link.field.slice('customFields.'.length);
      const cf = (r.customFields ?? {}) as Record<string, unknown>;
      if (cf[key] === null || cf[key] === undefined) col(link.module).update(link.id, { customFields: { ...cf, [key]: link.to ?? entry.record.id } });
      continue;
    }
    if (r && (r[link.field] === null || r[link.field] === undefined)) col(link.module).update(link.id, { [link.field]: entry.record.id });
  }
  store.recycleBin.remove(entry.id);
  return { restored, skipped };
}
