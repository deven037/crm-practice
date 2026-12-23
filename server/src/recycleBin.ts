/**
 * Deleted records wait 30 days in the recycle bin, with whatever was deleted along with them
 * (an account's contacts and deals), then go for good. Restore puts them back as they were.
 */
import { newId, store } from './db.js';
import { BinEntry } from './types.js';
import { purgeOrphanNotes } from './notes.js';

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
  const extra = all.filter((e) => !old.includes(e.id)).slice(BIN_MAX).map((e) => e.id);
  if (old.length || extra.length) {
    store.recycleBin.removeMany([...old, ...extra]);
    // Notes stay with a deleted record while it can be restored, then go with it.
    purgeOrphanNotes();
  }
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
    if (r && (r[link.field] === null || r[link.field] === undefined)) col(link.module).update(link.id, { [link.field]: entry.record.id });
  }
  store.recycleBin.remove(entry.id);
  return { restored, skipped };
}
