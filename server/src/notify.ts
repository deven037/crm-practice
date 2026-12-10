import { newId, store } from './db.js';
import type { AppNotification, User } from './types.js';

/**
 * The bell: every item belongs to one person (fix batch 2, finding R2).
 * Nobody is told about what they did themselves. The table stays small: each person
 * keeps their newest PER_PERSON items.
 */
export const PER_PERSON = 50;

const active = (u: User | undefined): u is User => Boolean(u && u.active !== false);

/** Sends one item to each person named (duplicates, unknown, inactive and `skip` left out). */
export function notify(userIds: (string | null | undefined)[], text: string, opts: { link?: string; skip?: string; when?: string } = {}): AppNotification[] {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id) && id !== opts.skip))];
  const made: AppNotification[] = [];
  for (const id of ids) {
    if (!active(store.users.get(id) as User | undefined)) continue;
    made.push(store.notifications.create({
      id: newId('notif'), userId: id, text, read: false, when: opts.when ?? new Date().toISOString(), link: opts.link ?? null,
    }));
    trim(id);
  }
  return made;
}

function trim(userId: string) {
  const mine = store.notifications.all().filter((n) => n.userId === userId).sort((a, b) => b.when.localeCompare(a.when));
  if (mine.length > PER_PERSON) store.notifications.removeMany(mine.slice(PER_PERSON).map((n) => n.id));
}

/** Active people with one of these role ids (a user's roleId, or role-<role> for the built-in ones). */
export function peopleInRoles(roleIds: string[]): string[] {
  return (store.users.all() as User[])
    .filter((u) => u.active !== false && roleIds.includes(u.roleId ?? `role-${u.role}`))
    .map((u) => u.id);
}

export const admins = () => (store.users.all() as User[]).filter((u) => u.active !== false && u.role === 'admin').map((u) => u.id);

/** Path of a record's page, for a notification link. */
export const recordLink = (module: string, id: string) => `/${module}/${id}`;
