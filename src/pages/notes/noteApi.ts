import { apiFetch } from '../../data/apiFetch';
import type { Person } from './noteLogic';

/** Calls for notes and @mentions (server/src/routes/notes.ts). */

export interface Note {
  id: string;
  recordModule: string;
  recordId: string;
  text: string;
  authorId?: string | null;
  /** Empty on notes written before 3.0, which kept no writer. */
  authorName: string;
  mentions: string[];
  mentioned: { id: string; name: string }[];
  editedAt?: string | null;
  createdAt: string;
  canEdit: boolean;
  canDelete: boolean;
  editWhy?: string;
  deleteWhy?: string;
}

export interface RecordNotes { notes: Note[]; canAdd: boolean; maxChars: number; maxMentions: number }

const q = (module: string, recordId: string) => `module=${encodeURIComponent(module)}&recordId=${encodeURIComponent(recordId)}`;

export const listNotes = (module: string, recordId: string) => apiFetch<RecordNotes>(`/notes?${q(module, recordId)}`);

/** People the @ list offers on this record. Kept for a minute, as they rarely change. */
const peopleCache = new Map<string, { at: number; people: Promise<Person[]> }>();
export function listPeople(module: string, recordId: string): Promise<Person[]> {
  const key = `${module}:${recordId}`;
  const hit = peopleCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.people;
  const people = apiFetch<{ people: Person[] }>(`/notes/people?${q(module, recordId)}`).then((r) => r.people);
  people.catch(() => peopleCache.delete(key));
  peopleCache.set(key, { at: Date.now(), people });
  return people;
}

export const addNote = (module: string, recordId: string, text: string, mentions: string[]) =>
  apiFetch<{ note: Note; told: string[] }>('/notes', { method: 'POST', body: JSON.stringify({ module, recordId, text, mentions }) });

export const editNote = (id: string, text: string, mentions: string[]) =>
  apiFetch<{ note: Note; told: string[]; changed: boolean }>(`/notes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ text, mentions }) });

export const deleteNote = (id: string) => apiFetch<void>(`/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
