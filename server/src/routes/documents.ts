import express, { Request, Response, Router } from 'express';
import { z } from 'zod';
import { newId, store } from '../db.js';
import { ApiError, forbidden, notFound } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  CHANGE_WHY, DOC_MODULES, FILE_KINDS, MAX_CATEGORIES, MAX_FILE_CHOICES, MAX_NAME, OTHER_ID, PLATFORM_MAX_FILE_MB,
  addHistory, allowanceMb, canAdd, canChange, canOpen, canSeeRecord, categoryOf, checkFile, daysLeft, docSettings,
  purgeDocuments, readContent, recordOf, removeContents, roleName, saveContent, saveDocSettings, usage, usedBytes,
} from '../documents.js';
import type { DocCategory, DocSettings, DocumentItem, RoleDef, User } from '../types.js';

/**
 * Documents on records (Phase 4, design/v3/documents.html). Files go up as the raw request body
 * (the name and category in the query), are checked by their first bytes, and come back only to
 * people who may open them. See documents.ts for the rules.
 */
export const documentsRouter = Router();

const MB = 1024 * 1024;
const raw = express.raw({ type: () => true, limit: `${PLATFORM_MAX_FILE_MB + 1}mb` });

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown> | unknown): express.RequestHandler =>
  (req, res, next) => {
    Promise.resolve().then(() => handler(req, res)).catch(next);
  };

const me = (req: Request): User => {
  const u = store.users.get(req.user!.id) as User | undefined;
  if (!u) throw notFound('User');
  return u;
};
const bankId = (req: Request) => req.user!.bankId as string;

const labelOf = (r: Record<string, unknown> | undefined) => String(r?.name ?? r?.subject ?? r?.quoteNumber ?? r?.title ?? '');
const SINGULAR: Record<string, string> = {
  leads: 'lead', contacts: 'contact', accounts: 'account', deals: 'deal', tickets: 'ticket', quotes: 'quote', products: 'product', campaigns: 'campaign',
};

function loadDoc(id: string): DocumentItem {
  const d = store.documents.get(id) as DocumentItem | undefined;
  if (!d) throw notFound('File');
  return d;
}

/** The record a file is on, checked against the person: they must be able to see it. */
function recordFor(user: User, module: string, id: string) {
  const record = recordOf(module, id);
  if (!record || !canSeeRecord(user, module, record)) throw notFound('Record');
  return record;
}

const roleNames = (ids: string[]) =>
  ids.map((id) => (store.roleDefs.get(id) as RoleDef | undefined)?.name).filter(Boolean) as string[];

function publicCategory(c: DocCategory) {
  return { ...c, roleNames: roleNames(c.roleIds) };
}

/** A file as this person may see it. A restricted file they cannot open shows only that it is there. */
function view(user: User, d: DocumentItem, s: DocSettings) {
  const record = recordOf(d.recordModule, d.recordId);
  if (!canOpen(user, d, s)) {
    return { id: d.id, recordModule: d.recordModule, recordId: d.recordId, categoryId: d.categoryId, createdAt: d.createdAt, locked: true as const };
  }
  return {
    ...d,
    locked: false as const,
    canChange: canChange(user, d, record, s),
  };
}

function clientSettings(s: DocSettings, module?: string) {
  return {
    maxFileMb: s.maxFileMb,
    shrinkPhotos: s.shrinkPhotos,
    types: s.types,
    categories: s.categories.filter((c) => !module || c.modules.includes(module)).map(publicCategory),
  };
}

async function freeBytes(req: Request, extra = 0) {
  return (await allowanceMb(bankId(req))) * MB - usedBytes() + extra;
}

const cleanName = (name: unknown) =>
  String(name ?? '').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

function bodyBytes(req: Request): Buffer {
  return Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
}

// ---------- settings and space (Setup › Documents) ----------

documentsRouter.get('/settings', requireAuth, wrap((_req, res) => {
  res.json({ ...clientSettings(docSettings()), kinds: FILE_KINDS, maxFileChoices: MAX_FILE_CHOICES });
}));

documentsRouter.put(
  '/settings',
  requireAuth,
  requireRole('admin'),
  validateBody(z.object({
    maxFileMb: z.number().int(),
    shrinkPhotos: z.boolean(),
    types: z.array(z.enum(FILE_KINDS)).min(1, 'Allow at least one kind of file.'),
  })),
  wrap((req, res) => {
    const b = req.body as { maxFileMb: number; shrinkPhotos: boolean; types: string[] };
    if (!MAX_FILE_CHOICES.includes(b.maxFileMb)) throw new ApiError(422, 'validation_error', `Pick one of ${MAX_FILE_CHOICES.join(', ')} MB.`);
    const s = saveDocSettings({ ...docSettings(), maxFileMb: b.maxFileMb, shrinkPhotos: b.shrinkPhotos, types: [...new Set(b.types)] });
    store.logAudit(req.user!.name, 'documents.settings', `Set the largest file to ${s.maxFileMb} MB, photo shrinking ${s.shrinkPhotos ? 'on' : 'off'}, ${s.types.length} file kinds`);
    res.json(clientSettings(s));
  }),
);

documentsRouter.get('/space', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  if ((await purgeDocuments(bankId(req))).length) await req.bankStore!.flush();
  const s = docSettings();
  const all = store.documents.all() as DocumentItem[];
  const where = (d: DocumentItem) => {
    const r = recordOf(d.recordModule, d.recordId);
    return { recordLabel: labelOf(r) || 'Deleted record', recordKind: SINGULAR[d.recordModule] ?? d.recordModule, recordGone: !r };
  };
  const counts: Record<string, number> = {};
  for (const d of all) if (!d.deletedAt) counts[d.categoryId] = (counts[d.categoryId] ?? 0) + 1;
  res.json({
    ...usage(),
    allowanceBytes: (await allowanceMb(bankId(req))) * MB,
    categoryCounts: counts,
    largest: all.filter((d) => !d.deletedAt && !d.nameOnly).sort((a, b) => b.size - a.size).slice(0, 8)
      .map((d) => ({ id: d.id, name: d.name, size: d.size, addedByName: d.addedByName, createdAt: d.createdAt, recordModule: d.recordModule, recordId: d.recordId, ...where(d) })),
    deleted: all.filter((d) => d.deletedAt).sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)))
      .map((d) => ({ id: d.id, name: d.name, size: d.size, deletedAt: d.deletedAt, deletedByName: d.deletedByName, daysLeft: daysLeft(d.deletedAt!), recordModule: d.recordModule, recordId: d.recordId, ...where(d) })),
    settings: clientSettings(s),
  });
}));

// ---------- categories ----------

const categorySchema = z.object({
  name: z.string().trim().min(1, 'Give the category a name.').max(60),
  modules: z.array(z.enum(DOC_MODULES)).min(1, 'Pick at least one module.'),
  restricted: z.boolean(),
  roleIds: z.array(z.string().min(1).max(120)).max(60),
});

function checkCategory(b: z.infer<typeof categorySchema>, s: DocSettings, selfId: string | null): DocCategory {
  if (s.categories.some((c) => c.id !== selfId && c.name.toLowerCase() === b.name.toLowerCase())) {
    throw new ApiError(422, 'category_name_taken', `There is already a category called “${b.name}”.`);
  }
  const roles = [...new Set(b.roleIds)].filter((id) => store.roleDefs.get(id));
  if (b.restricted && !roles.some((id) => id !== 'role-admin')) {
    throw new ApiError(422, 'category_roles', 'Pick at least one role besides Admin that can open these files.');
  }
  return { id: selfId ?? newId('cat'), name: b.name, modules: [...new Set(b.modules)], restricted: b.restricted, roleIds: b.restricted ? roles : [] };
}

documentsRouter.post('/categories', requireAuth, requireRole('admin'), validateBody(categorySchema), wrap((req, res) => {
  const s = docSettings();
  if (s.categories.length >= MAX_CATEGORIES) throw new ApiError(422, 'category_limit', `A bank can have up to ${MAX_CATEGORIES} categories.`);
  const c = checkCategory(req.body, s, null);
  // New categories go before Other, which stays last.
  const others = s.categories.filter((x) => x.id !== OTHER_ID);
  saveDocSettings({ ...s, categories: [...others, c, ...s.categories.filter((x) => x.id === OTHER_ID)] });
  store.logAudit(req.user!.name, 'documents.category', `Added the document category ${c.name}${c.restricted ? ' (restricted)' : ''}`);
  res.status(201).json(publicCategory(c));
}));

documentsRouter.put('/categories/:id', requireAuth, requireRole('admin'), validateBody(categorySchema), wrap((req, res) => {
  const s = docSettings();
  const old = s.categories.find((c) => c.id === req.params.id);
  if (!old) throw notFound('Category');
  if (old.id === OTHER_ID) throw new ApiError(422, 'category_fixed', '“Other” is where files go when nothing else fits, so it cannot be changed.');
  const c = checkCategory(req.body, s, old.id);
  saveDocSettings({ ...s, categories: s.categories.map((x) => (x.id === old.id ? c : x)) });
  store.logAudit(req.user!.name, 'documents.category', `Changed the document category ${c.name}${c.restricted ? ` (opens for ${roleNames(c.roleIds).join(', ')})` : ''}`);
  res.json(publicCategory(c));
}));

documentsRouter.delete('/categories/:id', requireAuth, requireRole('admin'), wrap((req, res) => {
  const s = docSettings();
  const old = s.categories.find((c) => c.id === req.params.id);
  if (!old) throw notFound('Category');
  if (old.id === OTHER_ID) throw new ApiError(422, 'category_fixed', '“Other” is where files go when nothing else fits, so it cannot be deleted.');
  let moved = 0;
  for (const d of store.documents.all() as DocumentItem[]) {
    if (d.categoryId !== old.id) continue;
    store.documents.update(d.id, { categoryId: OTHER_ID, history: addHistory(d, req.user!.name, `Moved to Other: the category ${old.name} was deleted`) });
    moved++;
  }
  saveDocSettings({ ...s, categories: s.categories.filter((c) => c.id !== old.id) });
  store.logAudit(req.user!.name, 'documents.category', `Deleted the document category ${old.name}; ${moved} file(s) moved to Other`);
  res.json({ moved });
}));

// ---------- files on a record ----------

const recordQuery = (req: Request) => {
  const module = String(req.query.module ?? '');
  const recordId = String(req.query.recordId ?? '');
  if (!(DOC_MODULES as readonly string[]).includes(module) || !recordId) throw new ApiError(422, 'validation_error', 'Say which record.');
  return { module, recordId };
};

documentsRouter.get('/', requireAuth, wrap(async (req, res) => {
  const u = me(req);
  const { module, recordId } = recordQuery(req);
  const record = recordFor(u, module, recordId);
  const s = docSettings();
  const docs = (store.documents.all() as DocumentItem[])
    .filter((d) => d.recordModule === module && d.recordId === recordId && !d.deletedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({
    docs: docs.map((d) => view(u, d, s)),
    canAdd: canAdd(u, module, record),
    freeBytes: Math.max(0, await freeBytes(req)),
    settings: clientSettings(s, module),
  });
}));

documentsRouter.post('/', requireAuth, raw, wrap(async (req, res) => {
  const u = me(req);
  const { module, recordId } = recordQuery(req);
  const record = recordFor(u, module, recordId);
  if (!canAdd(u, module, record)) throw forbidden('You can’t add files to this record.');
  const s = docSettings();
  const name = cleanName(req.query.name);
  if (!name) throw new ApiError(422, 'validation_error', 'The file needs a name.');
  const cat = s.categories.find((c) => c.id === String(req.query.categoryId ?? ''));
  const categoryId = cat && cat.modules.includes(module) ? cat.id : OTHER_ID;
  const bytes = bodyBytes(req);
  const checked = checkFile(name, bytes, s, await freeBytes(req));
  if ('problem' in checked) throw new ApiError(checked.code === 'files_full' ? 409 : 422, checked.code, checked.problem);
  const id = newId('doc');
  await saveContent(bankId(req), id, bytes);
  const now = new Date().toISOString();
  const shrunkFrom = Number(req.query.shrunkFrom) || 0;
  const doc: DocumentItem = {
    id, recordModule: module, recordId, name, size: bytes.length, mime: checked.mime, categoryId,
    addedById: u.id, addedByName: u.name, nameOnly: false, deletedAt: null, deletedByName: null,
    history: [{ at: now, by: u.name, text: shrunkFrom > bytes.length ? `Added by ${u.name} (photo shrunk from ${sizeTextOf(shrunkFrom)})` : `Added by ${u.name}` }],
    createdAt: now, updatedAt: now,
  };
  store.documents.create(doc);
  store.logAudit(u.name, 'document.add', `Added ${name} to the ${SINGULAR[module]} ${labelOf(record)}`);
  res.status(201).json({ doc: view(u, doc, s), freeBytes: Math.max(0, await freeBytes(req)) });
}));

const sizeTextOf = (b: number) => (b >= MB ? `${(b / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** The file, checked: on a record this person can see, and one they can open. */
function openable(req: Request, id: string) {
  const u = me(req);
  const d = loadDoc(id);
  const record = recordOf(d.recordModule, d.recordId);
  if (!record || !canSeeRecord(u, d.recordModule, record)) throw notFound('File');
  const s = docSettings();
  if (!canOpen(u, d, s)) throw forbidden(`Only ${roleNames(categoryOf(s, d.categoryId).roleIds).join(', ') || 'some roles'} and whoever added it can open ${categoryOf(s, d.categoryId).name} files.`);
  return { u, d, record, s };
}

function changeable(req: Request, id: string, verb: string) {
  const o = openable(req, id);
  if (o.d.deletedAt) throw notFound('File');
  if (!canChange(o.u, o.d, o.record, o.s)) throw forbidden(`${CHANGE_WHY} ${verb} this file.`);
  return o;
}

// GET /api/documents/:id/content — the bytes. Opening a restricted file is written in its history and the audit log.
documentsRouter.get('/:id/content', requireAuth, wrap(async (req, res) => {
  const { u, d, s } = openable(req, req.params.id);
  if (d.deletedAt && u.role !== 'admin') throw notFound('File');
  if (d.nameOnly) throw new ApiError(404, 'name_only', 'Only the name of this file was kept. Ask whoever added it for a copy.');
  const bytes = await readContent(bankId(req), d.id);
  if (!bytes) throw new ApiError(404, 'content_missing', 'This file’s contents are missing.');
  if (categoryOf(s, d.categoryId).restricted) {
    const who = `${u.name}, ${roleName(u).toLowerCase()}`;
    store.documents.update(d.id, { history: addHistory(d, u.name, `Opened by ${who}`) });
    store.logAudit(u.name, 'document.open', `Opened the restricted file ${d.name}`);
    await req.bankStore!.flush();
  }
  const inline = req.query.inline === '1';
  res.setHeader('Content-Type', d.mime || 'application/octet-stream');
  res.setHeader('Content-Length', String(bytes.length));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'");
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${d.name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(d.name)}`);
  res.end(bytes);
}));

// PATCH /api/documents/:id — rename it or change its category.
documentsRouter.patch(
  '/:id',
  requireAuth,
  validateBody(z.object({ name: z.string().max(MAX_NAME + 20).optional(), categoryId: z.string().max(120).optional() })),
  wrap((req, res) => {
    const { u, d, s } = changeable(req, req.params.id, 'rename or move');
    const patch: Partial<DocumentItem> = {};
    let history = d.history;
    if (req.body.name !== undefined) {
      const name = cleanName(req.body.name);
      if (!name) throw new ApiError(422, 'validation_error', 'Give the file a name.');
      if (name !== d.name) {
        patch.name = name;
        history = addHistory({ ...d, history }, u.name, `Renamed by ${u.name} from “${d.name}”`);
      }
    }
    if (req.body.categoryId !== undefined && req.body.categoryId !== d.categoryId) {
      const cat = s.categories.find((c) => c.id === req.body.categoryId);
      if (!cat || !cat.modules.includes(d.recordModule)) throw new ApiError(422, 'validation_error', 'That category is not used on this kind of record.');
      patch.categoryId = cat.id;
      history = addHistory({ ...d, history }, u.name, `Moved to ${cat.name} by ${u.name}`);
    }
    if (!Object.keys(patch).length) return res.json(view(u, d, s));
    const next = store.documents.update(d.id, { ...patch, history, updatedAt: new Date().toISOString() }) as DocumentItem;
    res.json(view(u, next, s));
  }),
);

// PUT /api/documents/:id/content — replace the file with a new one; the old one is not kept (decision 6).
documentsRouter.put('/:id/content', requireAuth, raw, wrap(async (req, res) => {
  const { u, d, s } = changeable(req, req.params.id, 'replace');
  const name = cleanName(req.query.name) || d.name;
  const bytes = bodyBytes(req);
  const checked = checkFile(name, bytes, s, await freeBytes(req, d.nameOnly ? 0 : d.size));
  if ('problem' in checked) throw new ApiError(checked.code === 'files_full' ? 409 : 422, checked.code, checked.problem);
  await saveContent(bankId(req), d.id, bytes);
  const next = store.documents.update(d.id, {
    name, size: bytes.length, mime: checked.mime, nameOnly: false, updatedAt: new Date().toISOString(),
    history: addHistory(d, u.name, `Replaced by ${u.name}${name !== d.name ? ` (was “${d.name}”)` : ''}`),
  }) as DocumentItem;
  store.logAudit(u.name, 'document.replace', `Replaced ${d.name}`);
  res.json({ doc: view(u, next, s), freeBytes: Math.max(0, await freeBytes(req)) });
}));

// DELETE /api/documents/:id — to Recently deleted, for 30 days.
documentsRouter.delete('/:id', requireAuth, wrap((req, res) => {
  const { u, d } = changeable(req, req.params.id, 'delete');
  store.documents.update(d.id, { deletedAt: new Date().toISOString(), deletedByName: u.name, history: addHistory(d, u.name, `Deleted by ${u.name}`) });
  store.logAudit(u.name, 'document.delete', `Deleted ${d.name}`);
  res.status(204).end();
}));

// POST /api/documents/:id/restore — Undo, or Restore from Setup › Documents.
documentsRouter.post('/:id/restore', requireAuth, wrap((req, res) => {
  const { u, d, record, s } = openable(req, req.params.id);
  if (!d.deletedAt) return res.json(view(u, d, s));
  if (u.role !== 'admin' && !canChange(u, d, record, s)) throw forbidden(`${CHANGE_WHY} restore this file.`);
  const next = store.documents.update(d.id, { deletedAt: null, deletedByName: null, history: addHistory(d, u.name, `Restored by ${u.name}`) }) as DocumentItem;
  store.logAudit(u.name, 'document.restore', `Restored ${d.name}`);
  res.json(view(u, next, s));
}));

// DELETE /api/documents/:id/forever — admins remove a deleted file now, freeing its space.
documentsRouter.delete('/:id/forever', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const d = loadDoc(req.params.id);
  if (!d.deletedAt) throw new ApiError(422, 'not_deleted', 'Delete the file first; it then waits in Recently deleted.');
  store.documents.remove(d.id);
  await removeContents(bankId(req), [d.id]);
  store.logAudit(req.user!.name, 'document.purge', `Removed ${d.name} for good`);
  res.status(204).end();
}));
