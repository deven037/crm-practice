/** Data Studio (module 13): calls to server/src/routes/analysis.ts. */
import { apiFetch } from '../../data/apiFetch';
import type { DsFilter } from './dsLogic';
import type { ReportChart } from './dsReport';

/** Repository, branch, script and links come to admins only; bank staff get null (H4). */
export interface PipelineConfig {
  repository: string | null;
  repository_url: string | null;
  workflow_url: string | null;
  ref: string | null;
  script: string | null;
  workflow: string | null;
  ready: boolean;
  max_rows: number;
  max_dataset_bytes: number;
  max_fields: number;
  runs_per_hour: number;
  active_per_user: number;
  artifact_days: number;
  artifacts_kept: number;
  script_seconds: number;
  report_bytes: number;
}

export interface SavedDataset {
  id: string;
  name: string;
  module: string;
  fields: string[];
  filters: DsFilter[];
  ownerId: string;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = 'queued' | 'running' | 'complete' | 'failed';
export interface Run {
  id: string;
  name: string;
  module: string;
  datasetId: string | null;
  startedById: string;
  startedBy: string;
  again: boolean;
  keep: boolean;
  rows: number;
  cols: number;
  moneyColumns: string[];
  sourceArtifactId?: number;
  status: RunStatus;
  error?: string;
  failedAt?: 'send' | 'fetch' | 'analyse';
  artifactId?: number;
  createdAt: string;
  dispatchedAt?: string;
  fetchedAt?: string;
  completedAt?: string;
}
export interface RunDetail extends Run {
  report?: unknown;
  previous: { id: string; createdAt: string; summary: { label: string; value: string | number }[] | null } | null;
  workflow_url: string | null;
}

export interface CleanedDataset {
  id: string;
  artifact_id: number;
  run_id: number;
  name: string;
  category: string;
  file_name: string;
  created_at: string;
  expires_at: string;
  size_bytes: number;
  rows: number | null;
  cols: number | null;
  from_run: string;
}

export interface Pin { id: string; runId: string; datasetName: string; chart: ReportChart & { money?: boolean }; pinnedAt: string }

const json = (body: unknown, method = 'POST'): RequestInit => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

export const dsApi = {
  config: () => apiFetch<PipelineConfig>('/analysis/config'),
  datasets: () => apiFetch<SavedDataset[]>('/analysis/recipes'),
  dataset: (id: string) => apiFetch<SavedDataset>(`/analysis/recipes/${id}`),
  saveDataset: (body: Pick<SavedDataset, 'name' | 'module' | 'fields' | 'filters'>, id?: string | null) =>
    apiFetch<SavedDataset>(id ? `/analysis/recipes/${id}` : '/analysis/recipes', json(body, id ? 'PUT' : 'POST')),
  deleteDataset: (id: string) => apiFetch<void>(`/analysis/recipes/${id}`, { method: 'DELETE' }),
  runs: () => apiFetch<Run[]>('/analysis/runs'),
  run: (id: string) => apiFetch<RunDetail>(`/analysis/runs/${id}`),
  cleaned: () => apiFetch<{ datasets: CleanedDataset[] }>('/analysis/datasets').then((r) => r.datasets),
  send: (body: { name: string; category: string; fields: string[]; rows: (string | number | null)[][]; money_columns: string[]; keep: boolean; dataset_id: string | null }) =>
    apiFetch<Run>('/analysis/jobs', json(body)),
  again: (artifactId: number) => apiFetch<Run>('/analysis/jobs', json({ source_artifact_id: artifactId })),
  pins: () => apiFetch<Pin[]>('/analysis/pins'),
  pin: (runId: string, chart: ReportChart & { money?: boolean }) => apiFetch<Pin>('/analysis/pins', json({ runId, chart })),
  unpin: (id: string) => apiFetch<void>(`/analysis/pins/${id}`, { method: 'DELETE' }),
};

/** The message of a failed call. */
export const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
