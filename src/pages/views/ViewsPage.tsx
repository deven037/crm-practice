/** Views: every saved view of a module in one place, with New view (design/v3/saved-views.html, screen 2). */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Copy, ExternalLink, EyeOff, Lock, Pencil, Plus, Search, Share2, Star, Trash2, User as UserIcon } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { getAllSync } from '../../data/store';
import { useToast } from '../../components/Toast';
import { Modal } from '../../components/Modal';
import type { RoleDef } from '../../types';
import { ago } from '../cards/cardLogic';
import { MODS, Me, SavedView, viewModules, ViewModule, condText, isViewModule, layoutsOf, logicWords, showName, viewFields } from './viewLogic';
import { loadViews, session, subscribe, viewState, viewsApi, viewsFor } from './viewStore';
import { canEdit, shareText } from './ViewBar';

type Tab = 'all' | 'mine' | 'shared' | 'std';

export function ViewsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { push } = useToast();
  const [params, setParams] = useSearchParams();
  const [, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [doomed, setDoomed] = useState<SavedView | null>(null);
  const [hiding, setHiding] = useState<{ v: SavedView; roles: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const off = subscribe(() => setTick((t) => t + 1)); loadViews(); return off; }, []);

  const mod: ViewModule = isViewModule(params.get('mod')) ? (params.get('mod') as ViewModule) : 'leads';
  const m = MODS[mod];
  const s = viewState();
  const me: Me = { id: user?.id ?? '', role: user?.role ?? 'viewer', roleId: user?.roleId, branchId: user?.branchId ?? null };
  const admin = me.role === 'admin';
  const all = viewsFor(mod, me, s);
  const fields = viewFields(mod);
  const roles = getAllSync<RoleDef>('roleDefs');
  const hasLayouts = layoutsOf(mod).length > 0;
  const lists: [Tab, string, SavedView[]][] = [
    ['all', 'All', all],
    ['mine', 'Mine', all.filter((v) => !v.std && v.ownerId === me.id)],
    ['shared', admin ? 'Other people’s' : 'Shared with me', all.filter((v) => !v.std && v.ownerId !== me.id)],
    ['std', 'Standard', all.filter((v) => v.std)],
  ];
  const shown = (lists.find((l) => l[0] === tab)?.[2] ?? all).filter((v) => !q.trim() || `${v.name} ${v.desc}`.toLowerCase().includes(q.trim().toLowerCase()));

  const open = (v: SavedView) => { session.last[mod] = v.id; delete session.drafts[mod]; viewsApi.used(v.id); navigate(m.path); };
  const remove = async () => {
    if (!doomed) return;
    setBusy(true);
    try { await viewsApi.remove(doomed.id); push('success', `Deleted “${doomed.name}”.`); setDoomed(null); } catch (e) { push('error', (e as Error).message); } finally { setBusy(false); }
  };
  const hide = async () => {
    if (!hiding) return;
    setBusy(true);
    try { await viewsApi.hideStandard(hiding.v.id, hiding.roles); push('success', hiding.roles.length ? `“${hiding.v.name}” is hidden from ${hiding.roles.length} role${hiding.roles.length > 1 ? 's' : ''}.` : `Everyone sees “${hiding.v.name}” again.`); setHiding(null); } catch (e) { push('error', (e as Error).message); } finally { setBusy(false); }
  };
  const hiddenFor = (v: SavedView) => (s.stdHidden[v.id] ?? []).map((id) => roles.find((r) => r.id === id)?.name ?? 'Removed role');

  return (
    <div className="sv-page" data-testid="views-page">
      <div className="page-header">
        <div>
          <h1>Views</h1>
          <p className="page-subtitle">Saved ways to look at each list. People only ever see the records their role lets them open.</p>
        </div>
        <div className="page-actions">
          <Link to={`/views/new?mod=${mod}`} className="btn btn-primary" data-testid="views-new"><Plus size={16} /> New view</Link>
        </div>
      </div>

      <div className="sv-tabs" role="tablist" aria-label="Module">
        {viewModules().map((k) => (
          <button key={k} type="button" role="tab" aria-selected={k === mod} className="sv-tab" onClick={() => { setParams({ mod: k }); setTab('all'); }}>{MODS[k].name}</button>
        ))}
      </div>

      <div className="sv-vtabs">
        <div className="sv-seg" role="group" aria-label="Which views">
          {lists.map(([k, name, vs]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{name} <small>{vs.length}</small></button>)}
        </div>
        <label className="sv-qs"><Search size={15} aria-hidden="true" /><input type="search" className="input" placeholder={`Find a ${m.name.toLowerCase()} view`} aria-label="Find a view" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>

      {!s.loaded ? <p className="sv-hint">Loading views…</p> : s.failed ? <p className="sv-hint">Your saved views could not be loaded. The standard views still work. <button type="button" className="btn-link" onClick={() => loadViews(true)}>Try again</button></p> : null}

      {shown.length ? (
        <div className="sv-tw">
          <table className="sv-table sv-stack sv-vt" data-testid="views-table">
            <thead><tr><th>View</th><th>Shows</th><th>Conditions</th><th>Shared with</th><th>Last used</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {shown.map((v) => {
                const ed = canEdit(v, me);
                const used = s.prefs.used[v.id];
                const hid = v.std ? hiddenFor(v) : [];
                return (
                  <tr key={v.id} data-testid="views-row">
                    <td data-l="View" className="sv-vname">
                      <b>{v.std ? <Lock size={14} /> : v.ownerId === me.id ? <UserIcon size={14} /> : <Share2 size={14} />}{v.name}{s.prefs.defaults[mod] === v.id && <Star size={14} className="sv-star" aria-label="Your default" />}</b>
                      {v.desc && <small>{v.desc}</small>}
                      {hid.length > 0 && <small className="sv-warn-t">Hidden from {hid.join(', ')}</small>}
                    </td>
                    <td data-l="Shows">{hasLayouts ? `${v.layouts.length ? v.layouts.join(', ') : 'All layouts'} · ` : ''}{showName(v)}</td>
                    <td data-l="Conditions">
                      {v.conds.length ? <ol className="sv-cl">{v.conds.map((c, i) => <li key={i}><i>{i + 1}</i>{condText(fields, c)}</li>)}</ol> : <span className="sv-hint">None</span>}
                      {v.conds.length > 1 && <small className="sv-hint">{logicWords(v)}</small>}
                    </td>
                    <td data-l="Shared with">{shareText(v, me.id)}{!v.std && v.ownerId !== me.id && <small className="sv-hint" style={{ display: 'block' }}>by {v.ownerName}</small>}{v.share.isDefault && v.share.mode !== 'me' && <small className="sv-hint" style={{ display: 'block' }}>Opens first for them</small>}</td>
                    <td data-l="Last used">{used ? ago(used) : 'Not yet'}</td>
                    <td data-l="Actions">
                      <div className="sv-ra">
                        <button type="button" className="icon-btn" aria-label={`Open ${v.name}`} title="Open" onClick={() => open(v)}><ExternalLink size={16} /></button>
                        {ed && <Link className="icon-btn" aria-label={`Edit ${v.name}`} title="Edit" to={`/views/${v.id}/edit`}><Pencil size={16} /></Link>}
                        <Link className="icon-btn" aria-label={`Copy ${v.name}`} title="Copy as a new view" to={`/views/new?mod=${mod}&copy=${v.id}`}><Copy size={16} /></Link>
                        {v.std && admin && <button type="button" className="icon-btn" aria-label={`Hide ${v.name} from roles`} title="Hide from roles" onClick={() => setHiding({ v, roles: s.stdHidden[v.id] ?? [] })}><EyeOff size={16} /></button>}
                        {ed && <button type="button" className="icon-btn" aria-label={`Delete ${v.name}`} title="Delete" onClick={() => setDoomed(v)}><Trash2 size={16} /></button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="sv-empty card">
          <b>{q ? 'No view is called that.' : tab === 'mine' ? `You have no ${m.name.toLowerCase()} views yet.` : tab === 'shared' ? 'Nobody has shared a view with you here yet.' : 'No views here.'}</b>
          {tab === 'mine' && <Link to={`/views/new?mod=${mod}`} className="btn btn-primary"><Plus size={16} /> New view</Link>}
        </div>
      )}

      {doomed && (
        <Modal title={`Delete “${doomed.name}”?`} onClose={() => setDoomed(null)} footer={<>
          <button type="button" className="btn" onClick={() => setDoomed(null)}>Keep it</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={remove} data-testid="views-delete-confirm">Delete view</button>
        </>}>
          <p>{doomed.share.mode === 'me' ? 'It goes for good.' : `Everyone it is shared with loses it (${shareText(doomed, me.id)}).`} People who opened {m.name} on it go back to the standard view. Records are not touched.</p>
        </Modal>
      )}
      {hiding && (
        <Modal title={`Hide “${hiding.v.name}” from roles`} onClose={() => setHiding(null)} footer={<>
          <button type="button" className="btn" onClick={() => setHiding(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={hide}>Save</button>
        </>}>
          <p className="sv-hint" style={{ marginBottom: 10 }}>People with these roles no longer see this standard view. Every role keeps at least one standard view in {m.name}.</p>
          <div className="sv-chips" role="group" aria-label="Roles">
            {roles.filter((r) => r.id !== 'role-admin').map((r) => {
              const on = hiding.roles.includes(r.id);
              return <button key={r.id} type="button" className="sv-chip" aria-pressed={on} onClick={() => setHiding({ ...hiding, roles: on ? hiding.roles.filter((x) => x !== r.id) : [...hiding.roles, r.id] })}>{r.name}</button>;
            })}
          </div>
        </Modal>
      )}
    </div>
  );
}
