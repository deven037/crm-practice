/**
 * Documents on records (design/v3/documents.html): the rules the screens need before a file goes
 * up. The server checks everything again by the file's first bytes; these give the same message
 * straight away and keep the screens honest about what will happen.
 */

export const DOC_MODULES = ['leads', 'contacts', 'accounts', 'deals', 'tickets', 'quotes', 'products', 'campaigns'] as const;
export type DocModule = (typeof DOC_MODULES)[number];
export const isDocModule = (m: string): m is DocModule => (DOC_MODULES as readonly string[]).includes(m);

export const MODULE_NAMES: Record<DocModule, string> = {
  leads: 'Leads', contacts: 'Contacts', accounts: 'Accounts', deals: 'Deals', tickets: 'Tickets', quotes: 'Quotes', products: 'Products', campaigns: 'Campaigns',
};
export const SINGULAR: Record<DocModule, string> = {
  leads: 'lead', contacts: 'contact', accounts: 'account', deals: 'deal', tickets: 'ticket', quotes: 'quote', products: 'product', campaigns: 'campaign',
};

export interface DocHistory { at: string; by: string; text: string }
export interface DocCategory { id: string; name: string; modules: string[]; restricted: boolean; roleIds: string[]; roleNames: string[] }
export interface DocSettings { maxFileMb: number; shrinkPhotos: boolean; types: string[]; categories: DocCategory[] }

/** A file this person may open. */
export interface OpenDoc {
  id: string; recordModule: string; recordId: string; name: string; size: number; mime: string; categoryId: string;
  addedById?: string | null; addedByName: string; nameOnly: boolean; history: DocHistory[]; createdAt: string; updatedAt: string;
  locked: false; canChange: boolean;
}
/** A restricted file they cannot open: only that it is there. */
export interface LockedDoc { id: string; recordModule: string; recordId: string; categoryId: string; createdAt: string; locked: true }
export type Doc = OpenDoc | LockedDoc;

export const OTHER_ID = 'cat-other';
export const KINDS = ['pdf', 'jpg', 'png', 'webp', 'docx', 'xlsx', 'csv', 'txt'] as const;
export type Kind = (typeof KINDS)[number];

/** How the kinds show in Setup: images are one choice made of three. */
export const KIND_GROUPS: { key: string; name: string; sub?: string; kinds: Kind[]; color: string }[] = [
  { key: 'pdf', name: 'PDF', kinds: ['pdf'], color: '#c0392b' },
  { key: 'img', name: 'Images', sub: 'JPG, PNG, WebP', kinds: ['jpg', 'png', 'webp'], color: '#7a4cc2' },
  { key: 'doc', name: 'Word', sub: '.docx', kinds: ['docx'], color: '#2b5fb4' },
  { key: 'xls', name: 'Excel', sub: '.xlsx', kinds: ['xlsx'], color: '#1d7a4c' },
  { key: 'csv', name: 'CSV', kinds: ['csv'], color: '#3f7f70' },
  { key: 'txt', name: 'Text', kinds: ['txt'], color: '#5a6272' },
];

const EXT: Record<string, Kind> = { pdf: 'pdf', jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', docx: 'docx', xlsx: 'xlsx', csv: 'csv', txt: 'txt' };
const KIND_WORD: Record<Kind, string> = { pdf: 'PDF', jpg: 'JPG', png: 'PNG', webp: 'WebP', docx: 'Word', xlsx: 'Excel', csv: 'CSV', txt: 'text' };

export const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');
export const stemOf = (name: string) => { const e = extOf(name); return e ? name.slice(0, -(e.length + 1)) : name; };
export const kindOf = (name: string): Kind | null => EXT[extOf(name)] ?? null;
export const isImageKind = (k: Kind | null) => k === 'jpg' || k === 'png' || k === 'webp';
export const groupOf = (name: string) => KIND_GROUPS.find((g) => g.kinds.includes(kindOf(name) as Kind)) ?? KIND_GROUPS[5];

const MB = 1024 * 1024;
export function sizeText(b: number): string {
  return b >= MB ? `${(b / MB).toFixed(b >= 10 * MB ? 0 : 1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}

export function listText(a: string[]): string {
  return a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

export function allowedText(types: string[]): string {
  return listText(KINDS.filter((k) => types.includes(k)).map((k) => KIND_WORD[k]));
}

/** The message for a file that would be refused, or null when it can go up. */
export function problemWith(file: { name: string; size: number }, s: Pick<DocSettings, 'types' | 'maxFileMb'>, freeBytes: number): string | null {
  const shown = `“${file.name}”`;
  const kind = kindOf(file.name);
  const ext = extOf(file.name);
  if (!kind) return `${shown} can’t be added: ${ext ? `.${ext} files aren’t allowed` : 'it is not a kind of file the bank allows'}. Allowed: ${allowedText(s.types)}.`;
  if (!s.types.includes(kind)) return `${shown} can’t be added: the bank doesn’t allow ${KIND_WORD[kind]} files. Allowed: ${allowedText(s.types)}.`;
  if (file.size === 0) return `${shown} is empty.`;
  if (file.size > s.maxFileMb * MB) return `${shown} is ${sizeText(file.size)}. The largest file allowed is ${s.maxFileMb} MB.`;
  if (file.size > freeBytes) return `There isn’t room for ${shown}: the bank has ${sizeText(Math.max(0, freeBytes))} of file space left. An admin can free space in Setup › Documents.`;
  return null;
}

/** Photos over this size are shrunk before they go up (decision 3). */
export const SHRINK_OVER = 1.2 * MB;
export const SHRINK_EDGE = 2000;
export function shouldShrink(file: { name: string; size: number }, s: Pick<DocSettings, 'shrinkPhotos'>): boolean {
  const k = kindOf(file.name);
  return s.shrinkPhotos && (k === 'jpg' || k === 'png' || k === 'webp') && file.size > SHRINK_OVER;
}

/** Words in a file's name that point to a category (decision 5's categories, and common bank papers). */
const HINTS: [RegExp, string][] = [
  [/\b(pan|aadh?aar|passport|voter|driving|licen[cs]e|kyc|id\s*card|identity)\b/i, 'cat-identity'],
  [/\b(electricity|utility|water|gas|rent|lease|address|bill)\b/i, 'cat-address'],
  [/\b(salary|payslip|pay\s*slip|form\s*16|itr|income|tax\s*return)\b/i, 'cat-income'],
  [/\b(statement|passbook|ledger)\b/i, 'cat-statements'],
  [/\b(signed|application|agreement|form|consent|mandate)\b/i, 'cat-signed'],
  [/(^img[-_ ]?\d|^photo|^dsc|\bphoto\b|\bvisit\b|\bsite\b|^whatsapp image)/i, 'cat-photos'],
];

/** The category a new file most likely belongs in, among those this record offers. Falls back to Other. */
export function guessCategory(name: string, categories: Pick<DocCategory, 'id' | 'name'>[]): string {
  const have = new Set(categories.map((c) => c.id));
  const plain = stemOf(name).replace(/[_.-]+/g, ' ');
  for (const [re, id] of HINTS) if (re.test(plain) && have.has(id)) return id;
  // A category the bank made itself whose name is in the file's name.
  const own = categories.find((c) => c.id !== OTHER_ID && c.name.length > 2 && plain.toLowerCase().includes(c.name.toLowerCase()));
  if (own) return own.id;
  return have.has(OTHER_ID) ? OTHER_ID : categories[0]?.id ?? OTHER_ID;
}

export const categoryOf = (cats: DocCategory[], id: string): DocCategory | undefined => cats.find((c) => c.id === id) ?? cats.find((c) => c.id === OTHER_ID);

/** "Everyone who can open the record", or the roles that can, for a category. */
export function whoOpens(c: Pick<DocCategory, 'restricted' | 'roleNames'> | undefined): string {
  if (!c || !c.restricted) return 'Everyone who can open the record';
  return `${listText(c.roleNames.length ? c.roleNames : ['Admins'])}, and whoever added it`;
}

export const CHANGE_WHY = (kind: string) => `Only the person who added it, the ${kind}’s owner, managers and admins can`;

/** What a preview shows for a file. */
export function previewOf(d: Pick<OpenDoc, 'name' | 'mime' | 'nameOnly'>): 'image' | 'pdf' | 'text' | 'none' | 'gone' {
  if (d.nameOnly) return 'gone';
  const k = kindOf(d.name);
  if (isImageKind(k) || d.mime.startsWith('image/')) return 'image';
  if (k === 'pdf' || d.mime === 'application/pdf') return 'pdf';
  if (k === 'csv' || k === 'txt') return 'text';
  return 'none';
}

/** Filter chips: categories that have files on this record, with how many. */
export function categoryCounts(docs: Doc[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const d of docs) m.set(d.categoryId, (m.get(d.categoryId) ?? 0) + 1);
  return m;
}

/** A tidy name for a file someone types: no path characters, no doubled spaces, and the type kept. */
export function cleanRename(input: string, old: string): string {
  const name = input.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) return '';
  const e = extOf(old);
  return e && extOf(name) !== e ? `${name}.${e}` : name;
}
