import { newId, store } from './db.js';
import type { FieldChange, FieldHistoryEntry } from './types.js';

/**
 * Field-level history of records (fix batch 2, findings K8 and F21): every save that
 * changes fields leaves one row saying which fields went from what to what.
 *
 * Kept small (storage rule): only plain values are compared (lists inside a record,
 * pictures and the server's own logs are left out), long text is cut, and a bank keeps
 * its newest LIMIT rows.
 */
export const LIMIT = 5000;
const MAX_TEXT = 200;

/** Fields that are not a person's change, or that have their own history already. */
const SKIP = new Set([
  'id', 'createdAt', 'updatedAt', 'seq', 'customFields', 'avatar', 'notes', 'files', 'comments', 'history',
  'stageHistory', 'spendLog', 'priceHistory', 'lineItems', 'password', 'invite', 'tokenVersion',
  // A converted lead's links show on its page (the Became bar); the status change says it.
  'convertedContactId', 'convertedAccountId', 'convertedDealId', 'convertedAt',
]);

type Plain = string | number | boolean | null;
type Rec = Record<string, unknown>;

/** A value as history shows it, or undefined when it is not a plain value. */
function plain(value: unknown): Plain | undefined {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string') return value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) + '…' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value) && value.every((v) => ['string', 'number', 'boolean'].includes(typeof v))) {
    return plain(value.join(', '));
  }
  return undefined;
}

/** What changed between two versions of a record. Custom fields are named customFields.<key>. */
export function diffRecords(before: Rec, after: Rec): FieldChange[] {
  const out: FieldChange[] = [];
  const compare = (field: string, a: unknown, b: unknown) => {
    const from = plain(a);
    const to = plain(b);
    if (from === undefined || to === undefined) return;
    if (from === to) return;
    out.push({ field, from, to });
  };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (SKIP.has(key)) continue;
    compare(key, before[key], after[key]);
  }
  const cfBefore = (before.customFields as Rec | undefined) ?? {};
  const cfAfter = (after.customFields as Rec | undefined) ?? {};
  for (const key of new Set([...Object.keys(cfBefore), ...Object.keys(cfAfter)])) {
    compare(`customFields.${key}`, cfBefore[key], cfAfter[key]);
  }
  return out;
}

/** Saves one history row when something changed; returns it (or null). */
export function recordChanges(module: string, before: Rec, after: Rec, by: { id?: string; name: string }): FieldHistoryEntry | null {
  const changes = diffRecords(before, after);
  if (!changes.length) return null;
  const entry = store.fieldHistory.create({
    id: newId('fh'), module, recordId: String(after.id), changes, byId: by.id ?? null, byName: by.name, at: new Date().toISOString(),
  });
  const all = store.fieldHistory.all();
  if (all.length > LIMIT) {
    const oldest = [...all].sort((a, b) => a.at.localeCompare(b.at)).slice(0, all.length - LIMIT);
    store.fieldHistory.removeMany(oldest.map((e) => e.id));
  }
  return entry;
}
