/** One report: change the period, the comparison or the chart to look around; the saved report stays as it is (screen 2). */
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BarChart3, BarChartHorizontal, ChevronDown, Copy, Download, Eye, Filter, LineChart, Pencil, PieChart, Pin, PinOff, Table2, type LucideIcon } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useToast } from '../../components/Toast';
import { bankProfileSync } from '../../data/store';
import { cleanLayout } from '../dashboard/dashLogic';
import { Period, PERIODS, ReportBody, ShowAs, TYPES, canCompare, canEdit, chartTitle, condText, fieldsOf, figureName, infoOf, modName, niceDay, typeOff } from './reportLogic';
import { Ask, download, loadReports, pinnedIn, readLayout, reportsApi, setPinned, useReports, useResult } from './reportStore';
import { ReportChart } from './ReportChart';
import { Figures, RecordsDrawer, ReportTable, periodLabel } from './reportBits';

export const TYPE_ICONS: Record<ShowAs, LucideIcon> = { bar: BarChartHorizontal, column: BarChart3, line: LineChart, donut: PieChart, table: Table2 };

export function SavedReportPage() {
  const { id = '' } = useParams();
  // A different report starts afresh: its own period, chart and figure.
  return <OneReport key={id} id={id} />;
}

function OneReport({ id }: { id: string }) {
  const { user } = useAuth();
  const { push } = useToast();
  const s = useReports();
  const [over, setOver] = useState<{ period?: Period; cmp?: boolean; show?: ShowAs }>({});
  const [m, setM] = useState(0);
  const [at, setAt] = useState<{ row: string | null; col: string | null } | null>(null);
  const [menu, setMenu] = useState(false);
  const [pins, setPins] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const menuRef = useRef<HTMLSpanElement>(null);
  useEffect(() => { loadReports(); readLayout().then((c) => setPins(pinnedIn(c))).catch(() => undefined); }, []);
  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [menu]);

  const saved = s.reports.find((r) => r.id === id);
  const period = over.period ?? saved?.period ?? 'all';
  const cmp = canCompare(period) && (over.cmp ?? saved?.cmp ?? false);
  const ask: Ask | null = saved ? { id, period, cmp } : null;
  const { res, error, busy: working, retry } = useResult(ask);

  if (!s.loaded) return <p className="sv-hint">Loading the report…</p>;
  if (!saved) {
    return s.failed
      ? <div className="sv-empty card"><b>The report could not be loaded.</b><button type="button" className="btn" onClick={() => loadReports(true)}>Try again</button></div>
      : <div className="sv-empty card"><b>This report is gone, or it is not shared with you.</b><Link className="btn" to="/reports">Back to Reports</Link></div>;
  }
  const r: ReportBody = { ...saved, period, cmp, show: over.show ?? saved.show };
  const fields = fieldsOf(s.modules, r);
  const me = { id: user?.id ?? '', role: user?.role ?? 'viewer' };
  const changed = period !== saved.period || (over.cmp !== undefined && over.cmp !== saved.cmp) || r.show !== saved.show;
  const fig = Math.min(m, r.ms.length - 1);
  const pinned = pins.includes(id);
  const info = infoOf(s.modules, r.mod);

  const pin = async () => {
    setBusy(true);
    try { setPins(await setPinned(id, !pinned, cleanLayout)); push('success', pinned ? 'Taken off your Dashboard.' : 'Pinned to your Dashboard.'); } catch (e) { push('error', (e as Error).message); } finally { setBusy(false); }
  };
  const get = async (what: 'totals' | 'records') => {
    setMenu(false); setBusy(true);
    try { const f = await reportsApi.export(ask!, what); download(f.filename, f.csv); push('success', `Downloaded ${f.filename}.`); } catch (e) { push('error', (e as Error).message); } finally { setBusy(false); }
  };
  const print = () => { setMenu(false); setTimeout(() => window.print(), 50); };

  return (
    <div className="sv-page rp-page rp-one" data-testid="report-page">
      <Link to="/reports" className="rp-back no-print"><ArrowLeft size={14} aria-hidden="true" /> Reports</Link>
      <div className="page-header">
        <div>
          <h1>{saved.name}</h1>
          {saved.desc && <p className="page-subtitle">{saved.desc}</p>}
        </div>
        <div className="page-actions">
          <button type="button" className="btn" disabled={busy} aria-pressed={pinned} onClick={pin} data-testid="report-pin">{pinned ? <PinOff size={16} /> : <Pin size={16} />}{pinned ? 'Take off Dashboard' : 'Pin to Dashboard'}</button>
          <span className="sv-pick" ref={menuRef}>
            <button type="button" className="btn" aria-haspopup="menu" aria-expanded={menu} disabled={busy || !res} onClick={() => setMenu(!menu)} data-testid="report-export"><Download size={16} />{info?.canExport ? 'Export' : 'Print'}<ChevronDown size={14} /></button>
            {menu && (
              <div className="sv-pop r" role="menu">
                {info?.canExport && <button type="button" role="menuitem" className="sv-it" onClick={() => get('totals')}><span className="t">The totals<small>What you see in the table, as CSV</small></span></button>}
                {info?.canExport && <button type="button" role="menuitem" className="sv-it" onClick={() => get('records')}><span className="t">The records behind them<small>{modName(r.mod)} your role may export, as CSV</small></span></button>}
                <button type="button" role="menuitem" className="sv-it" onClick={print}><span className="t">Print or save as PDF<small>Chart and table together</small></span></button>
              </div>
            )}
          </span>
          {canEdit(saved, me)
            ? <Link className="btn btn-primary" to={`/reports/${id}/edit`} data-testid="report-edit"><Pencil size={16} /> Edit</Link>
            : <Link className="btn btn-primary" to={`/reports/new?copy=${id}`} data-testid="report-copy"><Copy size={16} /> Copy and change</Link>}
        </div>
      </div>
      <div className="rp-print"><h1>{saved.name}</h1><p>{bankProfileSync()?.name ?? ''} · printed {niceDay(new Date().toISOString())} by {user?.name}</p></div>

      <div className="card rp-ctl no-print">
        <label>{periodLabel(r, fields)}
          <select className="input" value={period} onChange={(e) => setOver({ ...over, period: e.target.value as Period })} data-testid="report-period">{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label className="rp-tick"><input type="checkbox" checked={cmp} disabled={!canCompare(period)} onChange={(e) => setOver({ ...over, cmp: e.target.checked })} data-testid="report-compare" /> Compare with the period before</label>
        <span className="rp-sp" />
        {changed && <button type="button" className="btn btn-sm" onClick={() => setOver({})} data-testid="report-reset">Put back</button>}
        <div className="sv-seg" role="group" aria-label="Show as">
          {TYPES.map(([k, l]) => { const Icon = TYPE_ICONS[k]; const off = typeOff(r, k, fields); return <button key={k} type="button" aria-pressed={r.show === k} aria-label={l} title={off ? `${l}. ${off}` : l} disabled={!!off} onClick={() => setOver({ ...over, show: k })}><Icon size={16} aria-hidden="true" /></button>; })}
        </div>
      </div>

      <div className="rp-says">
        {r.conds.map((c, i) => <span className="rp-tag b" key={i}><Filter size={13} aria-hidden="true" />{condText(fields, c)}</span>)}
        <span className="rp-tag"><Eye size={13} aria-hidden="true" />Counts only records your role can open</span>
        {res?.range && <span className="rp-tag">{niceDay(res.range.a)} to {niceDay(res.range.b)}</span>}
        {res?.compared && <span className="rp-tag">{res.compared.b === res.range?.b ? 'Compared' : `Change compares ${niceDay(res.compared.a)} to ${niceDay(res.compared.b)}`} with {niceDay(res.compared.pa)} to {niceDay(res.compared.pb)}</span>}
      </div>

      {error && <div className="sv-probs bad" role="alert" data-testid="report-error">{error} <button type="button" className="btn-link" onClick={retry}>Try again</button></div>}
      {!res && !error && <p className="sv-hint">Working it out…</p>}
      {res && !error && (
        <div className={working ? 'rp-wait' : undefined} aria-busy={working}>
          <div className="card rp-figs"><Figures report={r} res={res} fields={fields} modules={s.modules} onPick={(row, col) => setAt({ row, col })} /></div>
          {r.show !== 'table' && (
            <div className="card rp-chart">
              <div className="rp-chart-h">
                <h2>{chartTitle(r, r.ms[fig], s.modules)}</h2>
                {r.ms.length > 1 && r.show !== 'donut' && <div className="sv-seg no-print" role="group" aria-label="Figure in the chart">{r.ms.map((x, i) => <button key={i} type="button" aria-pressed={fig === i} onClick={() => setM(i)}>{figureName(x, r, s.modules)}</button>)}</div>}
              </div>
              <ReportChart report={r} res={res} fields={fields} m={r.show === 'donut' ? 0 : fig} onPick={(row, col) => setAt({ row, col })} />
            </div>
          )}
          <ReportTable report={r} res={res} fields={fields} modules={s.modules} onPick={(row, col) => setAt({ row, col })} />
        </div>
      )}
      {at && res && <RecordsDrawer ask={ask!} report={r} res={res} fields={fields} at={at} onClose={() => setAt(null)} />}
    </div>
  );
}
