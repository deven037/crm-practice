import { type ModuleIn, isIn, modulesIn } from './modules.js';
import { ownModules } from './ownModule.js';
import { store } from './db.js';
import { getDb } from './pg.js';
import { getBank } from './banks.js';
import { can, ownerOf, viewerOf } from './access.js';
import { roleIdOf } from './layoutModel.js';
import { isManager } from './viewModel.js';
import { findRecord } from './notes.js';
import { sampleContents } from './docSamples.js';
import type { DocCategory, DocSettings, DocumentItem, RoleDef, User } from './types.js';

/**
 * Documents on records (Phase 4, design/v3/documents.html, decisions 1-8).
 *
 * What a file is lives in `documents` and is loaded with the rest of the bank. Its bytes live in
 * `document_contents` and are read only when someone opens it, so a bank's files never sit in memory.
 */

/** Modules whose record pages have a Documents card (decision 7). */
export const DOC_MODULES = modulesIn('documents');
export const hasDocuments = (module: string): boolean => isIn('documents', module);
export type DocModule = ModuleIn<'documents'>;

/** File kinds a bank may allow (decision 4). Programs, zips and macro files are never allowed. */
export const FILE_KINDS = ['pdf', 'jpg', 'png', 'webp', 'docx', 'xlsx', 'csv', 'txt'] as const;
export type FileKind = (typeof FILE_KINDS)[number];
const MIME: Record<FileKind, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv', txt: 'text/plain',
};
const EXTS: Record<FileKind, string[]> = {
  pdf: ['pdf'], jpg: ['jpg', 'jpeg'], png: ['png'], webp: ['webp'], docx: ['docx'], xlsx: ['xlsx'], csv: ['csv'], txt: ['txt'],
};
const KIND_WORD: Record<FileKind, string> = { pdf: 'PDF', jpg: 'JPG', png: 'PNG', webp: 'WebP', docx: 'Word', xlsx: 'Excel', csv: 'CSV', txt: 'text' };

/** The largest file the platform takes at all; banks pick from MAX_FILE_CHOICES (decision 2). */
export const MAX_FILE_CHOICES = [1, 2, 5, 10];
export const PLATFORM_MAX_FILE_MB = 10;
/** File space the platform owner can give a bank (decision 2). */
export const ALLOWANCE_CHOICES = [10, 25, 50, 100, 200];
export const DEFAULT_ALLOWANCE_MB = 50;
export const TEST_BANK_ALLOWANCE_MB = 10;
/** Deleted files can be restored for this long (decision 6). */
export const KEEP_DELETED_DAYS = 30;
export const MAX_NAME = 160;
export const MAX_HISTORY = 40;
export const MAX_CATEGORIES = 30;
export const SETTINGS_ID = 'bank';
export const OTHER_ID = 'cat-other';

const MB = 1024 * 1024;
export const sizeText = (b: number) => (b >= MB ? `${(b / MB).toFixed(b >= 10 * MB ? 0 : 1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

// ---------- settings ----------

/** The categories a bank starts with. Restricted ones open for admins and reps (not read-only roles) until an admin changes that. */
export function defaultCategories(): DocCategory[] {
  const roles = (store.roleDefs.all() as RoleDef[]).filter((r) => r.baseRole !== 'viewer' && r.id !== 'role-viewer').map((r) => r.id);
  // The bank's own modules take the kinds of file every module takes.
  const all = [...DOC_MODULES, ...ownModules().filter((m) => m.cfg.docs).map((m) => m.id as DocModule)];
  const people = ['leads', 'contacts', 'deals'];
  return [
    { id: 'cat-identity', name: 'Identity proof', modules: people, restricted: true, roleIds: roles },
    { id: 'cat-address', name: 'Address proof', modules: people, restricted: true, roleIds: roles },
    { id: 'cat-income', name: 'Income proof', modules: ['contacts', 'deals'], restricted: true, roleIds: roles },
    { id: 'cat-signed', name: 'Signed forms', modules: all, restricted: false, roleIds: [] },
    { id: 'cat-statements', name: 'Statements', modules: ['contacts', 'accounts', 'deals'], restricted: false, roleIds: [] },
    { id: 'cat-photos', name: 'Photos', modules: all, restricted: false, roleIds: [] },
    { id: OTHER_ID, name: 'Other', modules: all, restricted: false, roleIds: [] },
  ];
}

/** The bank's settings, or the starting ones when an admin has not changed anything yet. */
export function docSettings(): DocSettings {
  const saved = store.docSettings.get(SETTINGS_ID) as DocSettings | undefined;
  if (saved) return saved;
  return { id: SETTINGS_ID, maxFileMb: 5, shrinkPhotos: true, types: [...FILE_KINDS], categories: defaultCategories() };
}

/** A module that starts to keep files gets the categories that cover every module. */
export function openCategoriesTo(module: string) {
  const saved = store.docSettings.get(SETTINGS_ID) as DocSettings | undefined;
  if (!saved) return;
  const fits = (c: DocCategory) => !c.modules.includes(module as DocModule) && DOC_MODULES.every((m) => c.modules.includes(m));
  if (saved.categories.some(fits)) saveDocSettings({ ...saved, categories: saved.categories.map((c) => (fits(c) ? { ...c, modules: [...c.modules, module as DocModule] } : c)) });
}

export function saveDocSettings(s: DocSettings): DocSettings {
  const next = { ...s, id: SETTINGS_ID };
  if (store.docSettings.get(SETTINGS_ID)) store.docSettings.replace(SETTINGS_ID, next);
  else store.docSettings.create(next);
  return next;
}

export const categoryOf = (s: DocSettings, id: string): DocCategory =>
  s.categories.find((c) => c.id === id) ?? s.categories.find((c) => c.id === OTHER_ID) ?? defaultCategories().at(-1)!;

// ---------- what kind of file ----------

const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');
const startsWith = (b: Buffer, bytes: number[]) => bytes.every((x, i) => b[i] === x);

/** What the bytes are, from their first bytes, never from what the upload claims. null: none of ours. */
function sniff(b: Buffer, ext: string): FileKind | null {
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'jpg';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04])) {
    // A Word or Excel file is a zip with word/ or xl/ inside. Macro files (.docm, .xlsm) are never accepted by name.
    const text = b.toString('latin1');
    if (ext === 'docx' && text.includes('word/')) return 'docx';
    if (ext === 'xlsx' && text.includes('xl/')) return 'xlsx';
    return null;
  }
  if (ext === 'csv' || ext === 'txt') {
    if (b.includes(0)) return null;
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(b);
      return ext;
    } catch {
      return null;
    }
  }
  return null;
}

export const allowedText = (types: string[]) => {
  const words = FILE_KINDS.filter((k) => types.includes(k)).map((k) => KIND_WORD[k]);
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
};

/** Checks one file against the bank's settings and space. Returns its kind and type, or the message to show. */
export function checkFile(name: string, bytes: Buffer, s: DocSettings, freeBytes: number): { kind: FileKind; mime: string } | { problem: string; code: string } {
  const ext = extOf(name);
  const shown = `“${name}”`;
  if (bytes.length === 0) return { code: 'file_empty', problem: `${shown} is empty.` };
  const kind = sniff(bytes, ext);
  const extKind = FILE_KINDS.find((k) => EXTS[k].includes(ext));
  if (!kind || !extKind || (kind !== extKind && !(isImage(kind) && isImage(extKind)))) {
    return { code: 'file_type', problem: `${shown} can’t be added: ${ext ? `.${ext} files aren’t allowed` : 'it is not a kind of file the bank allows'}. Allowed: ${allowedText(s.types)}.` };
  }
  if (!s.types.includes(kind)) return { code: 'file_type', problem: `${shown} can’t be added: the bank doesn’t allow ${KIND_WORD[kind]} files. Allowed: ${allowedText(s.types)}.` };
  const max = Math.min(s.maxFileMb, PLATFORM_MAX_FILE_MB) * MB;
  if (bytes.length > max) return { code: 'file_too_big', problem: `${shown} is ${sizeText(bytes.length)}. The largest file allowed is ${s.maxFileMb} MB.` };
  if (bytes.length > freeBytes) {
    return { code: 'files_full', problem: `There isn’t room for ${shown}: the bank has ${sizeText(Math.max(0, freeBytes))} of file space left. An admin can free space in Setup › Documents.` };
  }
  return { kind, mime: MIME[kind] };
}
const isImage = (k: FileKind) => k === 'jpg' || k === 'png' || k === 'webp';

// ---------- who may do what ----------

type Rec = { id: string } & Record<string, unknown>;

export function recordOf(module: string, id: string): Rec | undefined {
  if (!hasDocuments(module)) return undefined;
  return (store as unknown as Record<string, { get: (id: string) => Rec | undefined }>)[module].get(id);
}

const userOf = (id: string) => store.users.get(id) as User | undefined;

export function canSeeRecord(user: User, module: string, record: Rec) {
  return can(viewerOf(user), module, 'view', record);
}
/** Adding files needs the right to change the record. */
export function canAdd(user: User, module: string, record: Rec) {
  return user.role !== 'viewer' && can(viewerOf(user), module, 'edit', record);
}
/** Decision 5: restricted categories open for their roles, admins, and whoever added the file. */
export function canOpen(user: User, doc: DocumentItem, s: DocSettings) {
  const cat = categoryOf(s, doc.categoryId);
  if (!cat.restricted || user.role === 'admin' || doc.addedById === user.id) return true;
  return cat.roleIds.includes(roleIdOf(user));
}
/** Decision 6: whoever added it, the record's owner, managers and admins (and only if they can open it). */
export function canChange(user: User, doc: DocumentItem, record: Rec | undefined, s: DocSettings) {
  if (user.role === 'viewer' || !canOpen(user, doc, s)) return false;
  if (doc.addedById === user.id || isManager(user)) return true;
  return !!record && ownerOf(doc.recordModule, record) === user.id;
}
export const CHANGE_WHY = 'Only the person who added it, the record’s owner, managers and admins can';

export function roleName(user: User) {
  const r = store.roleDefs.get(roleIdOf(user)) as RoleDef | undefined;
  return r?.name ?? user.role;
}

/** A history line, newest first, kept short. */
export function addHistory(doc: DocumentItem, by: string, text: string): DocumentItem['history'] {
  return [{ at: new Date().toISOString(), by, text }, ...(doc.history ?? [])].slice(0, MAX_HISTORY);
}

// ---------- space ----------

const liveDocs = () => (store.documents.all() as DocumentItem[]).filter((d) => !d.nameOnly);

/** Bytes the bank's files take, deleted ones included until they are removed for good. */
export function usedBytes(): number {
  return liveDocs().reduce((sum, d) => sum + d.size, 0);
}

export function usage() {
  const byModule: Record<string, number> = {};
  let deleted = 0;
  for (const d of liveDocs()) {
    if (d.deletedAt) deleted += d.size;
    else byModule[d.recordModule] = (byModule[d.recordModule] ?? 0) + d.size;
  }
  return { usedBytes: usedBytes(), byModule, deletedBytes: deleted };
}

/** The file space this bank may use, in MB: what the platform owner set, else 50 (10 for a test bank). */
export async function allowanceMb(bankId: string): Promise<number> {
  const bank = await getBank(bankId);
  if (!bank) return TEST_BANK_ALLOWANCE_MB;
  return bank.fileAllowanceMb ?? (bank.keep ? DEFAULT_ALLOWANCE_MB : TEST_BANK_ALLOWANCE_MB);
}

// ---------- bytes ----------

/** After the demo bank is reset: only the sample files' bytes remain, written fresh. */
export async function resetDocumentContents(bankId: string): Promise<void> {
  const db = await getDb();
  await db.query('DELETE FROM document_contents WHERE bank_id = $1', [bankId]);
  for (const [id, bytes] of sampleContents()) await saveContent(bankId, id, bytes);
}

export async function saveContent(bankId: string, id: string, bytes: Buffer): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO document_contents (bank_id, id, data) VALUES ($1, $2, $3)
     ON CONFLICT (bank_id, id) DO UPDATE SET data = EXCLUDED.data`,
    [bankId, id, bytes],
  );
}

export async function readContent(bankId: string, id: string): Promise<Buffer | undefined> {
  const db = await getDb();
  const { rows } = await db.query<{ data: Uint8Array | Buffer }>('SELECT data FROM document_contents WHERE bank_id = $1 AND id = $2', [bankId, id]);
  return rows[0] ? Buffer.from(rows[0].data) : undefined;
}

export async function removeContents(bankId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  await db.query('DELETE FROM document_contents WHERE bank_id = $1 AND id = ANY($2::text[])', [bankId, ids]);
}

/**
 * Removes files for good: deleted more than 30 days ago, or left on a record that is gone and
 * no longer in the recycle bin. Returns the ids removed; their bytes go too.
 */
export async function purgeDocuments(bankId: string, now = Date.now()): Promise<string[]> {
  const cutoff = now - KEEP_DELETED_DAYS * 24 * 3600 * 1000;
  const binned = new Set((store.recycleBin.all() as { module: string; record: { id: string } }[]).map((e) => `${e.module}:${e.record?.id}`));
  const gone = (store.documents.all() as DocumentItem[]).filter((d) =>
    (d.deletedAt && Date.parse(d.deletedAt) < cutoff) ||
    // Files of a module that is switched off, or waiting in the recycle bin, stay.
    (!findRecord(d.recordModule, d.recordId) && !binned.has(`${d.recordModule}:${d.recordId}`)),
  ).map((d) => d.id);
  if (!gone.length) return [];
  store.documents.removeMany(gone);
  await removeContents(bankId, gone);
  return gone;
}

/** The days left before a deleted file is removed for good. */
export const daysLeft = (deletedAt: string, now = Date.now()) =>
  Math.max(0, Math.ceil((Date.parse(deletedAt) + KEEP_DELETED_DAYS * 24 * 3600 * 1000 - now) / (24 * 3600 * 1000)));
