import { ApiError, BASE_URL, apiFetch, getToken, readError } from '../../data/apiFetch';
import type { Doc, DocCategory, DocSettings, OpenDoc } from './docLogic';

/** Calls for documents on records (server/src/routes/documents.ts). */

export interface RecordDocs { docs: Doc[]; canAdd: boolean; freeBytes: number; settings: DocSettings }

export const listDocs = (module: string, recordId: string) =>
  apiFetch<RecordDocs>(`/documents?module=${encodeURIComponent(module)}&recordId=${encodeURIComponent(recordId)}`);

export interface Upload { abort: () => void; done: Promise<{ doc: OpenDoc; freeBytes: number }> }

/**
 * Sends one file as the raw body, reporting progress. The name and category go in the query.
 * fetch() cannot report upload progress, so this uses XMLHttpRequest.
 */
export function uploadDoc(
  target: { module: string; recordId: string } | { replaceId: string },
  file: Blob, name: string, categoryId: string, onProgress: (share: number) => void, shrunkFrom = 0,
): Upload {
  const xhr = new XMLHttpRequest();
  const q = new URLSearchParams({ name, categoryId });
  if (shrunkFrom) q.set('shrunkFrom', String(shrunkFrom));
  const url = 'replaceId' in target
    ? `${BASE_URL}/api/documents/${encodeURIComponent(target.replaceId)}/content?${q}`
    : `${BASE_URL}/api/documents?${new URLSearchParams({ module: target.module, recordId: target.recordId })}&${q}`;
  const done = new Promise<{ doc: OpenDoc; freeBytes: number }>((resolve, reject) => {
    xhr.open('replaceId' in target ? 'PUT' : 'POST', url);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      let body: any = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new ApiError(xhr.status, body?.error?.code ?? 'request_failed', body?.error?.message ?? `Upload failed (${xhr.status})`, body?.error?.details));
    };
    xhr.onerror = () => reject(new ApiError(0, 'network', 'The upload stopped: check the connection and try again.'));
    xhr.onabort = () => reject(new ApiError(0, 'aborted', 'Stopped.'));
    xhr.send(file);
  });
  return { abort: () => xhr.abort(), done };
}

/** The file's bytes, for a preview or a download. */
export async function fetchContent(id: string): Promise<Blob> {
  const token = getToken();
  const res = await fetch(`${BASE_URL}/api/documents/${encodeURIComponent(id)}/content?inline=1`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw await readError(res);
  return res.blob();
}

/** Saves the file to the person's device under its name. */
export async function downloadDoc(d: Pick<OpenDoc, 'id' | 'name'>): Promise<void> {
  const blob = await fetchContent(d.id);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = d.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const patchDoc = (id: string, patch: { name?: string; categoryId?: string }) =>
  apiFetch<OpenDoc>(`/documents/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
export const deleteDoc = (id: string) => apiFetch<void>(`/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const restoreDoc = (id: string) => apiFetch<OpenDoc>(`/documents/${encodeURIComponent(id)}/restore`, { method: 'POST' });
export const purgeDoc = (id: string) => apiFetch<void>(`/documents/${encodeURIComponent(id)}/forever`, { method: 'DELETE' });

// ---------- Setup › Documents ----------

export interface SpaceRow { id: string; name: string; size: number; recordModule: string; recordId: string; recordLabel: string; recordKind: string; recordGone: boolean }
export interface Space {
  usedBytes: number; allowanceBytes: number; byModule: Record<string, number>; deletedBytes: number;
  categoryCounts: Record<string, number>;
  largest: (SpaceRow & { addedByName: string; createdAt: string })[];
  deleted: (SpaceRow & { deletedAt: string; deletedByName: string | null; daysLeft: number })[];
  settings: DocSettings;
}
export const getSpace = () => apiFetch<Space>('/documents/space');
export const saveSettings = (s: { maxFileMb: number; shrinkPhotos: boolean; types: string[] }) =>
  apiFetch<DocSettings>('/documents/settings', { method: 'PUT', body: JSON.stringify(s) });

export type CategoryBody = Pick<DocCategory, 'name' | 'modules' | 'restricted' | 'roleIds'>;
export const addCategory = (b: CategoryBody) => apiFetch<DocCategory>('/documents/categories', { method: 'POST', body: JSON.stringify(b) });
export const editCategory = (id: string, b: CategoryBody) => apiFetch<DocCategory>(`/documents/categories/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(b) });
export const removeCategory = (id: string) => apiFetch<{ moved: number }>(`/documents/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
