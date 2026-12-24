import { randomUUID, timingSafeEqual } from 'node:crypto';
import express, { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { env } from '../env.js';
import { isIn } from '../modules.js';
import { newId, store } from '../db.js';
import { ApiError, forbidden, notFound, unauthorized } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { levelOf, viewerOf } from '../access.js';
import { analysisLimiter } from '../middleware/rateLimiter.js';
import { validateBody } from '../middleware/validate.js';
import { getBankStore } from '../tenancy.js';
import { DsDataset, DsPin, DsRun } from '../types.js';

/**
 * Data Studio (module 13). A person builds a dataset in the CRM; the bank's pipeline repository
 * (env.analysisGithubRepository, workflow analyze.yml, script analysis.py) fetches it once,
 * cleans and analyses it on GitHub Actions and posts the report back here. No Python runs in
 * the CRM or in the browser.
 *
 * Saved datasets, runs (with their reports) and pinned charts are kept per bank. The CSV itself
 * is held in memory only until the runner fetches it, then dropped.
 */
export const MAX_DATASET_BYTES = 20 * 1024 * 1024;
export const MAX_RESULT_BYTES = 2 * 1024 * 1024;
export const MAX_ROWS = 50_000;
export const MAX_FIELDS = 200;
/** A run the runner has not answered within this long is marked failed. */
export const JOB_TTL_MS = 10 * 60 * 1000;
/** Runs kept per bank (newest first); older ones and their reports are dropped. */
export const RUNS_KEPT = 40;
export const ARTIFACT_DAYS = 90;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const DATASET_CATEGORIES = [
  'leads', 'contacts', 'accounts', 'deals', 'products', 'campaigns', 'tickets',
  'quotes', 'tasks', 'activities', 'notifications',
] as const;
/** A list Data Studio cleans: these, and the bank's own modules it opened to it. */
const isCategory = (m: string): m is (typeof DATASET_CATEGORIES)[number] => (DATASET_CATEGORIES as readonly string[]).includes(m) || isIn('studio', m);
const PROCESSED_ARTIFACT_PREFIX = 'crm-processed-';

/** What only this process holds for a run: its bank (the runner's calls carry no sign-in) and the CSV until fetched. */
interface LiveJob {
  bankId: string;
  csv: string;
  downloaded: boolean;
  createdAt: number;
}
const live = new Map<string, LiveJob>();
const cleanupTimer = setInterval(() => {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of live) if (job.createdAt < cutoff) live.delete(id);
}, 60_000);
cleanupTimer.unref();

/** Tests only: forget the in-memory part of every run. */
export function forgetLiveJobs(): void {
  live.clear();
}

export const analysisRouter = Router();

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function hasWorkflowSecret(value: string | undefined): boolean {
  if (!value || !env.analysisWorkflowSecret) return false;
  const supplied = Buffer.from(value);
  const expected = Buffer.from(env.analysisWorkflowSecret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function workflowReady(): boolean {
  return Boolean(
    env.analysisGithubToken &&
    env.analysisWorkflowSecret &&
    env.publicApiUrl &&
    /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(env.analysisGithubRepository),
  );
}

const repositoryUrl = () => `https://github.com/${env.analysisGithubRepository}`;
const workflowUrl = () => `${repositoryUrl()}/actions/workflows/analyze.yml`;

interface GitHubArtifact {
  id: number;
  name: string;
  size_in_bytes: number;
  created_at: string;
  expires_at?: string;
  expired: boolean;
  workflow_run?: { id?: number };
}

function githubHeaders(): HeadersInit {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${env.analysisGithubToken}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'harbor-crm-data-studio',
  };
}

async function listProcessedArtifacts(): Promise<GitHubArtifact[]> {
  const [owner, repository] = env.analysisGithubRepository.split('/');
  const response = await fetch(`${env.analysisGithubApiUrl}/repos/${owner}/${repository}/actions/artifacts?per_page=100`, {
    headers: githubHeaders(),
  });
  if (!response.ok) {
    throw new ApiError(502, 'artifact_list_failed', `GitHub could not list the cleaned datasets (${response.status}).`);
  }
  const body = await response.json() as { artifacts?: GitHubArtifact[] };
  return (body.artifacts ?? []).filter((artifact) => artifact.name.startsWith(PROCESSED_ARTIFACT_PREFIX) && !artifact.expired);
}

/** A runner's call: checks the shared secret. */
function requireWorkflow(req: Request, _res: Response, next: NextFunction): void {
  const value = req.headers.authorization;
  const token = value?.startsWith('Bearer ') ? value.slice(7) : undefined;
  if (!hasWorkflowSecret(token)) return next(unauthorized('Invalid workflow credential.'));
  next();
}

/** Runs fn inside the bank the job belongs to and saves what it changed. */
async function inJobBank<T>(jobId: string, fn: (run: DsRun) => T): Promise<T> {
  const job = live.get(jobId);
  if (!job || job.createdAt + JOB_TTL_MS < Date.now()) throw notFound('Analysis job');
  const bankStore = await getBankStore(job.bankId);
  const result = bankStore.run(() => {
    const run = store.dsRuns.get(jobId);
    if (!run) throw notFound('Analysis job');
    return fn(run);
  });
  await bankStore.flush();
  return result;
}

/** A run whose runner went quiet is failed once its time is up (the in-memory part may be gone after a restart). */
function settle(run: DsRun, now = Date.now()): DsRun {
  if ((run.status === 'queued' || run.status === 'running') && Date.parse(run.createdAt) + JOB_TTL_MS < now) {
    return store.dsRuns.update(run.id, {
      status: 'failed',
      failedAt: run.fetchedAt || run.again ? 'analyse' : 'fetch',
      error: 'The pipeline did not answer within 10 minutes. See the run on GitHub.',
      completedAt: new Date(now).toISOString(),
    })!;
  }
  return run;
}

/* ---------- the runner's calls (shared secret, no sign-in) ---------- */

analysisRouter.get('/jobs/:id/dataset', requireWorkflow, async (req, res, next) => {
  try {
    const job = live.get(req.params.id);
    if (!job || job.downloaded) throw forbidden('Dataset is no longer available to this workflow.');
    const csv = await inJobBank(req.params.id, (run) => {
      if (run.status !== 'queued' || run.again) throw forbidden('Dataset is no longer available to this workflow.');
      store.dsRuns.update(run.id, { status: 'running', fetchedAt: new Date().toISOString() });
      return job.csv;
    });
    job.downloaded = true;
    job.csv = '';
    res.type('text/csv').send(csv);
  } catch (error) {
    next(error);
  }
});

/** A saved cleaned file analysed again: the runner says it has started. */
analysisRouter.post('/jobs/:id/start', requireWorkflow, async (req, res, next) => {
  try {
    await inJobBank(req.params.id, (run) => {
      if (run.status !== 'queued' || !run.again) throw forbidden('This saved-dataset job cannot be started.');
      store.dsRuns.update(run.id, { status: 'running', fetchedAt: new Date().toISOString() });
    });
    res.status(202).json({ ok: true });
  } catch (error) {
    next(error);
  }
});

analysisRouter.post('/jobs/:id/result', requireWorkflow, express.json({ limit: '3mb' }), async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as { report?: unknown; error?: unknown; artifact_id?: unknown };
    await inJobBank(req.params.id, (run) => {
      if (run.status === 'complete' || run.status === 'failed') throw forbidden('Analysis job already has a result.');
      const completedAt = new Date().toISOString();
      const fail = (error: string) => store.dsRuns.update(run.id, {
        status: 'failed', error: error.slice(0, 500), failedAt: run.fetchedAt || run.again ? 'analyse' : 'fetch', completedAt,
      });
      if (typeof body.error === 'string' && body.error.trim()) return fail(body.error);
      if (!body.report || typeof body.report !== 'object' || Array.isArray(body.report)) {
        throw new ApiError(400, 'invalid_report', 'Workflow result must include a JSON report.');
      }
      const returned = body.artifact_id === undefined || body.artifact_id === null || body.artifact_id === '' ? undefined : Number(body.artifact_id);
      if (returned !== undefined && (!Number.isSafeInteger(returned) || returned <= 0)) {
        throw new ApiError(400, 'invalid_artifact', 'The saved dataset artifact ID is not valid.');
      }
      if (run.keep && !run.again && returned === undefined) {
        throw new ApiError(400, 'invalid_artifact', 'Workflow result must include the saved dataset artifact ID.');
      }
      if (jsonBytes(body.report) > MAX_RESULT_BYTES) return fail('The analysis report exceeded the 2 MB result limit.');
      const report = { ...(body.report as Record<string, unknown>) };
      // Runner-only file paths cannot be opened by the browser or kept on the API.
      delete report.processed_dataset;
      delete report.processed_dataset_info;
      delete report.artifacts;
      return store.dsRuns.update(run.id, {
        status: 'complete',
        report,
        // Analysing a saved file again keeps that file; it is not saved a second time.
        artifactId: run.again ? run.sourceArtifactId : run.keep ? returned : undefined,
        completedAt,
      });
    });
    const job = live.get(req.params.id);
    if (job) job.csv = '';
    res.status(202).json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/* ---------- signed-in calls ---------- */

analysisRouter.use(requireAuth);
// Data Studio follows the role's Data Studio row (fix batch 3, S9): View to open it, Create to save
// datasets and send runs.
analysisRouter.use((req, _res, next) => {
  const v = viewerOf(req.user!);
  if (levelOf(v, 'dataStudio', 'view') === 'none') return next(forbidden('Your role does not use Data Studio.'));
  if (req.method === 'POST' && /^\/(recipes|jobs)\/?$/.test(req.path) && levelOf(v, 'dataStudio', 'create') === 'none') return next(forbidden('Your role can look at Data Studio but not send work to it.'));
  next();
});
/** This router reads its own bodies (app.ts): small JSON for everything but a dataset. */
const smallJson = express.json({ limit: '200kb' });

const isAdmin = (req: Request) => req.user!.role === 'admin';
/** Runs a person may open: their own; an admin sees the bank's. */
const canSeeRun = (req: Request, run: DsRun) => isAdmin(req) || run.startedById === req.user!.id;

/** Where the pipeline runs (repository, branch, script, GitHub links) is for admins; bank staff see plain words (H4). */
const technical = (req: Request) => req.user?.role === 'admin';

analysisRouter.get('/config', (req, res) => {
  const admin = technical(req);
  res.json({
    repository: admin ? env.analysisGithubRepository : null,
    repository_url: admin ? repositoryUrl() : null,
    workflow_url: admin ? workflowUrl() : null,
    ref: admin ? env.analysisGithubRef : null,
    script: admin ? 'analysis.py' : null,
    workflow: admin ? 'analyze.yml' : null,
    ready: workflowReady(),
    max_dataset_bytes: MAX_DATASET_BYTES,
    max_rows: MAX_ROWS,
    max_fields: MAX_FIELDS,
    runs_per_hour: 10,
    active_per_user: 2,
    artifact_days: ARTIFACT_DAYS,
    artifacts_kept: 10,
    script_seconds: 120,
    report_bytes: MAX_RESULT_BYTES,
  });
});

/* saved datasets (recipes) */

const filterSchema = z.object({
  field: z.string().trim().min(1).max(120),
  op: z.enum(['is', 'is not', 'contains', 'is empty', 'is not empty', 'over', 'under', 'after', 'before']),
  value: z.string().max(200).default(''),
});
const datasetSchema = z.object({
  name: z.string().trim().regex(NAME_RE, 'Use letters, numbers, - and _ only, starting with a letter or number.'),
  module: z.string().max(80).refine(isCategory, 'Choose a valid CRM module.'),
  fields: z.array(z.string().trim().min(1).max(200)).min(1, 'Choose at least one field.').max(MAX_FIELDS),
  filters: z.array(filterSchema).max(20).default([]),
});

const ownDataset = (req: Request) => {
  const row = store.dsDatasets.get(req.params.id);
  if (!row || (row.ownerId !== req.user!.id && !isAdmin(req))) throw notFound('Dataset');
  return row;
};

const nameTaken = (req: Request, name: string, except?: string) =>
  store.dsDatasets.all().some((d) => d.ownerId === req.user!.id && d.id !== except && d.name.toLowerCase() === name.toLowerCase());

analysisRouter.get('/recipes', (req, res) => {
  res.json(store.dsDatasets.all()
    .filter((d) => d.ownerId === req.user!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
});

analysisRouter.get('/recipes/:id', (req, res) => {
  res.json(ownDataset(req));
});

analysisRouter.post('/recipes', smallJson, validateBody(datasetSchema), (req, res) => {
  if (nameTaken(req, req.body.name)) throw new ApiError(409, 'name_taken', 'You already have a dataset with this name.');
  const now = new Date().toISOString();
  const row: DsDataset = { id: newId('dset'), ...req.body, ownerId: req.user!.id, ownerName: req.user!.name, createdAt: now, updatedAt: now };
  res.status(201).json(store.dsDatasets.create(row));
});

analysisRouter.put('/recipes/:id', smallJson, validateBody(datasetSchema), (req, res) => {
  const row = ownDataset(req);
  if (nameTaken(req, req.body.name, row.id)) throw new ApiError(409, 'name_taken', 'You already have a dataset with this name.');
  res.json(store.dsDatasets.update(row.id, { ...req.body, updatedAt: new Date().toISOString() }));
});

analysisRouter.delete('/recipes/:id', (req, res) => {
  const row = ownDataset(req);
  store.dsDatasets.remove(row.id);
  res.status(204).end();
});

/* runs */

/** A run without its report, for lists. */
const brief = (run: DsRun) => {
  const { report: _report, ...rest } = run;
  return rest;
};

analysisRouter.get('/runs', (req, res) => {
  const runs = store.dsRuns.all()
    .filter((r) => canSeeRun(req, r))
    .map((r) => settle(r))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(runs.map(brief));
});

/** One run with its report, and the run before it of the same dataset (for "vs last run"). */
analysisRouter.get('/runs/:id', (req, res) => {
  const found = store.dsRuns.get(req.params.id);
  if (!found || !canSeeRun(req, found)) throw notFound('Run');
  const run = settle(found);
  const previous = store.dsRuns.all()
    .filter((r) => r.id !== run.id && r.status === 'complete' && r.name === run.name && r.module === run.module && r.createdAt < run.createdAt && canSeeRun(req, r))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const summary = (r?: DsRun) => (Array.isArray(r?.report?.summary) ? r!.report!.summary : null);
  res.json({ ...run, previous: previous ? { id: previous.id, createdAt: previous.createdAt, summary: summary(previous) } : null, workflow_url: technical(req) ? workflowUrl() : null });
});

/** The older name for one run (2.x screens). */
analysisRouter.get('/jobs/:id', (req, res) => {
  const found = store.dsRuns.get(req.params.id);
  if (!found) throw notFound('Analysis job');
  if (!canSeeRun(req, found)) throw forbidden('This analysis job belongs to another user.');
  const run = settle(found);
  res.json({ id: run.id, name: run.name, category: run.module, status: run.status, report: run.report, error: run.error, artifact_id: run.artifactId });
});

/* cleaned datasets: files the pipeline saved for this bank's runs */

interface CleanedDataset {
  id: string;
  artifact_id: number;
  run_id: number;
  name: string;
  category: string;
  file_name: string;
  kind: 'processed';
  created_at: string;
  expires_at: string;
  size_bytes: number;
  rows: number | null;
  cols: number | null;
  from_run: string;
}

/** Rows after cleaning, from the report's "Data cleaning summary" table when it has one. */
function cleanedRows(run: DsRun): number | null {
  const tables = Array.isArray(run.report?.tables) ? run.report!.tables as { title?: string; rows?: unknown[][] }[] : [];
  const cleaning = tables.find((t) => /cleaning/i.test(String(t.title ?? '')));
  const final = cleaning?.rows?.find((r) => /^final rows$/i.test(String(r[0])));
  const value = final ? Number(final[1]) : NaN;
  return Number.isFinite(value) ? value : null;
}

analysisRouter.get('/datasets', async (req, res, next) => {
  try {
    // Only files this bank's runs made, and only those the person may see: the repository is shared.
    const mine = new Map<number, DsRun>();
    for (const run of store.dsRuns.all()) {
      if (run.status === 'complete' && run.artifactId && !run.again && canSeeRun(req, run)) mine.set(run.artifactId, run);
    }
    if (!workflowReady() || mine.size === 0) {
      res.json({ datasets: [] });
      return;
    }
    const artifacts = await listProcessedArtifacts();
    const datasets: CleanedDataset[] = artifacts
      .filter((a) => mine.has(a.id) && Number.isSafeInteger(a.workflow_run?.id))
      .map((a) => {
        const run = mine.get(a.id)!;
        return {
          id: String(a.id),
          artifact_id: a.id,
          run_id: a.workflow_run!.id!,
          name: run.name,
          category: run.module,
          file_name: `${run.name}-cleaned.csv`,
          kind: 'processed' as const,
          created_at: a.created_at,
          expires_at: a.expires_at ?? new Date(Date.parse(a.created_at) + ARTIFACT_DAYS * 86_400_000).toISOString(),
          size_bytes: a.size_in_bytes,
          rows: cleanedRows(run),
          cols: run.cols,
          from_run: run.id,
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    res.json({ datasets });
  } catch (error) {
    next(error);
  }
});

/* start a run */

const jobSchema = z.object({
  name: z.string().trim().optional(),
  category: z.string().optional(),
  fields: z.array(z.string()).optional(),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))).optional(),
  money_columns: z.array(z.string().max(200)).max(MAX_FIELDS).default([]),
  keep: z.boolean().default(true),
  dataset_id: z.string().max(80).nullable().optional(),
  source_artifact_id: z.union([z.number(), z.string()]).optional(),
});

analysisRouter.post('/jobs', analysisLimiter, express.json({ limit: '25mb' }), async (req, res, next) => {
  try {
    if (!workflowReady()) {
      throw new ApiError(503, 'workflow_unavailable', 'The analysis pipeline is not set up on the CRM server yet.');
    }
    const parsed = jobSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ApiError(400, 'invalid_job', parsed.error.issues[0]?.message ?? 'The run is not valid.');
    const body = parsed.data;

    let name = body.name ?? '';
    let category = body.category ?? '';
    let source: DsRun | undefined;
    let sourceArtifact: GitHubArtifact | undefined;
    if (body.source_artifact_id !== undefined) {
      const artifactId = Number(body.source_artifact_id);
      if (!Number.isSafeInteger(artifactId) || artifactId <= 0) throw new ApiError(400, 'invalid_artifact', 'Choose a valid cleaned dataset.');
      // The file must come from one of this bank's runs that the person may see.
      source = store.dsRuns.all().find((r) => r.artifactId === artifactId && !r.again && r.status === 'complete' && canSeeRun(req, r));
      if (!source) throw notFound('Cleaned dataset');
      sourceArtifact = (await listProcessedArtifacts()).find((a) => a.id === artifactId);
      if (!sourceArtifact || !Number.isSafeInteger(sourceArtifact.workflow_run?.id)) throw notFound('Cleaned dataset');
      name = source.name;
      category = source.module;
    }
    if (!isCategory(category)) throw new ApiError(400, 'invalid_category', 'Choose a valid CRM module.');
    if (!NAME_RE.test(name)) throw new ApiError(400, 'invalid_dataset_name', 'Dataset name must use letters, numbers, underscores or hyphens.');

    let csv = '';
    let rowCount = 0;
    let colCount = 0;
    if (!source) {
      const { fields, rows } = body;
      if (!fields || fields.length < 1 || fields.length > MAX_FIELDS || !fields.every((f) => f.length <= 200)) {
        throw new ApiError(400, 'invalid_fields', 'Select between 1 and 200 dataset fields.');
      }
      if (!rows || rows.length < 1 || rows.length > MAX_ROWS) {
        throw new ApiError(400, 'invalid_rows', `Dataset must contain between 1 and ${MAX_ROWS.toLocaleString()} rows.`);
      }
      if (!rows.every((row) => row.length === fields.length)) {
        throw new ApiError(400, 'invalid_rows', 'Each row must contain one plain value per selected field.');
      }
      csv = [fields, ...rows].map((row) => (row as unknown[]).map(csvCell).join(',')).join('\r\n');
      if (Buffer.byteLength(csv, 'utf8') > MAX_DATASET_BYTES) {
        throw new ApiError(413, 'dataset_too_large', 'The pipeline accepts datasets up to 20 MB.');
      }
      rowCount = rows.length;
      colCount = fields.length;
    } else {
      rowCount = cleanedRows(source) ?? source.rows;
      colCount = source.cols;
    }

    const active = store.dsRuns.all().map((r) => settle(r)).filter((r) => r.status === 'queued' || r.status === 'running');
    const activeHere = [...live.values()].filter((j) => !j.downloaded).length;
    if (activeHere >= 8 || active.filter((r) => r.startedById === req.user!.id).length >= 2) {
      throw new ApiError(429, 'analysis_busy', 'Two of your runs are already going. Wait for one to finish and try again.');
    }

    const dataset = body.dataset_id ? store.dsDatasets.get(body.dataset_id) : undefined;
    const id = randomUUID();
    const now = new Date().toISOString();
    const run: DsRun = {
      id,
      name,
      module: category,
      datasetId: dataset && dataset.ownerId === req.user!.id ? dataset.id : source?.datasetId ?? null,
      startedById: req.user!.id,
      startedBy: req.user!.name,
      again: Boolean(source),
      keep: source ? false : body.keep,
      rows: rowCount,
      cols: colCount,
      moneyColumns: source ? source.moneyColumns : body.money_columns.filter((c) => body.fields?.includes(c)),
      sourceArtifactId: sourceArtifact?.id,
      sourceRunId: sourceArtifact?.workflow_run?.id,
      status: 'queued',
      createdAt: now,
    };
    store.dsRuns.create(run);
    live.set(id, { bankId: req.user!.bankId, csv, downloaded: false, createdAt: Date.now() });

    // Keep the newest runs; a run still going is never dropped.
    const all = store.dsRuns.all().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const old = all.slice(RUNS_KEPT).filter((r) => r.status !== 'queued' && r.status !== 'running');
    if (old.length) store.dsRuns.removeMany(old.map((r) => r.id));

    const [owner, repository] = env.analysisGithubRepository.split('/');
    let dispatch: globalThis.Response;
    try {
      dispatch = await fetch(`${env.analysisGithubApiUrl}/repos/${owner}/${repository}/actions/workflows/analyze.yml/dispatches`, {
        method: 'POST',
        headers: { ...githubHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ref: env.analysisGithubRef,
          inputs: {
            job_id: id,
            api_base_url: env.publicApiUrl,
            dataset_name: name,
            dataset_category: category,
            source_artifact_id: sourceArtifact ? String(sourceArtifact.id) : '',
            source_run_id: sourceArtifact?.workflow_run?.id ? String(sourceArtifact.workflow_run.id) : '',
            save_processed_dataset: run.keep ? 'true' : 'false',
          },
        }),
      });
    } catch {
      dispatch = new globalThis.Response('GitHub could not be reached.', { status: 503 });
    }
    if (!dispatch.ok) {
      live.delete(id);
      const detail = (await dispatch.text()).slice(0, 300);
      store.dsRuns.update(id, { status: 'failed', failedAt: 'send', error: `GitHub Actions could not be started (${dispatch.status}). ${detail}`.trim(), completedAt: new Date().toISOString() });
      throw new ApiError(502, 'workflow_dispatch_failed', `GitHub Actions could not be started (${dispatch.status}). ${detail}`.trim());
    }
    const sent = store.dsRuns.update(id, { dispatchedAt: new Date().toISOString() })!;
    res.status(202).json({ ...brief(sent), repository_url: technical(req) ? repositoryUrl() : null });
  } catch (error) {
    next(error);
  }
});

/* charts pinned to the Dashboard */

const chartNum = z.number().finite();
const chartText = z.string().max(200).optional();
const chartFormat = z.enum(['number', 'money', 'percent']).optional();
/** A drawn chart as the report sends it (design/v3/data-studio-charts.html). Pictures are not pinned. */
const chartSchema = z.object({
  title: z.string().trim().min(1).max(200),
  type: z.enum(['bar', 'column', 'line', 'area', 'pie', 'donut', 'scatter', 'histogram', 'box']),
  labels: z.array(z.string().max(200)).max(60).default([]),
  values: z.array(chartNum.nullable()).max(60).default([]),
  series: z.array(z.object({ name: z.string().max(200), values: z.array(chartNum.nullable()).max(60) })).max(8).optional(),
  stacked: z.boolean().optional(),
  format: chartFormat,
  x_format: chartFormat,
  y_format: chartFormat,
  x_label: chartText,
  y_label: chartText,
  subtitle: chartText,
  note: chartText,
  width: z.literal('full').optional(),
  points: z.array(z.object({ x: chartNum, y: chartNum, label: chartText, group: chartText })).max(2000).optional(),
  bins: z.array(chartNum).max(61).optional(),
  boxes: z.array(z.object({ label: z.string().max(200), min: chartNum, q1: chartNum, median: chartNum, q3: chartNum, max: chartNum, outliers: z.array(chartNum).max(200).default([]) })).max(60).optional(),
  money: z.boolean().optional(),
});
type PinChart = z.infer<typeof chartSchema>;

/** Why a pinned chart can't be drawn, or null. */
export function chartProblem(c: PinChart): string | null {
  if (c.type === 'scatter') return c.points?.length ? null : 'A scatter chart needs points.';
  if (c.type === 'box') return c.boxes?.length ? null : 'A box chart needs boxes.';
  if (c.type === 'histogram') {
    if (!c.values.length || c.values.some((v) => v === null)) return 'A histogram needs a count per bin.';
    return c.bins?.length === c.values.length + 1 ? null : 'A histogram needs one more bin edge than values.';
  }
  if (!c.labels.length) return 'The chart has no labels.';
  if (c.series?.length && c.type !== 'pie' && c.type !== 'donut') {
    return c.series.every((s) => s.values.length === c.labels.length) ? null : 'Each label needs one value in every series.';
  }
  if (c.labels.length !== c.values.length) return 'Each label needs one value.';
  if ((c.type === 'bar' || c.type === 'column' || c.type === 'pie' || c.type === 'donut') && c.values.some((v) => v === null)) return 'Only lines can have gaps.';
  return null;
}

analysisRouter.get('/pins', (req, res) => {
  res.json(store.dsPins.all().filter((p) => p.userId === req.user!.id).sort((a, b) => b.pinnedAt.localeCompare(a.pinnedAt)));
});

analysisRouter.post('/pins', express.json({ limit: '400kb' }), validateBody(z.object({ runId: z.string().min(1).max(80), chart: chartSchema })), (req, res) => {
  const run = store.dsRuns.get(req.body.runId);
  if (!run || !canSeeRun(req, run)) throw notFound('Run');
  const problem = chartProblem(req.body.chart);
  if (problem) throw new ApiError(400, 'invalid_chart', problem);
  const mine = store.dsPins.all().filter((p) => p.userId === req.user!.id);
  const same = mine.find((p) => p.runId === run.id && p.chart.title === req.body.chart.title);
  if (same) {
    res.json(same);
    return;
  }
  if (mine.length >= 12) throw new ApiError(409, 'too_many_pins', 'You can pin up to 12 charts. Unpin one first.');
  const pin: DsPin = { id: newId('pin'), userId: req.user!.id, runId: run.id, datasetName: run.name, chart: req.body.chart, pinnedAt: new Date().toISOString() };
  res.status(201).json(store.dsPins.create(pin));
});

analysisRouter.delete('/pins/:id', (req, res) => {
  const pin = store.dsPins.get(req.params.id);
  if (!pin || pin.userId !== req.user!.id) throw notFound('Pinned chart');
  store.dsPins.remove(pin.id);
  res.status(204).end();
});
