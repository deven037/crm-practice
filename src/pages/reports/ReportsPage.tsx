/** Reports: what is on this person's Dashboard, then every report they may open (design/v3/reports.html, screen 1). */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Copy, LayoutDashboard, Pencil, Pin, PinOff, Plus, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { cleanLayout } from '../dashboard/dashLogic';
import { Report, canEdit, infoOf, modName, shareText } from './reportLogic';
import { loadReports, pinnedIn, readLayout, reportsApi, setPinned, useReports } from './reportStore';
import { ReportPeek } from './ReportCard';

type Tab = 'all' | 'mine' | 'shared' | 'ready';

export function ReportsPage() {
  const { user } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const s = useReports();
  const [tab, setTab] = useState<Tab>('all');
  const [mod, setMod] = useState('');
  const [q, setQ] = useState('');
  const [pins, setPins] = useState<string[]>([]);
  const [doomed, setDoomed] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadReports(true);
    readLayout().then((c) => setPins(pinnedIn(c))).catch(() => undefined);
  }, []);

  const me = { id: user?.id ?? '', role: user?.role ?? 'viewer' };
  const lists: [Tab, string, Report[]][] = [
    ['all', 'All', s.reports],
    ['mine', 'Mine', s.reports.filter((r) => r.ownerId === me.id)],
    ['shared', me.role === 'admin' ? 'Other people’s' : 'Shared with me', s.reports.filter((r) => !r.ready && r.ownerId !== me.id)],
    ['ready', 'Ready-made', s.reports.filter((r) => r.ready)],
  ];
  const shown = (lists.find((l) => l[0] === tab)?.[2] ?? []).filter((r) => (!mod || r.mod === mod) && `${r.name} ${r.desc}`.toLowerCase().includes(q.trim().toLowerCase()));
  const pinned = pins.map((id) => s.reports.find((r) => r.id === id)).filter((r): r is Report => !!r);

  const pin = async (r: Report) => {
    const on = !pins.includes(r.id);
    setBusy(true);
    try { setPins(await setPinned(r.id, on, cleanLayout)); push('success', on ? `“${r.name}” is on your Dashboard.` : `“${r.name}” is off your Dashboard.`); } catch (e) { push('error', (e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!doomed) return;
    setBusy(true);
    try { await reportsApi.remove(doomed.id); setPins((p) => p.filter((x) => x !== doomed.id)); push('success', `Deleted “${doomed.name}”.`); setDoomed(null); } catch (e) { push('error', (e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="sv-page rp-page" data-testid="reports-page">
      <div className="page-header">
        <div>
          <h1>Reports</h1>
          <p className="page-subtitle">Live totals from the records your role lets you open.</p>
        </div>
        <div className="page-actions">
          <Link to="/reports/new" className="btn btn-primary" data-testid="reports-new"><Plus size={16} /> New report</Link>
        </div>
      </div>

      {pinned.length > 0 && (
        <section aria-label="On your Dashboard">
          <h2 className="rp-sech"><LayoutDashboard size={16} aria-hidden="true" /> On your Dashboard</h2>
          <div className="rp-pins">
            {pinned.map((r) => <button type="button" key={r.id} className="card rp-pin" onClick={() => navigate(`/reports/${r.id}`)} data-testid="reports-pin"><ReportPeek report={r} /></button>)}
          </div>
        </section>
      )}

      <div className="sv-vtabs">
        <div className="sv-seg" role="group" aria-label="Which reports">
          {lists.map(([k, name, rs]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{name} <small>{rs.length}</small></button>)}
        </div>
        <div className="rp-find">
          <select className="input" aria-label="Module" value={mod} onChange={(e) => setMod(e.target.value)}>
            <option value="">Every module</option>
            {s.modules.map((m) => <option key={m.key} value={m.key}>{modName(m.key)}</option>)}
          </select>
          <label className="sv-qs"><Search size={15} aria-hidden="true" /><input type="search" className="input" placeholder="Find a report" aria-label="Find a report" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        </div>
      </div>

      {!s.loaded && <p className="sv-hint">Loading reports…</p>}
      {s.failed && <div className="sv-probs bad">The reports could not be loaded. <button type="button" className="btn-link" onClick={() => loadReports(true)}>Try again</button></div>}

      {shown.length > 0 ? (
        <div className="sv-tw">
          <table className="sv-table sv-stack rp-lib" data-testid="reports-table">
            <thead><tr><th>Report</th><th>Records</th><th>Who sees it</th><th>Made by</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {shown.map((r) => {
                const link = infoOf(s.modules, r.mod)?.links.find((l) => l.key === r.link);
                const on = pins.includes(r.id);
                return (
                  <tr key={r.id} data-testid="reports-row">
                    <td data-l="Report" className="sv-vname"><Link to={`/reports/${r.id}`}>{r.name}</Link>{r.desc && <small>{r.desc}</small>}</td>
                    <td data-l="Records">{modName(r.mod)}{link ? ` with ${modName(link.module).toLowerCase()}` : ''}</td>
                    <td data-l="Who sees it">{shareText(r, me.id)}</td>
                    <td data-l="Made by">{r.ready ? 'Ready-made' : r.ownerId === me.id ? 'You' : r.ownerName}</td>
                    <td data-l="Actions">
                      <div className="sv-ra">
                        <button type="button" className={`icon-btn${on ? ' rp-on' : ''}`} aria-pressed={on} aria-label={`${on ? 'Take off' : 'Pin to'} Dashboard: ${r.name}`} title={on ? 'Take off Dashboard' : 'Pin to Dashboard'} disabled={busy} onClick={() => pin(r)}>{on ? <PinOff size={16} /> : <Pin size={16} />}</button>
                        {canEdit(r, me) && <Link className="icon-btn" aria-label={`Edit ${r.name}`} title="Edit" to={`/reports/${r.id}/edit`}><Pencil size={16} /></Link>}
                        <Link className="icon-btn" aria-label={`Copy ${r.name}`} title="Copy as a new report" to={`/reports/new?copy=${r.id}`}><Copy size={16} /></Link>
                        {canEdit(r, me) && <button type="button" className="icon-btn" aria-label={`Delete ${r.name}`} title="Delete" onClick={() => setDoomed(r)}><Trash2 size={16} /></button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : s.loaded && !s.failed && (
        <div className="sv-empty card">
          <b>{q || mod ? 'No report matches.' : tab === 'mine' ? 'You have no reports yet.' : tab === 'shared' ? 'Nobody has shared a report with you yet.' : 'No reports here.'}</b>
          {!q && tab === 'mine' && <Link to="/reports/new" className="btn btn-primary"><Plus size={16} /> New report</Link>}
        </div>
      )}

      {doomed && (
        <Modal title={`Delete “${doomed.name}”?`} onClose={() => setDoomed(null)} footer={<>
          <button type="button" className="btn" onClick={() => setDoomed(null)}>Keep it</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={remove} data-testid="reports-delete-confirm">Delete report</button>
        </>}>
          <p>{doomed.share.mode === 'me' ? 'It goes for good, and leaves the Dashboard if it is pinned.' : `Everyone it is shared with loses it (${shareText(doomed, me.id)}), and it leaves their Dashboards.`} Records are not touched.</p>
        </Modal>
      )}
    </div>
  );
}
