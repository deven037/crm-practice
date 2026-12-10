import { ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, Check, Clock, Copy, FileSpreadsheet, RefreshCw, TriangleAlert } from 'lucide-react';
import { useToast } from '../../components/Toast';
import { money } from '../quotes/quoteLogic';
import { dsApi, errorText, Pin as PinRow, PipelineConfig, RunDetail } from './dsApi';
import { took, whenText } from './dsLogic';
import { at, boxFor, isMoney, lowerIsBetter, numText, partsOf, percent, readReport, ReportChart, ReportTable, rowsBeforeAfter, tiles } from './dsReport';
import { cssVars, Dialog, GitHubIcon } from './dsUi';
import { ChartCard } from './ChartView';
import { chartJson, pythonFor } from './dsCharts';
import '../../styles/data-studio.css';
import { bankLocale } from '../../bankFormat';

type Tab = 'overview' | 'stats' | 'quality' | 'log';
/** The report analysis.py sent back for one run (module 13). */
export function ReportPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [run, setRun] = useState<RunDetail | null>(null);
  const [config, setConfig] = useState<PipelineConfig | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [code, setCode] = useState<ReportChart | null>(null);
  const [pins, setPins] = useState<PinRow[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    dsApi.run(id).then((r) => live && setRun(r)).catch((e) => live && setError(errorText(e, 'This report could not be found.')));
    dsApi.config().then((c) => live && setConfig(c)).catch(() => undefined);
    dsApi.pins().then((p) => live && setPins(p)).catch(() => undefined);
    return () => { live = false; };
  }, [id]);

  const report = useMemo(() => {
    const read = readReport(run?.report);
    // Older reports (bar and line only) say nothing about money: one named after a currency field is shown as money.
    const moneyCols = run?.moneyColumns ?? [];
    const legacy = (c: ReportChart) => (c.type === 'bar' || c.type === 'line') && !c.format && !c.series && isMoney(c.title, moneyCols);
    return { ...read, charts: read.charts?.map((c) => (legacy(c) ? { ...c, format: 'money' as const } : c)) };
  }, [run]);
  const parts = useMemo(() => partsOf(report), [report]);

  if (error) {
    return (
      <div className="ds3" data-testid="ds-report-page">
        <Link className="back" to="/data-studio"><ArrowLeft size={15} aria-hidden="true" />Data Studio</Link>
        <div className="ds-card empty"><b>Report not found</b>{error}</div>
      </div>
    );
  }
  if (!run) return <div className="ds3" data-testid="ds-report-page"><div className="page-load">Loading…</div></div>;
  if (run.status !== 'complete') {
    return (
      <div className="ds3" data-testid="ds-report-page">
        <Link className="back" to="/data-studio"><ArrowLeft size={15} aria-hidden="true" />Data Studio</Link>
        <div className="ds-card empty"><b>No report yet</b>{run.status === 'failed' ? 'This run failed, so there is no report.' : 'The run is still going.'} <Link className="link" to={`/data-studio/runs/${run.id}`}>See the run</Link></div>
      </div>
    );
  }

  const moneyCols = run.moneyColumns ?? [];
  const figures = tiles(report, run.previous?.summary ?? null, moneyCols);
  const { before, after } = rowsBeforeAfter(report, parts);
  const pinOf = (c: ReportChart) => pins.find((p) => p.runId === run.id && p.chart.title === c.title);

  const togglePin = async (c: ReportChart) => {
    const pinned = pinOf(c);
    try {
      if (pinned) {
        await dsApi.unpin(pinned.id);
        setPins(pins.filter((p) => p.id !== pinned.id));
        toast.push('success', 'Taken off your Dashboard.');
      } else {
        const made = await dsApi.pin(run.id, c);
        setPins([made, ...pins]);
        toast.push('success', 'Pinned to your Dashboard.');
      }
    } catch (e) {
      toast.push('error', errorText(e, 'The chart could not be pinned.'));
    }
  };

  const again = async () => {
    if (!run.artifactId) return;
    setBusy(true);
    try {
      const next = await dsApi.again(run.artifactId);
      navigate(`/data-studio/runs/${next.id}`);
    } catch (e) {
      toast.push('error', errorText(e, 'The run could not be started.'));
      setBusy(false);
    }
  };

  const chartCard = (c: ReportChart, i: number) => (
    <ChartCard key={c.title} chart={c} index={i} pinned={Boolean(pinOf(c))} onPin={() => togglePin(c)} onCode={run?.workflow_url ? () => setCode(c) : undefined} />
  );

  /** A table as analysis.py sent it; money columns' figures shown as money. */
  const tableCard = (t: ReportTable, i: number, extra?: { shape?: boolean }) => {
    const outlierCol = t.columns.findIndex((c) => /outlier/i.test(c));
    const plain = (header: string) => /count|variance|percent|share|%/i.test(header);
    const cellText = (row: (string | number | null)[], j: number) => {
      const v = row[j];
      if (j > 0 && typeof v === 'number' && moneyCols.includes(String(row[0])) && !plain(t.columns[j])) return money(v);
      return numText(v);
    };
    return (
      <section key={`${t.title}-${i}`} className="ds-card st-card" style={cssVars({ '--d': `${i * 60}ms` })} data-testid={`ds-table-${t.title}`}>
        <div className="card-h"><h3>{t.title}</h3>{extra?.shape && <span className="muted" style={{ fontSize: 12 }}>outliers are outside 1.5 × IQR</span>}</div>
        {t.rows.length === 0 ? <div className="empty" style={{ padding: 24 }}>Nothing to show.</div> : (
          <div className="tw"><table className="tbl">
            <thead><tr>{t.columns.map((c, j) => <th key={j} className={j > 0 ? 'n' : undefined}>{c}</th>).flatMap((th, j) => (j === 0 && extra?.shape ? [th, <th key="shape">Shape</th>] : [th]))}</tr></thead>
            <tbody>
              {t.rows.map((row, k) => {
                const box = extra?.shape && parts.spread ? boxFor(String(row[0]), parts.spread, parts.central) : null;
                const cells: ReactNode[] = t.columns.map((_, j) => {
                  if (j === outlierCol) {
                    const n = Number(row[j]) || 0;
                    return <td key={j} className="n"><span className={`out ${n ? 'y' : 'n'}`}>{numText(row[j])}</span></td>;
                  }
                  return <td key={j} className={j > 0 ? 'n' : undefined}>{j === 0 ? String(row[j] ?? '') : cellText(row, j)}</td>;
                });
                if (extra?.shape) {
                  cells.splice(1, 0, (
                    <td key="shape">{box ? (
                      <div className="box" title={`Min ${numText(box.min)} · Q1 ${numText(box.q1)} · median ${numText(box.median)} · Q3 ${numText(box.q3)} · max ${numText(box.max)}`}>
                        <span className="w" style={{ left: 0, width: '100%' }} />
                        <span className="bq" style={{ left: `${at(box, box.q1)}%`, width: `${Math.max(1, at(box, box.q3) - at(box, box.q1))}%` }} />
                        <span className="m" style={{ left: `${at(box, box.median)}%` }} />
                      </div>
                    ) : <span className="muted">—</span>}</td>
                  ));
                }
                return <tr key={k} style={cssVars({ '--d': `${k * 30}ms` })}>{cells}</tr>;
              })}
            </tbody>
          </table></div>
        )}
      </section>
    );
  };

  const distributionCard = (t: ReportTable, i: number) => {
    const countCol = t.columns.findIndex((c) => /count/i.test(c));
    const shareCol = t.columns.findIndex((c) => /percent|share/i.test(c));
    const by = t.title.replace(/ distribution$/i, '');
    return (
      <section key={`${t.title}-${i}`} className="ds-card st-card" style={cssVars({ '--d': `${i * 60}ms` })} data-testid={`ds-table-${t.title}`}>
        <div className="card-h"><h3>Count by {by}</h3><span className="muted" style={{ fontSize: 12 }}>category distribution</span></div>
        <div className="tw"><table className="tbl">
          <thead><tr><th>{by}</th><th className="n">Count</th><th className="n">Share</th><th /></tr></thead>
          <tbody>{t.rows.map((r, k) => {
            const share = percent(shareCol >= 0 ? r[shareCol] : null) ?? 0;
            return (
              <tr key={k} style={cssVars({ '--d': `${k * 30}ms` })}>
                <td>{String(r[0] ?? '')}</td><td className="n">{numText(countCol >= 0 ? r[countCol] : r[1])}</td><td className="n">{numText(share)}%</td>
                <td><div className="mbar" style={cssVars({ '--w': `${Math.min(100, share)}%`, '--c': 'var(--bank-primary)' })}><i /></div></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </section>
    );
  };

  const missingTotal = (report.summary ?? []).find((s) => /^missing values$/i.test(s.label));
  const cleanSteps = [
    ...(parts.cleaning?.rows ?? []).map((r) => ({ label: String(r[0]), value: r[1], warn: /negative/i.test(String(r[0])) && Number(r[1]) > 0 })),
    ...(missingTotal ? [{ label: 'Missing values', value: missingTotal.value, warn: Number(missingTotal.value) > 0 }] : []),
  ];
  const statCount = parts.distribution.length + (parts.central ? 1 : 0) + (parts.spread ? 1 : 0) + parts.other.length;
  const tabs: [Tab, string, number | null][] = [['overview', 'Overview', null], ['stats', 'Statistics', statCount], ['quality', 'Data quality', parts.missing?.rows.length ?? 0], ['log', 'Log', report.logs?.length ?? 0]];

  let body: ReactNode = null;
  if (tab === 'overview') {
    body = (
      <>
        {figures.length ? (
          <div className="tiles" data-testid="ds-tiles">
            {figures.map((f, i) => (
              <div key={f.label} className="tile" style={cssVars({ '--d': `${i * 40}ms` })}>
                <span title={f.label}>{f.label}</span>
                <b>{f.money && typeof f.value === 'number' ? money(f.value) : numText(f.value)}</b>
                {f.delta && <span className={`delta ${f.delta.cls}`}>{f.delta.text}</span>}
              </div>
            ))}
          </div>
        ) : <div className="ds-card empty"><b>No summary</b>{config?.script ?? 'The analysis'} sent no summary figures.</div>}
        {(report.charts ?? []).length > 0 && <div className="charts">{report.charts!.map(chartCard)}</div>}
      </>
    );
  }
  if (tab === 'stats') {
    body = statCount ? (
      <>
        {parts.distribution.map(distributionCard)}
        {parts.central && tableCard(parts.central, 1)}
        {parts.spread && tableCard(parts.spread, 2, { shape: true })}
        {parts.other.map((t, i) => tableCard(t, i + 3))}
      </>
    ) : <div className="ds-card empty"><b>No statistics</b>No number or picklist fields in this dataset, so there are no averages, spread or counts.</div>;
  }
  if (tab === 'quality') {
    const missingRows = parts.missing?.rows ?? [];
    const pctCol = parts.missing ? parts.missing.columns.findIndex((c) => /percent|share/i.test(c)) : -1;
    const countCol = parts.missing ? parts.missing.columns.findIndex((c) => /count/i.test(c)) : -1;
    body = (
      <>
        {cleanSteps.length > 0 && (
          <div className="clean">
            {cleanSteps.map((s, i) => (
              <div key={s.label} className={`cstep${s.warn ? ' warn' : ''}`} style={cssVars({ '--d': `${i * 50}ms` })}>
                <span className="s">{s.warn ? <TriangleAlert size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}</span>
                <span><small>{s.label}</small><b>{numText(s.value)}</b>{lowerIsBetter(s.label) && s.label === 'Missing values' && <small>Kept; listed below</small>}</span>
              </div>
            ))}
          </div>
        )}
        <section className="ds-card st-card" data-testid="ds-missing">
          <div className="card-h"><h3>Missing values</h3>{after !== null && <span className="muted" style={{ fontSize: 12 }}>{after.toLocaleString(bankLocale())} rows after cleaning</span>}</div>
          {missingRows.length ? (
            <div className="tw"><table className="tbl">
              <thead><tr><th>Column</th><th className="n">Empty</th><th>Share of rows</th></tr></thead>
              <tbody>{missingRows.map((r, k) => {
                const pct = percent(pctCol >= 0 ? r[pctCol] : null) ?? 0;
                return (
                  <tr key={k} style={cssVars({ '--d': `${k * 30}ms` })}>
                    <td>{String(r[0] ?? '')}</td><td className="n">{numText(countCol >= 0 ? r[countCol] : r[1])}</td>
                    <td><div className="mbar" style={cssVars({ '--w': `${Math.min(100, pct)}%`, '--c': pct > 15 ? 'var(--danger-text)' : 'var(--amber)' })}><i /><span className="mono" style={{ fontSize: 12 }}>{numText(pct)}%</span></div></td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          ) : <div className="empty"><b>Nothing missing</b>Every column is filled in every row.</div>}
        </section>
      </>
    );
  }
  if (tab === 'log') {
    body = (report.logs ?? []).length
      ? <div className="logs" data-testid="ds-log">{report.logs!.map((l, i) => <div key={i} style={cssVars({ '--d': `${i * 40}ms` })}><span>{String(i + 1).padStart(2, '0')}</span>{l}</div>)}</div>
      : <div className="ds-card empty"><b>No log</b>{config?.script ?? 'The analysis'} wrote no log lines.</div>;
  }

  const keptUntil = run.artifactId && run.completedAt && !run.again
    ? new Date(Date.parse(run.completedAt) + (config?.artifact_days ?? 90) * 86_400_000).toLocaleDateString(bankLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
    : null;

  return (
    <div className="ds3" data-testid="ds-report-page">
      <Link className="back" to="/data-studio"><ArrowLeft size={15} aria-hidden="true" />Data Studio</Link>
      <div className="rp-h">
        <div>
          <span className="eyebrow">{config?.script ? `Report from ${config.script}` : 'Analysis report'}</span>
          <h2>{report.title ?? `${run.name} analysis`}</h2>
          <div className="rp-meta">
            <span><FileSpreadsheet size={13} aria-hidden="true" /><span className="mono">{run.name}</span>{run.again && <span className="tg">analysed again</span>}</span>
            <span><Clock size={13} aria-hidden="true" />{whenText(run.createdAt)} · {took(run.createdAt, run.completedAt)}</span>
            {config?.repository && <span><GitHubIcon size={13} />{config.repository.split('/')[1] ?? config.repository} @ {config.ref}</span>}
          </div>
        </div>
        <div className="rp-acts">
          {run.workflow_url && <Link className="btn" to="/data-studio/charts" data-testid="ds-contract-link"><BookOpen size={15} aria-hidden="true" />Chart types</Link>}
          {run.workflow_url && <a className="btn" href={run.workflow_url} target="_blank" rel="noreferrer"><GitHubIcon size={15} />Run on GitHub</a>}
          {run.artifactId && <button type="button" className="btn btn-primary" onClick={again} disabled={busy} data-testid="ds-again"><RefreshCw size={14} aria-hidden="true" />Analyse again</button>}
        </div>
      </div>
      <div className="rtabs" role="tablist">
        {tabs.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`ds-tab-${k}`}>{label}{n !== null && <b>{n}</b>}</button>
        ))}
      </div>
      <div className="rp-grid">
        <div style={{ minWidth: 0 }} role="tabpanel">{body}</div>
        <aside className="ds-card cleaned" data-testid="ds-cleaned-card">
          <span className="eyebrow">Cleaned dataset</span>
          <div className="file"><span><FileSpreadsheet size={16} aria-hidden="true" /></span>{run.name}-cleaned.csv</div>
          <dl className="kv2">
            <div><dt>Rows</dt><dd>{before !== null && after !== null ? `${before.toLocaleString(bankLocale())} → ${after.toLocaleString(bankLocale())}` : run.rows.toLocaleString(bankLocale())}</dd></div>
            <div><dt>Columns</dt><dd>{run.cols}</dd></div>
            <div><dt>Kept until</dt><dd>{run.again ? 'As first saved' : keptUntil ?? 'Not kept'}</dd></div>
            <div><dt>Where</dt><dd>{run.artifactId ? (run.workflow_url ? 'Actions artifact in the repo' : 'Saved in analysis storage') : 'Not saved for this run'}</dd></div>
          </dl>
          {run.artifactId ? (
            <>
              <button type="button" className="btn" onClick={again} disabled={busy}><RefreshCw size={14} aria-hidden="true" />Analyse it again</button>
              <span className="muted" style={{ fontSize: 12 }}>Analysing again uses the saved file, so no CRM data is sent a second time.</span>
            </>
          ) : <span className="muted" style={{ fontSize: 12 }}>“Keep the cleaned dataset” was not ticked when this run was sent.</span>}
        </aside>
      </div>
      {code && <ChartCode chart={code} onClose={() => setCode(null)} />}
    </div>
  );
}

/** How analysis.py sends one chart: the item in the report, and the methods.py call that makes it. */
export function ChartCode({ chart, onClose }: { chart: ReportChart; onClose: () => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<'json' | 'py'>('json');
  const text = tab === 'json' ? chartJson(chart) : pythonFor(chart);
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => toast.push('success', 'Copied.'), () => toast.push('error', 'Could not copy.'));
  };
  return (
    <Dialog title={chart.title} onClose={onClose} width={640} testId="ds-code-dialog" foot={<><span className="sp" style={{ flex: 1 }} /><button type="button" className="btn" onClick={copy}><Copy size={14} aria-hidden="true" />Copy</button></>}>
      <div className="code-tabs mini-seg" style={{ width: 'max-content' }}>
        <button type="button" aria-pressed={tab === 'json'} onClick={() => setTab('json')}>In the report (JSON)</button>
        <button type="button" aria-pressed={tab === 'py'} onClick={() => setTab('py')}>In analysis.py</button>
      </div>
      <pre className="code" data-testid="ds-code">{text}</pre>
      <p style={{ fontSize: 12.5, marginTop: 10 }}>
        {tab === 'py'
          ? <>The helpers live in <b>methods/methods.py</b>; each one builds the JSON in the other tab and checks it before it is sent. Names like <span className="mono">labels</span> stand for your own data.</>
          : <>This is one item of <b>charts</b> in the report analysis.py prints. See <Link className="link" to="/data-studio/charts" onClick={onClose}>Chart types</Link> for every field.</>}
      </p>
    </Dialog>
  );
}
