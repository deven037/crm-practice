import { type ModuleIn, isIn, moduleOf } from './modules.js';
import { store } from './db.js';
import { can, ownerOf, viewerOf } from './access.js';
import { roleIdOf } from './layoutModel.js';
import { isManager } from './viewModel.js';
import { notify, recordLink } from './notify.js';
import type { NoteItem, OrgUnit, RoleDef, User } from './types.js';

/**
 * Notes with @mentions (Phase 4, design/v3/mentions.html, decisions 1-4).
 *
 * A note keeps its words as written ("@Sunita Pawar can you check…") and, beside them, the ids
 * of the people it names. Only people who can open the record can be named, so a note never
 * reaches someone who can't read it.
 */

/** Modules whose record pages have a Notes card (decision 1). Tickets keep their conversation. */
export const hasNotes = (module: string): boolean => isIn('notes', module);
export type NoteModule = ModuleIn<'notes'>;
/** Modules where mentions work: the note modules, and ticket internal notes. */
export const hasMentions = (module: string): boolean => hasNotes(module) || module === 'tickets';

export const MAX_NOTE = 2000;
/** People one note may name (decision 3). */
export const MAX_MENTIONS = 10;

export const singular = (module: string): string => moduleOf(module)?.one ?? 'record';

type Rec = { id: string } & Record<string, unknown>;

export function recordOf(module: string, id: string): Rec | undefined {
  return hasMentions(module) ? findRecord(module, id) : undefined;
}
/** The record itself, even when its module no longer shows notes or is waiting in the recycle bin. */
export const findRecord = (module: string, id: string): Rec | undefined =>
  (store as unknown as Record<string, { get?: (id: string) => Rec | undefined } | undefined>)[module]?.get?.(id);

export const labelOf = (r: Record<string, unknown> | undefined) => String(r?.name ?? r?.subject ?? r?.quoteNumber ?? r?.title ?? '');

const userOf = (id: string | null | undefined) => (id ? (store.users.get(id) as User | undefined) : undefined);
const isActive = (u: User | undefined): u is User => !!u && u.active !== false;

export const canSee = (user: User, module: string, record: Rec) => can(viewerOf(user), module, 'view', record);
/** Anyone who can open the record writes notes on it, except read-only people. */
export const canWrite = (user: User, module: string, record: Rec) => user.role !== 'viewer' && canSee(user, module, record);
/** Decision 4: only the writer edits. */
export const canEdit = (user: User, note: NoteItem) => !!note.authorId && note.authorId === user.id;
/** Decision 4: the writer, managers and admins delete. */
export const canDelete = (user: User, note: NoteItem) => user.role !== 'viewer' && (note.authorId === user.id || isManager(user));

export const EDIT_WHY = 'Only the person who wrote it can edit it.';
export const DELETE_WHY = 'Only the writer, managers and admins can delete it.';

function roleName(user: User) {
  const r = store.roleDefs.get(roleIdOf(user)) as RoleDef | undefined;
  return r?.name ?? user.role;
}
function branchName(user: User) {
  const b = user.branchId ? (store.orgUnits.get(user.branchId) as OrgUnit | undefined) : undefined;
  return b?.name ?? '';
}

export interface Person { id: string; name: string; role: string; branch: string; canSee: boolean; why?: string }

/**
 * The people the writer can choose from (decision 2): everyone active in the bank but the writer,
 * the ones who can open the record first. People who can't are listed with the reason.
 */
export function peopleFor(me: User, module: string, record: Rec): Person[] {
  const kind = singular(module);
  return (store.users.all() as User[])
    .filter((u) => isActive(u) && u.id !== me.id)
    .map((u) => {
      const ok = canSee(u, module, record);
      const branch = branchName(u);
      return {
        id: u.id, name: u.name, role: roleName(u), branch, canSee: ok,
        ...(ok ? {} : { why: `Can’t open this ${kind}${branch ? `: ${branch} branch` : ''}` }),
      };
    })
    .sort((a, b) => Number(b.canSee) - Number(a.canSee) || a.name.localeCompare(b.name));
}

export class MentionProblem extends Error {}

/**
 * The people a note really names: picked by the writer, still written as @Name in the text,
 * active, not the writer, and able to open the record. More than ten is refused (decision 3).
 */
export function mentionsIn(text: string, picked: string[] | undefined, me: User, module: string, record: Rec): string[] {
  const ids = [...new Set(picked ?? [])].filter((id) => {
    const u = userOf(id);
    return isActive(u) && u.id !== me.id && text.includes(`@${u.name}`);
  });
  const blocked = ids.filter((id) => !canSee(userOf(id)!, module, record));
  if (blocked.length) throw new MentionProblem(`${userOf(blocked[0])!.name} can’t open this ${singular(module)}, so they can’t be mentioned here.`);
  if (ids.length > MAX_MENTIONS) throw new MentionProblem(`Mention up to ${MAX_MENTIONS} people in one note.`);
  return ids;
}

/** A note's link: the record page, scrolled to the note. */
export const noteLink = (module: string, recordId: string, noteId: string) => `${recordLink(module, recordId)}#note-${noteId}`;

/** Tells each newly named person (mention), and the record's owner when they are not named (note, off unless they turn it on). */
export function tellAboutNote(me: User, module: string, record: Rec, noteId: string, newlyMentioned: string[], isNew: boolean) {
  const label = labelOf(record);
  const common = { actorId: me.id, actorName: me.name, recordModule: module, recordId: record.id, noteId, link: noteLink(module, record.id, noteId), skip: me.id };
  notify(newlyMentioned, `${me.name} mentioned you on ${label}`, { ...common, kind: 'mention' });
  if (!isNew) return;
  const owner = ownerOf(module, record);
  if (owner && owner !== me.id && !newlyMentioned.includes(owner)) {
    const u = userOf(owner);
    if (u && canSee(u, module, record)) notify([owner], `${me.name} added a note on your ${singular(module)} ${label}`, { ...common, kind: 'note' });
  }
}

/** The note a mention points at, as plain text, or null when it was deleted. */
export function quoteFor(module: string | null | undefined, recordId: string | null | undefined, noteId: string | null | undefined): string | null {
  if (!noteId) return null;
  if (module === 'tickets') {
    const t = recordId ? (store.tickets.get(recordId) as { comments?: { id: string; text: string }[] } | undefined) : undefined;
    return t?.comments?.find((c) => c.id === noteId)?.text ?? null;
  }
  return (store.notes.get(noteId) as NoteItem | undefined)?.text ?? null;
}

/** Notes of records that are gone and not in the recycle bin. Returns the ids removed. */
export function purgeOrphanNotes(): string[] {
  const binned = new Set((store.recycleBin.all() as { module: string; record: { id: string } }[]).map((e) => `${e.module}:${e.record?.id}`));
  const gone = (store.notes.all() as NoteItem[])
    .filter((n) => !findRecord(n.recordModule, n.recordId) && !binned.has(`${n.recordModule}:${n.recordId}`))
    .map((n) => n.id);
  if (gone.length) store.notes.removeMany(gone);
  return gone;
}
