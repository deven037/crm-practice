/** Setup 3.0 (module 12): calls to the Setup routes on the server (server/src/routes/setup.ts and friends). */
import { apiFetch } from '../../data/apiFetch';
import type { AuditEntry, CustomFieldModule, SetupRule, SetupSnapshot, User } from '../../types';

export interface SetupChange { change: 'add' | 'change' | 'remove'; area: string; name: string }
export interface SetupProblem { level: 'error' | 'warning'; area: string; itemId: string; message: string }

export interface DraftState {
  revision: string;
  dirty: boolean;
  by: string | null;
  at: string | null;
  changes: SetupChange[];
  problems: SetupProblem[];
  settings: SetupSnapshot;
  live: SetupSnapshot | null;
  core: Record<string, { key: string; label: string; type: string }[]>;
  /** Own modules: which are published, how many records each holds and in which stage, and keys already taken. */
  facts: { published: string[]; taken: string[]; records: Record<string, number>; stages: Record<string, Record<string, number>> };
}

export interface SetupVersionMeta { id: string; number: number; createdAt: string; author: string; note: string; changes?: SetupChange[] }

export interface FieldRow {
  key: string;
  label: string;
  type: string;
  core: boolean;
  def: SetupSnapshot['customFieldDefs'][number] | null;
  usedIn: { kind: string; name: string }[];
}

export interface RuleTestResult {
  checks: { field: string; op: string; value: string; have: string; pass: boolean }[];
  formula: { pass: boolean; error?: string } | null;
  applies: boolean;
  blocks: boolean;
  verdict: string;
}

export interface BinRow { id: string; module: string; label: string; deletedBy: string; deletedAt: string; withIt: number; daysLeft: number }

const json = (body: unknown) => ({ body: JSON.stringify(body) });

export const getDraft = () => apiFetch<DraftState>('/setup/draft');
export const saveDraft = (revision: string, settings: SetupSnapshot) =>
  apiFetch<DraftState>('/setup/draft', { method: 'PUT', ...json({ revision, settings }) });
export const discardDraft = (revision: string) => apiFetch<void>('/setup/draft', { method: 'DELETE', ...json({ revision }) });
export const publishDraft = (revision: string, note: string) =>
  apiFetch<SetupVersionMeta>('/setup/publish', { method: 'POST', ...json({ revision, note }) });
export const listVersions = () => apiFetch<SetupVersionMeta[]>('/setup/versions');
export const restoreVersion = (id: string, revision: string) =>
  apiFetch<DraftState>(`/setup/versions/${encodeURIComponent(id)}/restore`, { method: 'POST', ...json({ revision }) });
export const getFields = (module: CustomFieldModule) => apiFetch<FieldRow[]>(`/setup/fields/${module}`);
export const testFormula = (body: { module: CustomFieldModule; formula: string; values?: Record<string, string | number | null>; recordId?: string; fieldKey?: string }) =>
  apiFetch<{ value: string | number | boolean | null } | { error: string; pos: number }>('/setup/formula/test', { method: 'POST', ...json(body) });
export const testRule = (rule: SetupRule, recordId: string) =>
  apiFetch<RuleTestResult>('/setup/rules/test', { method: 'POST', ...json({ rule, recordId }) });

export const listBin = () => apiFetch<BinRow[]>('/recycleBin');
export const restoreBin = (id: string) => apiFetch<{ restored: number; skipped: number }>(`/recycleBin/${id}/restore`, { method: 'POST' });
export const purgeBinEntry = (id: string) => apiFetch<void>(`/recycleBin/${id}`, { method: 'DELETE' });

export const listUsers = () => apiFetch<{ data: User[] }>('/users?pageSize=100').then((r) => r.data);
export const placeUser = (id: string, body: { roleId: string; branchId: string | null; teamId: string | null }) =>
  apiFetch<User>(`/users/${id}/placement`, { method: 'PUT', ...json(body) });
export type WithInvite = User & { inviteToken?: string; inviteExpiresAt?: string };
export const createUser = (body: { name: string; email: string; role: string }) => apiFetch<WithInvite>('/users', { method: 'POST', ...json(body) });
export const inviteUser = (id: string) => apiFetch<{ inviteToken: string; inviteExpiresAt: string }>(`/users/${id}/invite`, { method: 'POST' });
export const inviteLink = (token: string) => `${window.location.origin}/invite?token=${encodeURIComponent(token)}`;
export const toggleUser = (id: string) => apiFetch<User>(`/users/${id}/toggle-active`, { method: 'POST' });

export const listAudit = () => apiFetch<{ data: AuditEntry[] } | AuditEntry[]>('/audit?pageSize=100').then((r) => (Array.isArray(r) ? r : r.data));
