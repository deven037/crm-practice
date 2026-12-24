import { newId, store } from './db.js';
import { moduleOf } from './modules.js';
import type { AppNotification, NotifKind, NotifPrefs, User } from './types.js';

/**
 * The bell: every item belongs to one person (fix batch 2, finding R2).
 * Nobody is told about what they did themselves. Each item says what kind it is, who caused it
 * and which record it is about (design/v3/mentions.html, decision 5), and each person can turn
 * kinds off. Items are kept KEEP_DAYS days, at most PER_PERSON per person (decision 8).
 */
export const PER_PERSON = 200;
export const KEEP_DAYS = 30;

/** The kinds a person chooses about, and where each starts. */
export const NOTIF_KINDS: { kind: NotifKind; on: boolean; locked?: boolean }[] = [
  { kind: 'mention', on: true, locked: true },
  { kind: 'approval', on: true, locked: true },
  { kind: 'decided', on: true },
  { kind: 'assign', on: true },
  { kind: 'handover', on: true },
  { kind: 'stage', on: true },
  { kind: 'date', on: true },
  { kind: 'sla', on: true },
  { kind: 'note', on: false },
];

const active = (u: User | undefined): u is User => Boolean(u && u.active !== false);

/** Whether this person wants this kind. Mentions and approvals always arrive. */
export function wants(userId: string, kind: NotifKind): boolean {
  const def = NOTIF_KINDS.find((k) => k.kind === kind);
  if (!def) return true;
  if (def.locked) return true;
  const mine = (store.notifPrefs.get(userId) as NotifPrefs | undefined)?.kinds?.[kind];
  return mine ?? def.on;
}

export function prefsOf(userId: string): Record<NotifKind, boolean> {
  return Object.fromEntries(NOTIF_KINDS.map((k) => [k.kind, wants(userId, k.kind)])) as Record<NotifKind, boolean>;
}

export interface NotifyOptions {
  kind?: NotifKind;
  link?: string;
  skip?: string;
  when?: string;
  actorId?: string | null;
  actorName?: string | null;
  recordModule?: string | null;
  recordId?: string | null;
  noteId?: string | null;
}

/** Sends one item to each person named (duplicates, unknown, inactive, `skip` and people who turned the kind off left out). */
export function notify(userIds: (string | null | undefined)[], text: string, opts: NotifyOptions = {}): AppNotification[] {
  const kind = opts.kind ?? 'other';
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id) && id !== opts.skip))];
  const made: AppNotification[] = [];
  for (const id of ids) {
    if (!active(store.users.get(id) as User | undefined) || !wants(id, kind)) continue;
    made.push(store.notifications.create({
      id: newId('notif'), userId: id, text, read: false, when: opts.when ?? new Date().toISOString(), link: opts.link ?? null,
      kind, actorId: opts.actorId ?? null, actorName: opts.actorName ?? null,
      recordModule: opts.recordModule ?? null, recordId: opts.recordId ?? null, noteId: opts.noteId ?? null,
    }));
    trim(id);
  }
  return made;
}

/** Keeps one person's bell to KEEP_DAYS days and PER_PERSON items. Returns how many went. */
export function trim(userId: string, now = Date.now()): number {
  const cutoff = now - KEEP_DAYS * 86_400_000;
  const mine = store.notifications.all().filter((n) => n.userId === userId).sort((a, b) => b.when.localeCompare(a.when));
  const gone = mine.filter((n, i) => i >= PER_PERSON || Date.parse(n.when) < cutoff).map((n) => n.id);
  if (gone.length) store.notifications.removeMany(gone);
  return gone.length;
}

/** Active people with one of these role ids (a user's roleId, or role-<role> for the built-in ones). */
export function peopleInRoles(roleIds: string[]): string[] {
  return (store.users.all() as User[])
    .filter((u) => u.active !== false && roleIds.includes(u.roleId ?? `role-${u.role}`))
    .map((u) => u.id);
}

export const admins = () => (store.users.all() as User[]).filter((u) => u.active !== false && u.role === 'admin').map((u) => u.id);

/** Path of a record's page, for a notification link. */
export const recordLink = (module: string, id: string) => `${moduleOf(module)?.path ?? `/${module}`}/${id}`;
