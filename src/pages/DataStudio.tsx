import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Filter, Pencil, Play, Plus, RefreshCw } from 'lucide-react';
import { useToast } from '../components/Toast';
import { useAuth } from '../auth/AuthContext';
import { CleanedDataset, dsApi, errorText, PipelineConfig, Run, SavedDataset } from './dataStudio/dsApi';
import { ago, fieldsFor, isDsModule, moduleMeta, sizeText, took, whenText } from './dataStudio/dsLogic';
import { cssVars, ModIcon, Pill, PipelineCard, StatusPill } from './dataStudio/dsUi';
import { getAllSync } from '../data/store';
import type { CustomFieldDef } from '../types';
import { plural } from './quotes/quoteLogic';
import '../styles/data-studio.css';

/**
 * Data Studio home (module 13, design/v3/data-studio.html). Pick the data here; the bank's
 * pipeline repository cleans and analyses it on GitHub Actions; the report comes back here.
 */
export function DataStudio() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const [config, setConfig] = useState<PipelineConfig | null>(null);
  const [datasets, setDatasets] = useState<SavedDataset[] | null>(null);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [cleaned, setCleaned] = useState<CleanedDataset[] | null>(null);
  const [cleanedError, setCleanedError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [allRuns, setAllRuns] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    dsApi.config().then((c) => live && setConfig(c)).catch(() => live && setConfig({ ready: false } as PipelineConfig));
    Promise.all([dsApi.datasets(), dsApi.runs()])
      .then(([d, r]) => { if (live) { setDatasets(d); setRuns(r); } })
      .catch((e) => live && setLoadError(errorText(e, 'Data Studio could not be loaded.')));
    dsApi.cleaned()
      .then((c) => live && setCleaned(c))
      .catch((e) => { if (live) { setCleaned([]); setCleanedError(errorText(e, 'GitHub could not list the cleaned datasets.')); } });
    return () => { live = false; };
  }, []);

  // Runs still going: look again every few seconds so their status moves on.
  const going = (runs ?? []).some((r) => r.status === 'queued' || r.status === 'running');
  useEffect(() => {
    if (!going) return;
    const t = window.setInterval(() => { dsApi.runs().then(setRuns).catch(() => undefined); }, 4000);
    return () => window.clearInterval(t);
  }, [going]);

  const ready = Boolean(config?.ready);
  const customDefs = getAllSync<CustomFieldDef>('customFieldDefs');

  const kpis = useMemo(() => {
    const now = new Date();
    const month = (runs ?? []).filter((r) => { const d = new Date(r.createdAt); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
    const done = month.filter((r) => r.status === 'complete');
    const failed = month.filter((r) => r.status === 'failed').length;
    const secs = done.map((r) => (Date.parse(r.completedAt ?? r.createdAt) - Date.parse(r.createdAt)) / 1000).filter((s) => s >= 0);
    const avg = secs.length ? Math.round(secs.reduce((a, b) => a + b, 0) / secs.length) : null;
    return [
      ['Runs this month', String(month.length), `${done.length} finished, ${failed} failed`],
      ['Average run', avg === null ? '—' : avg < 60 ? `${avg}s` : `${Math.floor(avg / 60)}m ${avg % 60}s`, 'queue to report'],
      ['Cleaned datasets', `${cleaned?.length ?? 0} / ${config?.artifacts_kept ?? 10}`, 'oldest goes first'],
      ['Rows analysed', done.reduce((a, r) => a + r.rows, 0).toLocaleString('en-IN'), 'this month'],
    ];
  }, [runs, cleaned, config]);

  const analyseAgain = async (c: CleanedDataset) => {
    setBusy(c.artifact_id);
    try {
      const run = await dsApi.again(c.artifact_id);
      navigate(`/data-studio/runs/${run.id}`);
    } catch (e) {
      toast.push('error', errorText(e, 'The run could not be started.'));
      setBusy(null);
    }
  };

  const lastRunOf = (d: SavedDataset) => (runs ?? []).find((r) => r.datasetId === d.id);
  const shownRuns = allRuns ? runs ?? [] : (runs ?? []).slice(0, 6);

  return (
    <div className="ds3" data-testid="data-studio-page">
      <div className="ph">
        <div><span className="eyebrow">Insights</span><h2>Data Studio</h2><p>Pick the data here. Your pipeline cleans and analyses it, and the report comes back to this page.</p></div>
        <div className="acts"><Link className="btn btn-primary" to="/data-studio/new" data-testid="ds-new"><Plus size={15} aria-hidden="true" />New dataset</Link></div>
      </div>
      <PipelineCard config={config} />
      <div className="kpis">
        {kpis.map(([l, v, s], i) => <div key={l} className="kpi" style={cssVars({ '--d': `${i * 50}ms` })}><span>{l}</span><b>{v}</b><small>{s}</small></div>)}
      </div>
      {loadError && <div className="alert" role="alert" style={{ marginTop: 14 }}>{loadError}</div>}

      <div className="sec-t"><h3>Your datasets</h3><span className="muted">Saved recipes: module, fields and filters. Each run takes the records of that moment.</span></div>
      <div className="dsets" data-testid="ds-datasets">
        {datasets === null && !loadError && <div className="ds-card page-load">Loading…</div>}
        {(datasets ?? []).map((d, i) => {
          const meta = moduleMeta(d.module);
          const last = lastRunOf(d);
          const labels = new Map((isDsModule(d.module) ? fieldsFor(d.module, customDefs) : []).map((f) => [f.key, f.label]));
          return (
            <div key={d.id} className="ds-card dset" style={cssVars({ '--d': `${i * 50}ms` })} data-testid={`ds-dataset-${d.name}`}>
              <div className="top">
                <ModIcon module={d.module} small size={15} />
                <div><div className="nm">{d.name}</div><div className="sub">{meta.name} · {plural(d.fields.length, 'field')}</div></div>
                <Link className="btn btn-ghost sq" style={{ width: 32, height: 32, minHeight: 32 }} aria-label={`Edit ${d.name}`} to={`/data-studio/datasets/${d.id}`}><Pencil size={15} aria-hidden="true" /></Link>
              </div>
              <div className="chips">
                {d.filters.length
                  ? d.filters.map((f, j) => <span key={j} className="tg"><Filter size={11} aria-hidden="true" />{[labels.get(f.field) ?? f.field, f.op, f.value].filter(Boolean).join(' ')}</span>)
                  : <span className="tg">All records you can see</span>}
              </div>
              <div className="foot">
                {last ? <><StatusPill status={last.status} /><span>{ago(last.createdAt)}</span></> : <span>Not run yet</span>}
                <Link className={`btn${ready ? '' : ' disabled'}`} to={`/data-studio/datasets/${d.id}?send=1`} aria-disabled={!ready} onClick={(e) => !ready && e.preventDefault()} data-testid={`ds-run-${d.name}`}>
                  <Play size={13} aria-hidden="true" />Run
                </Link>
              </div>
            </div>
          );
        })}
        <Link className="ds-card dset new" to="/data-studio/new"><span><Plus size={22} aria-hidden="true" /><b>New dataset</b>Choose a module, fields and filters</span></Link>
      </div>

      <div className="sec-t"><h3>Cleaned datasets</h3><span className="muted">Saved by the pipeline after each run. The {config?.artifacts_kept ?? 10} newest in the repo are kept, each for {config?.artifact_days ?? 90} days.</span></div>
      <div className="ds-card tw" data-testid="ds-cleaned">
        {cleanedError ? <div className="empty"><b>Could not reach GitHub</b>{cleanedError}</div>
          : cleaned === null ? <div className="page-load">Loading…</div>
          : cleaned.length === 0 ? <div className="empty"><b>No cleaned datasets yet</b>Send a dataset with “Keep the cleaned dataset” ticked and it shows here.</div>
          : (
            <table className="tbl">
              <thead><tr><th>File</th><th className="hide-s">Module</th><th className="n">Rows</th><th className="n hide-s">Columns</th><th className="hide-s">Keeps for</th><th /></tr></thead>
              <tbody>
                {cleaned.map((c, i) => {
                  const left = Math.max(0, Math.ceil((Date.parse(c.expires_at) - Date.now()) / 86_400_000));
                  const days = config?.artifact_days ?? 90;
                  return (
                    <tr key={c.id} style={cssVars({ '--d': `${i * 40}ms` })}>
                      <td><span className="file">{c.file_name}</span><div className="muted" style={{ fontSize: 12 }}>{sizeText(c.size_bytes)} · made {ago(c.created_at)}</div></td>
                      <td className="hide-s"><Pill color={moduleMeta(c.category).color}>{moduleMeta(c.category).name}</Pill></td>
                      <td className="n">{c.rows === null ? '—' : c.rows.toLocaleString('en-IN')}</td>
                      <td className="n hide-s">{c.cols ?? '—'}</td>
                      <td className="hide-s"><div className="keep" style={cssVars({ '--w': `${Math.min(100, (left / days) * 100)}%`, '--c': left < 30 ? 'var(--amber)' : 'var(--ok-text)' })}>{plural(left, 'day')}<i /></div></td>
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" className="btn again" aria-label={`Analyse ${c.name} again`} disabled={!ready || busy !== null} onClick={() => analyseAgain(c)} data-testid={`ds-again-${c.name}`}>
                          <RefreshCw size={13} aria-hidden="true" /><span className="lbl">{busy === c.artifact_id ? 'Starting…' : 'Analyse again'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </div>

      <div className="sec-t"><h3>Recent runs</h3>{(runs?.length ?? 0) > 6 && <button type="button" className="link" onClick={() => setAllRuns(!allRuns)}>{allRuns ? 'Fewer runs' : 'All runs'}</button>}</div>
      <div className="runs" data-testid="ds-runs">
        {runs !== null && runs.length === 0 && <div className="ds-card empty"><b>No runs yet</b>Build a dataset and send it to the pipeline.</div>}
        {shownRuns.map((r, i) => (
          <Link key={r.id} className="runrow" style={cssVars({ '--d': `${i * 40}ms` })} to={r.status === 'complete' ? `/data-studio/runs/${r.id}/report` : `/data-studio/runs/${r.id}`} data-testid={`ds-runrow-${r.id}`}>
            <ModIcon module={r.module} small />
            <span><b>{r.name}</b><small>{moduleMeta(r.module).name} · {whenText(r.createdAt)}{r.again ? ' · analysed again' : ''}{user && r.startedById !== user.id ? ` · ${r.startedBy}` : ''}</small></span>
            <span className="t">{took(r.createdAt, r.completedAt)}</span>
            <StatusPill status={r.status} />
          </Link>
        ))}
      </div>
    </div>
  );
}
