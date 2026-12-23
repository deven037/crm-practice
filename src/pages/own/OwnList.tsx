/** The page of a module the bank made, with what Leads, Deals and Tickets have: ToolBox, views, figures, board, list and bulk changes. */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Columns3, List as ListIcon, Plus, Search } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { iCan, myLevel } from '../../auth/myAccess';
import { ExportButton } from '../../components/ExportButton';
import { LayoutPickerPanel } from '../../components/LayoutPickerPanel';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ToolBoxMenu } from '../../components/ToolBoxMenu';
import { bulkMessage, getAll, getAllSync, removeEach } from '../../data/store';
import { apiFetch } from '../../data/apiFetch';
import { type OwnModule, ownPath, stuckDays } from '../../ownModule';
import type { CustomFieldModule, User } from '../../types';
import { ownToolboxLinks } from '../setup/toolboxLinks';
import { useSavedView } from '../views/useSavedView';
import { ViewTable } from '../views/ViewBody';
import type { Rec, ViewModule } from '../views/viewLogic';
import { OwnBoard, OwnCrest, keep, useMove, useWaiting } from './ownBits';
import { type OwnRecord, branchText, failure, isOpen, mayOn, plural, queueName, quickFilter, sameMonth, sumField, sumText } from './ownLogic';

export function OwnList({ m }: { m: OwnModule }) {
  const { user } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const mod = m.id as ViewModule;
  const [rows, setRows] = useState<OwnRecord[]>(() => getAllSync<OwnRecord>(m.id));
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState('');
  const [stage, setStage] = useState('');
  const [lay, setLay] = useState<'board' | 'list'>('board');
  const [ticked, setTicked] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const fresh = () => setRows([...getAllSync<OwnRecord>(m.id)]);
  const load = () => {
    setState('loading');
    getAll<OwnRecord>(m.id).then((r) => { setRows([...r]); setState('ready'); }, () => setState('failed'));
  };
  useEffect(load, [m.id]);
  const waiting = useWaiting(m.id);
  const waits = useMemo(() => new Set(waiting.rows.map((a) => a.recordId)), [waiting.rows]);
  const mover = useMove(m, () => { fresh(); waiting.reload(); setTicked([]); });
  const canMove = (r: OwnRecord) => mayOn(user, m, r, 'edit') && !waits.has(r.id);
  const nameOf = (r: Rec) => String(r.name);
  const select = m.cfg.bulk ? { ids: ticked, onChange: setTicked, nameOf } : undefined;
  const board = (list: OwnRecord[]) => (list.length ? <OwnBoard m={m} rows={list} waiting={waits} canMove={canMove} onMove={(r, s) => mover.move([r], s)} /> : empty);

  const open = m.stages.length > 0 && m.cfg.modes.board;
  const many = m.name.toLowerCase(), one = m.one.toLowerCase();
  const canMake = iCan(user, m.id, 'create');
  const empty = (
    <div className="pq-card-box pq-empty own-empty" data-testid="own-empty">
      <OwnCrest m={m} big />
      <b>{rows.length ? 'Nothing matches.' : `No ${many} yet`}</b>
      {rows.length ? 'Change the search or the filter to see more.' : !canMake ? 'You will see them here when someone adds one.' : user?.role === 'admin' ? 'Add the first one, or bring them in from a file in Setup › Import.' : 'Add the first one.'}
      {!rows.length && canMake && <button type="button" className="btn btn-primary contacts-primary" onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> New {one}</button>}
      {rows.length > 0 && (q || owner || stage) && <button type="button" className="btn" onClick={() => { setQ(''); setOwner(''); setStage(''); }}>Clear filters</button>}
    </div>
  );
  const sv = useSavedView(mod, rows, { select, board: (list) => board(list as unknown as OwnRecord[]) });
  const shown = sv.body ? sv.rows : quickFilter(m, sv.rows, q, owner, stage);
  const picked = rows.filter((r) => ticked.includes(r.id));
  const total = sumField(m);
  const stuck = shown.filter((r) => stuckDays(m, r)).length;
  const owners = [...new Set(rows.map((r) => r.ownerId))];
  const users = getAllSync<User>('users');
  const level = myLevel(user, m.id, 'view');

  const giveTo = async (id: string) => {
    setBusy(true);
    const said = new Set<string>();
    let n = 0;
    for (const r of picked) {
      try { keep(await apiFetch<OwnRecord>(`/${m.id}/${r.id}`, { method: 'PUT', body: JSON.stringify({ ownerId: id === '~team' ? null : id }) })); n += 1; } catch (e) { said.add(`${r.name}: ${failure(e, 'the owner could not be changed.')[1]}`); }
    }
    setBusy(false);
    fresh();
    setTicked([]);
    if (n) push('success', `${plural(m, n)} now with ${id === '~team' ? queueName(m) : users.find((u) => u.id === id)?.name ?? 'their new owner'}.`);
    if (said.size) push('error', [...said].slice(0, 3).join(' '));
  };
  const remove = async () => {
    setBusy(true);
    const result = await removeEach(m.id, picked.map((r) => r.id), 'DELETE');
    setBusy(false);
    setDeleting(false);
    setTicked([]);
    fresh();
    const { tone, text } = bulkMessage(result, 'moved to the Recycle bin', one, (id) => picked.find((r) => r.id === id)?.name ?? id);
    push(tone, text);
  };

  const bulk = m.cfg.bulk && picked.length > 0 && (
    <div className="own-bulk" data-testid="own-bulk">
      <b>{picked.length} selected</b>
      {iCan(user, m.id, 'edit') && m.cfg.owner !== 'none' && (
        <select className="input" aria-label="Change owner" value="" disabled={busy} onChange={(e) => e.target.value && giveTo(e.target.value)} data-testid="own-bulk-owner">
          <option value="">Change owner…</option>
          {m.cfg.owner === 'team' && <option value="~team">{queueName(m)}</option>}
          {users.filter((u) => u.active !== false).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      )}
      {iCan(user, m.id, 'edit') && m.stages.length > 0 && (
        <select className="input" aria-label="Change stage" value="" disabled={mover.busy} onChange={(e) => e.target.value && mover.move(picked, e.target.value)} data-testid="own-bulk-stage">
          <option value="">Change stage…</option>
          {m.stages.map((s) => <option key={s.name}>{s.name}</option>)}
        </select>
      )}
      {m.cfg.export && <ExportButton module={m.id as CustomFieldModule} ids={picked.map((r) => r.id)} />}
      {iCan(user, m.id, 'delete') && <button type="button" className="btn danger" disabled={busy} onClick={() => setDeleting(true)} data-testid="own-bulk-delete">Delete</button>}
      <button type="button" className="btn btn-ghost" onClick={() => setTicked([])}>Clear</button>
    </div>
  );

  return (
    <div className="pq3 own3" data-testid="own-list-page">
      <div className="page-header">
        <div>
          <h1>{m.name}</h1>
          <p className="pq-sub">{level === 'own' ? 'Your own' : level === 'branch' ? `Everyone’s in ${branchText(user?.branchId) || 'your branch'}` : 'Every branch'}</p>
        </div>
        <div className="page-actions">
          <ToolBoxMenu links={ownToolboxLinks(m.id)} />
          {m.cfg.export && <ExportButton module={m.id as CustomFieldModule} ids={shown.map((r) => r.id)} />}
          {canMake && (
            <button type="button" className="btn btn-primary contacts-primary" data-testid="own-new" onClick={() => (sv.newLayout ? navigate(`${ownPath(m.id)}/new?layout=${sv.newLayout}`) : setAdding(true))}>
              <Plus size={16} aria-hidden="true" /> New {one}
            </button>
          )}
        </div>
      </div>

      {sv.bar}
      {state === 'failed' ? <div className="banner banner-error" role="alert">{m.name} couldn’t load. Check your connection and try again. <button type="button" className="btn btn-small" onClick={load}>Retry</button></div>
        : state === 'loading' && !rows.length ? <div className="pq-card-box pq-empty" aria-busy="true">Loading {many}…</div>
          : sv.body ? <>{bulk}{sv.rows.length ? sv.body : empty}</> : (
            <>
              {m.cfg.figures && (
                <div className="own-figs" data-testid="own-figures">
                  {total && <span><b>{sumText(total, shown)}</b> {total.label.toLowerCase()}</span>}
                  <span><b>{shown.length}</b> {(shown.length === 1 ? m.one : m.name).toLowerCase()}</span>
                  {m.stages.length > 0 && <span><b>{shown.filter((r) => isOpen(m, r)).length}</b> still open</span>}
                  <span><b>{shown.filter((r) => sameMonth(r.createdAt)).length}</b> added this month</span>
                  {stuck > 0 && <span className="stk"><b>{stuck}</b> stuck</span>}
                </div>
              )}
              <div className="pq-tools">
                <div className="contact-find pq-search">
                  <Search size={17} aria-hidden="true" />
                  <input type="search" className="input search-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${many}`} aria-label={`Search ${many}`} data-testid="own-search" />
                </div>
                {m.cfg.owner !== 'none' && (
                  <select className="input own-sel" aria-label="Owner" value={owner} onChange={(e) => setOwner(e.target.value)} data-testid="own-owner-filter">
                    <option value="">Any owner</option>
                    {owners.map((id) => <option key={id ?? '~none'} value={id ?? '~none'}>{id ? users.find((u) => u.id === id)?.name ?? 'Someone else' : m.cfg.owner === 'team' ? queueName(m) : 'Nobody'}</option>)}
                  </select>
                )}
                {m.stages.length > 0 && (
                  <select className="input own-sel" aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value)} data-testid="own-stage-filter">
                    <option value="">Any stage</option>
                    {m.stages.map((s) => <option key={s.name}>{s.name}</option>)}
                  </select>
                )}
                <span className="pq-spacer" />
                {open && (
                  <div className="tk-seg" role="group" aria-label="Show as">
                    <button type="button" aria-pressed={lay === 'board'} onClick={() => setLay('board')}><Columns3 size={14} aria-hidden="true" /> Board</button>
                    <button type="button" aria-pressed={lay === 'list'} onClick={() => setLay('list')} data-testid="own-as-list"><ListIcon size={14} aria-hidden="true" /> List</button>
                  </div>
                )}
              </div>
              {bulk}
              {!shown.length ? empty : open && lay === 'board' ? (
                <>
                  <p className="own-hint">Drag a card to another stage. On a phone or with the keyboard, open the {one} to move it.</p>
                  {board(shown)}
                </>
              ) : <ViewTable view={sv.view} fields={sv.fields} rows={shown as unknown as Rec[]} onSort={sv.onSort} select={select} />}
            </>
          )}

      {mover.dialog}
      {adding && <LayoutPickerPanel module={m.id as CustomFieldModule} basePath={ownPath(m.id)} onClose={() => setAdding(false)} />}
      {deleting && (
        <Modal title={`Delete ${plural(m, picked.length)}?`} onClose={() => setDeleting(false)} footer={<>
          <button type="button" className="btn" onClick={() => setDeleting(false)}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={remove} data-testid="own-bulk-delete-yes">Delete</button>
        </>}>
          <p>They go to the Recycle bin, where an admin can restore them for 30 days. Records that link to them lose the link until then.</p>
        </Modal>
      )}
    </div>
  );
}
