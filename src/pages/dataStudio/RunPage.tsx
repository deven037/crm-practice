import { ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, BarChart3, Check, Cloud, Cpu, Inbox, RefreshCw, Save, X } from 'lucide-react';
import { useToast } from '../../components/Toast';
import { dsApi, errorText, PipelineConfig, RunDetail } from './dsApi';
import { moduleMeta } from './dsLogic';
import { GitHubIcon, ModIcon, Pill } from './dsUi';
import '../../styles/data-studio.css';
import { bankLocale } from '../../bankFormat';

interface Step { title: string; sub: string; icon: ReactNode; at?: string }

/** The steps of a run, each with the time it was reached (none yet = not reached). */
export function stepsOf(run: RunDetail, config: Pick<PipelineConfig, 'script' | 'ref' | 'artifact_days'> | null): Step[] {
  // Script and branch names reach admins only (H4); bank staff read what each step does.
  const script = config?.script;
  const done = run.status === 'complete' ? run.completedAt : undefined;
  const steps: Step[] = [
    { title: 'Queued in the CRM', sub: run.again ? 'Nothing is sent from the CRM: the saved cleaned file is used.' : `Dataset packed: ${run.rows.toLocaleString(bankLocale())} rows, ${run.cols} columns.`, icon: <Inbox size={15} />, at: run.createdAt },
    { title: config?.ref ? 'Sent to GitHub Actions' : 'Sent for analysis', sub: config?.ref ? `“CRM dataset analysis” started on ${config.ref}.` : 'The secure cloud service started the analysis.', icon: <Cloud size={15} />, at: run.dispatchedAt },
    run.again
      ? { title: 'Saved file opened', sub: `The analysis loaded ${run.name}-cleaned.csv (${run.rows.toLocaleString(bankLocale())} rows) from storage.`, icon: <ArrowDown size={15} />, at: run.fetchedAt }
      : { title: 'Dataset fetched', sub: 'The analysis downloaded the CSV; the CRM deleted its copy.', icon: <ArrowDown size={15} />, at: run.fetchedAt },
    { title: script ? `Running ${script}` : 'Analysing', sub: 'Cleaning, statistics and charts.', icon: <Cpu size={15} />, at: done },
    { title: 'Report received', sub: 'Summary, charts, tables and log are here.', icon: <Check size={15} />, at: done },
  ];
  if (run.keep && !run.again) steps.push({ title: 'Cleaned dataset saved', sub: `${run.name}-cleaned.csv kept for ${config?.artifact_days ?? 90} days.`, icon: <Save size={15} />, at: done && run.artifactId ? done : undefined });
  return steps;
}

const FAILED_STEP = { send: 1, fetch: 2, analyse: 3 } as const;
const clock = (secs: number) => `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;

/** A run of the pipeline, step by step, while it goes and after (module 13). */
export function RunPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [run, setRun] = useState<RunDetail | null>(null);
  const [config, setConfig] = useState<PipelineConfig | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);

  useEffect(() => { dsApi.config().then(setConfig).catch(() => undefined); }, []);

  const going = !run || run.status === 'queued' || run.status === 'running';
  useEffect(() => {
    let live = true;
    let timer = 0;
    const load = () => dsApi.run(id)
      .then((r) => {
        if (!live) return;
        setRun(r);
        if (r.status === 'queued' || r.status === 'running') timer = window.setTimeout(load, 2000);
      })
      .catch((e) => live && setError(errorText(e, 'This run could not be found.')));
    load();
    return () => { live = false; window.clearTimeout(timer); };
  }, [id]);

  useEffect(() => {
    if (!going) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [going]);

  if (error) {
    return (
      <div className="ds3" data-testid="ds-run-page">
        <Link className="back" to="/data-studio"><ArrowLeft size={15} aria-hidden="true" />Data Studio</Link>
        <div className="ds-card empty"><b>Run not found</b>{error}</div>
      </div>
    );
  }
  if (!run) return <div className="ds3" data-testid="ds-run-page"><div className="page-load">Loading…</div></div>;

  const steps = stepsOf(run, config);
  const failed = run.status === 'failed';
  const done = run.status === 'complete';
  const failIndex = failed ? FAILED_STEP[run.failedAt ?? 'analyse'] : -1;
  const nowIndex = failed || done ? -1 : steps.findIndex((s) => !s.at);
  const start = Date.parse(run.createdAt);
  const elapsed = Math.max(0, Math.round(((run.completedAt ? Date.parse(run.completedAt) : now) - start) / 1000));
  const stateOf = (i: number) => (failed && i === failIndex ? 'fail' : steps[i].at && !(failed && i > failIndex) ? 'done' : i === nowIndex ? 'now' : 'wait');
  const meta = moduleMeta(run.module);

  const again = async () => {
    if (!run.sourceArtifactId) return;
    setBusy(true);
    try {
      const next = await dsApi.again(run.sourceArtifactId);
      navigate(`/data-studio/runs/${next.id}`);
    } catch (e) {
      toast.push('error', errorText(e, 'The run could not be started.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ds3" data-testid="ds-run-page">
      <Link className="back" to="/data-studio"><ArrowLeft size={15} aria-hidden="true" />Data Studio</Link>
      <div className="runv">
        <section className="ds-card track" aria-live="polite">
          <div className="track-h">
            <ModIcon module={run.module} />
            <h3>{run.name}{run.again && <> <span className="tg">analysed again</span></>}</h3>
            {failed ? <Pill tone="bad">Failed</Pill> : done ? <Pill tone="ok">Done</Pill> : <Pill tone="run">Running</Pill>}
            <span className="clock" data-testid="ds-run-clock">{clock(elapsed)}</span>
          </div>
          <div className="tl" data-testid="ds-run-steps">
            {steps.map((s, i) => {
              const k = stateOf(i);
              const plus = s.at && k !== 'wait' ? Math.max(0, Math.round((Date.parse(s.at) - start) / 1000)) : null;
              return (
                <div key={s.title} className={`ts ${k}`} data-testid={`ds-step-${i}`}>
                  <span className="dot">{k === 'fail' ? <X size={15} /> : k === 'done' ? <Check size={15} /> : s.icon}</span>
                  <span>
                    <b>{s.title}</b><small>{s.sub}</small>
                    {k === 'fail' && (
                      <div className="fail-box" data-testid="ds-run-error">
                        <b>{run.failedAt === 'send' ? (config?.ref ? 'GitHub Actions could not be started' : 'The analysis could not be started') : run.failedAt === 'fetch' ? (config?.ref ? 'The runner did not get the dataset' : 'The analysis did not get the dataset') : `${config?.script ?? 'The analysis'} stopped with an error`}</b>
                        {' '}The pipeline sent back the message below. Nothing was saved{run.again || run.failedAt === 'send' ? '' : run.fetchedAt ? '; the CRM copy of the data is already deleted' : ''}.
                        <code>{run.error ?? 'No message.'}</code>
                      </div>
                    )}
                  </span>
                  <span className="when">{k === 'now' ? 'now' : plus !== null ? `+${plus}s` : ''}</span>
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            {done && <Link className="btn btn-primary" to={`/data-studio/runs/${run.id}/report`} data-testid="ds-open-report"><BarChart3 size={15} aria-hidden="true" />Open the report</Link>}
            {failed && run.again && <button type="button" className="btn btn-primary" onClick={again} disabled={busy} data-testid="ds-retry"><RefreshCw size={14} aria-hidden="true" />Try again</button>}
            {failed && !run.again && run.datasetId && <Link className="btn btn-primary" to={`/data-studio/datasets/${run.datasetId}?send=1`} data-testid="ds-retry"><RefreshCw size={14} aria-hidden="true" />Try again</Link>}
            {failed && !run.again && !run.datasetId && <Link className="btn btn-primary" to="/data-studio/new" data-testid="ds-retry"><RefreshCw size={14} aria-hidden="true" />Build it again</Link>}
            {failed && run.workflow_url && <a className="btn" href={run.workflow_url} target="_blank" rel="noreferrer"><GitHubIcon size={15} />See the run on GitHub</a>}
            {!done && !failed && <span className="muted" style={{ fontSize: 12.5 }}>You can leave this page; the run carries on and shows under Recent runs.</span>}
          </div>
        </section>
        <div className="side">
          <div className="ds-card">
            <span className="eyebrow">This run</span>
            <dl className="kv2">
              <div><dt>Dataset</dt><dd className="mono">{run.name}{run.again ? '-cleaned.csv' : '.csv'}</dd></div>
              <div><dt>Module</dt><dd>{meta.name}</dd></div>
              <div><dt>Rows</dt><dd>{run.rows.toLocaleString(bankLocale())}</dd></div>
              {config?.repository && <div><dt>Repo</dt><dd className="mono">{`${config.repository.split('/')[1] ?? config.repository} @ ${config.ref}`}</dd></div>}
              {config?.workflow && <div><dt>Workflow</dt><dd className="mono">{config.workflow}</dd></div>}
              <div><dt>Keep cleaned</dt><dd>{run.again ? 'Already saved' : run.keep ? `Yes, ${config?.artifact_days ?? 90} days` : 'No'}</dd></div>
              <div><dt>Started by</dt><dd>{run.startedBy}</dd></div>
            </dl>
          </div>
          <div className="ds-card">
            <span className="eyebrow">Limits</span>
            <dl className="kv2">
              <div><dt>Time</dt><dd>{Math.round((config?.script_seconds ?? 120) / 60)} minutes for the script</dd></div>
              <div><dt>Your runs</dt><dd>{config?.active_per_user ?? 2} at once, {config?.runs_per_hour ?? 10} an hour</dd></div>
              <div><dt>Report</dt><dd>Up to {Math.round((config?.report_bytes ?? 2097152) / 1048576)} MB</dd></div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
