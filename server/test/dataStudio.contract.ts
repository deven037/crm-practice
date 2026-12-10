import './setup.js';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { env } from '../src/env.js';
import { store } from '../src/db.js';
import { forgetLiveJobs } from '../src/routes/analysis.js';
import { demoToken, useDemoBank } from './helpers.js';

/**
 * Data Studio (module 13): saved datasets, runs sent to the bank's pipeline repository on
 * GitHub Actions (faked here), the runner's calls back, cleaned datasets and pinned charts.
 */
let server: Server;
let base: string;
const realFetch = globalThis.fetch;
const SECRET = 'test-workflow-secret';

/** What the fake GitHub API was asked, and what it answers. */
const github = {
  dispatches: [] as any[],
  artifacts: [] as any[],
  failDispatch: false,
};

before(async () => {
  Object.assign(env, {
    analysisGithubToken: 'test-token',
    analysisWorkflowSecret: SECRET,
    publicApiUrl: 'https://crm.example.test',
    analysisGithubRepository: 'bank/pipeline-lab',
  });
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith('https://api.github.com/')) return realFetch(input, init);
    if (url.endsWith('/dispatches')) {
      if (github.failDispatch) return new Response('Bad credentials', { status: 401 });
      github.dispatches.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    }
    if (url.includes('/actions/artifacts')) return Response.json({ artifacts: github.artifacts });
    return new Response('not faked', { status: 404 });
  }) as typeof fetch;
  await useDemoBank();
  server = await new Promise<Server>((resolve) => {
    const listener = createApp().listen(0, () => resolve(listener));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => {
  globalThis.fetch = realFetch;
  server.close();
});
beforeEach(() => {
  store.dsRuns.seed([]);
  store.dsDatasets.seed([]);
  store.dsPins.seed([]);
  forgetLiveJobs();
  github.dispatches = [];
  github.artifacts = [];
  github.failDispatch = false;
});

async function call(method: string, path: string, body?: unknown, who: 'admin' | 'rep' | 'viewer' = 'admin') {
  const response = await realFetch(base + path, {
    method, headers: { Authorization: `Bearer ${demoToken(who)}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = response.status === 204 ? '' : await response.text();
  let parsed: any = text;
  try { parsed = text ? JSON.parse(text) : undefined; } catch { /* CSV */ }
  return { status: response.status, body: parsed };
}

/** The runner's calls carry the shared secret, not a sign-in. */
async function runner(method: string, path: string, body?: unknown, secret = SECRET) {
  const response = await realFetch(base + path, {
    method, headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: any = text;
  try { parsed = text ? JSON.parse(text) : undefined; } catch { /* CSV */ }
  return { status: response.status, body: parsed };
}

const REPORT = {
  title: 'Deals dataset analysis',
  summary: [{ label: 'Input rows', value: 3 }, { label: 'Missing values', value: 1 }],
  charts: [{ title: 'Record count by Stage', type: 'bar', labels: ['Won', 'Lost'], values: [2, 1] }],
  tables: [{ title: 'Data cleaning summary', columns: ['Metric', 'Value'], rows: [['Original rows', 3], ['Final rows', 2], ['Removed rows', 1]] }],
  logs: ['Analyzed 3 rows across 2 columns.'],
  processed_dataset: 'processed/x-cleaned.csv',
};

const send = (over: Record<string, unknown> = {}, who: 'admin' | 'rep' = 'admin') => call('POST', '/analysis/jobs', {
  name: 'home-loans', category: 'deals', fields: ['Deal name', 'Amount'], rows: [['A', 100], ['B', null], ['B', null]],
  money_columns: ['Amount', 'Not a field'], ...over,
}, who);

describe('saved datasets', () => {
  it('saves, lists, renames and deletes a person\'s own datasets', async () => {
    const made = await call('POST', '/analysis/recipes', { name: 'home-loans', module: 'deals', fields: ['name', 'amount'], filters: [{ field: 'stage', op: 'is', value: 'Won' }] });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.ownerName, 'Alex Admin');

    assert.equal((await call('POST', '/analysis/recipes', { name: 'Home-Loans', module: 'deals', fields: ['name'] })).status, 409, 'names are unique per person');
    assert.equal((await call('POST', '/analysis/recipes', { name: 'bad name', module: 'deals', fields: ['name'] })).status, 422);
    assert.equal((await call('POST', '/analysis/recipes', { name: 'empty', module: 'deals', fields: [] })).status, 422);
    assert.equal((await call('POST', '/analysis/recipes', { name: 'x', module: 'nope', fields: ['name'] })).status, 422);

    assert.equal((await call('GET', '/analysis/recipes', undefined, 'rep')).body.length, 0, 'another person does not see it');
    assert.equal((await call('GET', `/analysis/recipes/${made.body.id}`, undefined, 'rep')).status, 404);

    const renamed = await call('PUT', `/analysis/recipes/${made.body.id}`, { name: 'home-loans-2', module: 'deals', fields: ['name'], filters: [] });
    assert.equal(renamed.status, 200);
    assert.equal((await call('GET', '/analysis/recipes')).body[0].name, 'home-loans-2');
    assert.equal((await call('DELETE', `/analysis/recipes/${made.body.id}`)).status, 204);
    assert.equal((await call('GET', '/analysis/recipes')).body.length, 0);
  });
});

describe('a run through the pipeline', () => {
  it('sends the dataset, lets the runner fetch it once, and keeps the report it sends back', async () => {
    const started = await send();
    assert.equal(started.status, 202, JSON.stringify(started.body));
    const id = started.body.id;
    assert.equal(started.body.status, 'queued');
    assert.ok(started.body.dispatchedAt);
    assert.deepEqual(started.body.moneyColumns, ['Amount'], 'only fields that are in the dataset');
    assert.equal(github.dispatches.length, 1);
    assert.equal(github.dispatches[0].inputs.save_processed_dataset, 'true');
    assert.equal(github.dispatches[0].inputs.dataset_category, 'deals');

    assert.equal((await runner('GET', `/analysis/jobs/${id}/dataset`, undefined, 'wrong')).status, 401);
    const csv = await runner('GET', `/analysis/jobs/${id}/dataset`);
    assert.equal(csv.status, 200);
    assert.match(csv.body, /^"Deal name","Amount"\r\n"A","100"/);
    assert.equal((await runner('GET', `/analysis/jobs/${id}/dataset`)).status, 403, 'only once');
    assert.equal((await call('GET', `/analysis/runs/${id}`)).body.status, 'running');

    assert.equal((await runner('POST', `/analysis/jobs/${id}/result`, { report: REPORT })).status, 400, 'a kept file needs its artifact');
    assert.equal((await runner('POST', `/analysis/jobs/${id}/result`, { report: REPORT, artifact_id: 501 })).status, 202);
    assert.equal((await runner('POST', `/analysis/jobs/${id}/result`, { report: REPORT, artifact_id: 501 })).status, 403, 'one result');

    const run = (await call('GET', `/analysis/runs/${id}`)).body;
    assert.equal(run.status, 'complete');
    assert.equal(run.artifactId, 501);
    assert.equal(run.report.processed_dataset, undefined, 'runner paths are dropped');
    assert.equal(run.previous, null);
    assert.equal((await call('GET', `/analysis/runs/${id}`, undefined, 'rep')).status, 404, 'a run is its starter\'s (and admins\')');

    const list = (await call('GET', '/analysis/runs')).body;
    assert.equal(list.length, 1);
    assert.equal(list[0].report, undefined, 'lists leave the report out');
  });

  it('can leave the cleaned file out, and compares a run with the one before', async () => {
    const first = (await send()).body.id;
    await runner('GET', `/analysis/jobs/${first}/dataset`);
    await runner('POST', `/analysis/jobs/${first}/result`, { report: REPORT, artifact_id: 7 });

    const second = (await send({ keep: false })).body.id;
    assert.equal(github.dispatches[1].inputs.save_processed_dataset, 'false');
    await runner('GET', `/analysis/jobs/${second}/dataset`);
    assert.equal((await runner('POST', `/analysis/jobs/${second}/result`, { report: REPORT })).status, 202);
    const run = (await call('GET', `/analysis/runs/${second}`)).body;
    assert.equal(run.artifactId, undefined);
    assert.equal(run.previous.id, first);
    assert.deepEqual(run.previous.summary, REPORT.summary);
  });

  it('records where a run failed', async () => {
    const id = (await send()).body.id;
    await runner('GET', `/analysis/jobs/${id}/dataset`);
    await runner('POST', `/analysis/jobs/${id}/result`, { error: 'Analysis script failed. Check the workflow run for details.' });
    const run = (await call('GET', `/analysis/runs/${id}`)).body;
    assert.equal(run.status, 'failed');
    assert.equal(run.failedAt, 'analyse');
    assert.match(run.error, /script failed/);

    github.failDispatch = true;
    const refused = await send({ name: 'second' });
    assert.equal(refused.status, 502);
    const failed = (await call('GET', '/analysis/runs')).body.find((r: any) => r.name === 'second');
    assert.equal(failed.failedAt, 'send');
  });

  it('allows two runs at a time per person and refuses bad datasets', async () => {
    assert.equal((await send({ name: 'bad name' })).status, 400);
    assert.equal((await send({ category: 'nope' })).status, 400);
    assert.equal((await send({ rows: [['only one']] })).status, 400);
    assert.equal((await send()).status, 202);
    assert.equal((await send()).status, 202);
    assert.equal((await send()).status, 429);
    assert.equal((await send({}, 'rep')).status, 202, 'another person has their own two');
  });

  it('marks a run failed when the runner goes quiet', async () => {
    const id = (await send()).body.id;
    store.dsRuns.update(id, { createdAt: new Date(Date.now() - 11 * 60_000).toISOString() });
    const run = (await call('GET', `/analysis/runs/${id}`)).body;
    assert.equal(run.status, 'failed');
    assert.equal(run.failedAt, 'fetch');
  });
});

describe('cleaned datasets', () => {
  it('lists only files this bank\'s runs made, and analyses one again without sending data', async () => {
    const id = (await send()).body.id;
    await runner('GET', `/analysis/jobs/${id}/dataset`);
    await runner('POST', `/analysis/jobs/${id}/result`, { report: REPORT, artifact_id: 900 });
    github.artifacts = [
      { id: 900, name: 'crm-processed-deals-home-loans', size_in_bytes: 2048, created_at: '2026-12-08T10:00:00Z', expires_at: '2027-03-08T10:00:00Z', expired: false, workflow_run: { id: 44 } },
      // Another bank's file in the same repository.
      { id: 901, name: 'crm-processed-deals-their-loans', size_in_bytes: 1024, created_at: '2026-12-08T11:00:00Z', expired: false, workflow_run: { id: 45 } },
    ];

    const list = (await call('GET', '/analysis/datasets')).body.datasets;
    assert.deepEqual(list.map((d: any) => d.artifact_id), [900]);
    assert.equal(list[0].rows, 2, 'rows after cleaning, from the report');
    assert.equal(list[0].file_name, 'home-loans-cleaned.csv');
    assert.equal((await call('GET', '/analysis/datasets', undefined, 'rep')).body.datasets.length, 0, 'not another person\'s');

    assert.equal((await call('POST', '/analysis/jobs', { source_artifact_id: 901 })).status, 404, 'not another bank\'s file');
    const again = await call('POST', '/analysis/jobs', { source_artifact_id: 900 });
    assert.equal(again.status, 202, JSON.stringify(again.body));
    assert.equal(again.body.again, true);
    assert.equal(again.body.rows, 2);
    const inputs = github.dispatches.at(-1).inputs;
    assert.equal(inputs.source_artifact_id, '900');
    assert.equal(inputs.source_run_id, '44');
    assert.equal(inputs.save_processed_dataset, 'false');

    assert.equal((await runner('GET', `/analysis/jobs/${again.body.id}/dataset`)).status, 403, 'nothing to fetch');
    assert.equal((await runner('POST', `/analysis/jobs/${again.body.id}/start`)).status, 202);
    assert.equal((await runner('POST', `/analysis/jobs/${again.body.id}/result`, { report: REPORT, artifact_id: 900 })).status, 202);
    const run = (await call('GET', `/analysis/runs/${again.body.id}`)).body;
    assert.equal(run.artifactId, 900);
    assert.equal((await call('GET', '/analysis/datasets')).body.datasets.length, 1, 'analysing again saves no new file');
  });
});

describe('charts pinned to the Dashboard', () => {
  it('pins a chart once per person and unpins it', async () => {
    const id = (await send()).body.id;
    const chart = { title: 'Record count by Stage', type: 'bar', labels: ['Won', 'Lost'], values: [2, 1] };
    const pin = await call('POST', '/analysis/pins', { runId: id, chart });
    assert.equal(pin.status, 201, JSON.stringify(pin.body));
    assert.equal((await call('POST', '/analysis/pins', { runId: id, chart })).body.id, pin.body.id, 'pinning twice keeps one');
    assert.equal((await call('POST', '/analysis/pins', { runId: id, chart: { ...chart, values: [1] } })).status, 400);
    assert.equal((await call('POST', '/analysis/pins', { runId: id, chart }, 'rep')).status, 404, 'not someone else\'s run');
    assert.equal((await call('GET', '/analysis/pins')).body.length, 1);
    assert.equal((await call('GET', '/analysis/pins', undefined, 'rep')).body.length, 0);
    assert.equal((await call('DELETE', `/analysis/pins/${pin.body.id}`, undefined, 'rep')).status, 404);
    assert.equal((await call('DELETE', `/analysis/pins/${pin.body.id}`)).status, 204);
  });

  it('pins every drawn chart type and refuses ones it cannot draw', async () => {
    const id = (await send()).body.id;
    const charts = [
      { title: 'Won and lost', type: 'column', labels: ['Pune', 'Delhi'], series: [{ name: 'Won', values: [1, 2] }, { name: 'Lost', values: [3, 4] }], stacked: true, format: 'money' },
      { title: 'Trend', type: 'line', labels: ['Jan', 'Feb'], values: [1, null], width: 'full' },
      { title: 'Share', type: 'donut', labels: ['a', 'b'], values: [1, 2] },
      { title: 'Points', type: 'scatter', points: Array.from({ length: 2000 }, (_, i) => ({ x: i * 1000, y: i % 100, label: `Deal ${i}`, group: 'Negotiation' })), x_format: 'money' },
      { title: 'Spread', type: 'histogram', bins: [0, 10, 20], values: [3, 4] },
      { title: 'Quartiles', type: 'box', boxes: [{ label: 'All', min: 1, q1: 2, median: 3, q3: 4, max: 5, outliers: [9] }] },
    ];
    for (const chart of charts) {
      const res = await call('POST', '/analysis/pins', { runId: id, chart });
      assert.equal(res.status, 201, `${chart.type}: ${JSON.stringify(res.body).slice(0, 200)}`);
      assert.equal(res.body.chart.type, chart.type);
    }
    const refused: [unknown, number][] = [
      [{ title: 'Pic', type: 'image', image: { format: 'png', data: 'AAAA', alt: 'x' } }, 422],
      [{ title: 'Funnel', type: 'funnel', labels: ['a'], values: [1] }, 422],
      [{ title: 'Series', type: 'bar', labels: ['a', 'b'], series: [{ name: 's', values: [1] }] }, 400],
      [{ title: 'Gap', type: 'bar', labels: ['a'], values: [null] }, 400],
      [{ title: 'Hist', type: 'histogram', bins: [0, 10], values: [1, 2] }, 400],
      [{ title: 'Scatter', type: 'scatter' }, 400],
      [{ title: 'Box', type: 'box', boxes: [] }, 400],
    ];
    for (const [chart, status] of refused) {
      assert.equal((await call('POST', '/analysis/pins', { runId: id, chart })).status, status, JSON.stringify(chart));
    }
  });
});

describe('pipeline details (H4, re-test 2026-12-10)', () => {
  it('tells admins where the pipeline runs and bank staff only what it does', async () => {
    const admin = (await call('GET', '/analysis/config')).body;
    assert.ok(admin.repository);
    assert.ok(admin.workflow_url);
    const rep = (await call('GET', '/analysis/config', undefined, 'rep')).body;
    for (const key of ['repository', 'repository_url', 'workflow_url', 'ref', 'script', 'workflow']) assert.equal(rep[key], null, key);
    assert.equal(typeof rep.max_rows, 'number');
  });
});
