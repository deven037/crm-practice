import { Request, Router } from 'express';
import { z } from 'zod';
import { newId, store } from '../db.js';
import { ApiError, forbidden, notFound } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  DELETE_WHY, EDIT_WHY, MAX_MENTIONS, MAX_NOTE, MENTION_MODULES, MentionProblem, NOTE_MODULES, SINGULAR,
  canDelete, canEdit, canSee, canWrite, labelOf, mentionsIn, peopleFor, recordOf, tellAboutNote,
} from '../notes.js';
import type { NoteItem, User } from '../types.js';

/**
 * Notes with @mentions on record pages (Phase 4, design/v3/mentions.html). See notes.ts for the rules.
 */
export const notesRouter = Router();

const me = (req: Request): User => {
  const u = store.users.get(req.user!.id) as User | undefined;
  if (!u) throw notFound('User');
  return u;
};

/** The record named in the query or body, checked against the person: they must be able to open it. */
function recordFor(user: User, module: string, id: string, modules: readonly string[] = NOTE_MODULES) {
  if (!modules.includes(module) || !id) throw new ApiError(422, 'validation_error', 'Say which record.');
  const record = recordOf(module, id);
  if (!record || !canSee(user, module, record)) throw notFound('Record');
  return record;
}

function loadNote(user: User, id: string) {
  const note = store.notes.get(id) as NoteItem | undefined;
  if (!note) throw notFound('Note');
  const record = recordFor(user, note.recordModule, note.recordId);
  return { note, record };
}

/** A note as this person sees it: what they may do with it, and why not. */
const view = (user: User, n: NoteItem) => ({
  ...n,
  // Who the note told, with today's names, so the page knows which @Name in the text is a mention.
  mentioned: n.mentions.map((id) => ({ id, name: (store.users.get(id) as User | undefined)?.name ?? '' })).filter((p) => p.name),
  canEdit: canEdit(user, n),
  canDelete: canDelete(user, n),
  ...(canEdit(user, n) ? {} : { editWhy: EDIT_WHY }),
  ...(canDelete(user, n) ? {} : { deleteWhy: DELETE_WHY }),
});

const mentionCheck = <T>(make: () => T): T => {
  try {
    return make();
  } catch (e) {
    if (e instanceof MentionProblem) throw new ApiError(422, 'mention_problem', e.message);
    throw e;
  }
};

const names = (ids: string[]) => ids.map((id) => (store.users.get(id) as User | undefined)?.name ?? '').filter(Boolean);

notesRouter.get('/', requireAuth, (req, res) => {
  const u = me(req);
  const module = String(req.query.module ?? '');
  const record = recordFor(u, module, String(req.query.recordId ?? ''));
  const notes = (store.notes.all() as NoteItem[])
    .filter((n) => n.recordModule === module && n.recordId === record.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ notes: notes.map((n) => view(u, n)), canAdd: canWrite(u, module, record), maxChars: MAX_NOTE, maxMentions: MAX_MENTIONS });
});

/** The people the @ list offers, for a note or a ticket's internal note (decision 2). */
notesRouter.get('/people', requireAuth, (req, res) => {
  const u = me(req);
  const module = String(req.query.module ?? '');
  const record = recordFor(u, module, String(req.query.recordId ?? ''), MENTION_MODULES);
  res.json({ people: peopleFor(u, module, record), kind: SINGULAR[module] });
});

const noteBody = z.object({
  text: z.string().trim().min(1, 'Write something first.').max(MAX_NOTE, `A note can be up to ${MAX_NOTE} characters.`),
  mentions: z.array(z.string()).max(50).default([]),
});

notesRouter.post('/', requireAuth, validateBody(noteBody.extend({ module: z.string(), recordId: z.string() })), (req, res) => {
  const u = me(req);
  const b = req.body as { module: string; recordId: string; text: string; mentions: string[] };
  const record = recordFor(u, b.module, b.recordId);
  if (!canWrite(u, b.module, record)) throw forbidden('You can’t add notes to this record.');
  const mentions = mentionCheck(() => mentionsIn(b.text, b.mentions, u, b.module, record));
  const now = new Date().toISOString();
  const note = store.notes.create({
    id: newId('note'), recordModule: b.module, recordId: record.id, text: b.text, authorId: u.id, authorName: u.name,
    mentions, editedAt: null, createdAt: now, updatedAt: now,
  }) as NoteItem;
  tellAboutNote(u, b.module, record, note.id, mentions, true);
  store.logAudit(u.name, 'note.add', `Added a note on the ${SINGULAR[b.module]} ${labelOf(record)}${mentions.length ? ` mentioning ${names(mentions).join(', ')}` : ''}`);
  res.status(201).json({ note: view(u, note), told: names(mentions) });
});

notesRouter.patch('/:id', requireAuth, validateBody(noteBody), (req, res) => {
  const u = me(req);
  const { note, record } = loadNote(u, req.params.id);
  if (!canEdit(u, note)) throw forbidden(EDIT_WHY);
  const b = req.body as { text: string; mentions: string[] };
  const mentions = mentionCheck(() => mentionsIn(b.text, b.mentions, u, note.recordModule, record));
  if (b.text === note.text && mentions.join() === note.mentions.join()) return res.json({ note: view(u, note), told: [], changed: false });
  // Decision 4: people added in an edit are told; people taken out are not told again.
  const added = mentions.filter((id) => !note.mentions.includes(id));
  const now = new Date().toISOString();
  const updated = store.notes.update(note.id, { text: b.text, mentions, editedAt: now, updatedAt: now }) as NoteItem;
  tellAboutNote(u, note.recordModule, record, note.id, added, false);
  store.logAudit(u.name, 'note.edit', `Edited a note on the ${SINGULAR[note.recordModule]} ${labelOf(record)}`);
  return res.json({ note: view(u, updated), told: names(added), changed: true });
});

notesRouter.delete('/:id', requireAuth, (req, res) => {
  const u = me(req);
  const { note, record } = loadNote(u, req.params.id);
  if (!canDelete(u, note)) throw forbidden(DELETE_WHY);
  // Its mentions stay in people's bells, shown as "This note was deleted" (decision 4).
  store.notes.remove(note.id);
  store.logAudit(u.name, 'note.delete', `Deleted ${note.authorId === u.id ? 'their' : `${note.authorName || 'a'}’s`} note on the ${SINGULAR[note.recordModule]} ${labelOf(record)}`);
  res.status(204).end();
});
