/** One record of a module the bank made: header, stage path, figures, next step, linked records, tasks, notes, documents and history. */
import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, ChevronLeft, ChevronRight, Flag, Pencil, Trash2, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { DeleteImpactNote } from '../../components/DeleteImpactNote';
import { historyOf, LayoutRecordPages, layoutOf } from '../../components/LayoutRecordPages';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ApiError, apiFetch } from '../../data/apiFetch';
import { getAll, getAllSync, getById, newId, removeMany, upsert } from '../../data/store';
import { useRecentlyViewed } from '../../hooks/useRecentlyViewed';
import { oneTitle } from '../../modules';
import { type OwnModule, ownPath, stageOf, stuckDays } from '../../ownModule';
import type { Activity, CustomFieldModule, DeleteImpact, LinkedModule, RecordType, TaskItem } from '../../types';
import { classNames, formatDate } from '../../utils';
import { DocumentsCard } from '../documents/DocumentsCard';
import type { DocModule } from '../documents/docLogic';
import { NotesCard } from '../notes/NotesCard';
import type { NoteModule } from '../notes/noteLogic';
import { LinkedOwn } from './LinkedOwn';
import { hue, keep, OwnCrest, StagePill, useMove, useWaiting } from './ownBits';
import { OwnGone } from './OwnForm';
import { type OwnRecord, branchText, defsOf, failure, isManager, linksOf, mayOn, ownerText, stageColor, textOf } from './ownLogic';

const Box = ({ title, note, children, testId }: { title: string; note?: string; children: ReactNode; testId?: string }) => (
  <section className="pq-card-box pq-box" data-testid={testId} aria-label={title}>
    <div className="pq-box-h"><h2>{title}</h2>{note && <span className="pq-muted">{note}</span>}</div>
    {children}
  </section>
);

export function OwnRecordView({ m, id }: { m: OwnModule; id: string }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { push } = useToast();
  const { recordView, removeViews } = useRecentlyViewed();
  const [r, setR] = useState<OwnRecord | null>(() => getAllSync<OwnRecord>(m.id).find((x) => x.id === id) ?? null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [acts, setActs] = useState<Activity[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [task, setTask] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [impact, setImpact] = useState<DeleteImpact | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const mod = m.id as CustomFieldModule;
  const base = ownPath(m.id);
  const one = m.one.toLowerCase();

  const loadAround = () => {
    if (!m.cfg.tasks) return;
    const mine = (x: { recordModule?: string | null; recordId?: string | null }) => x.recordModule === m.id && x.recordId === id;
    getAll<TaskItem>('tasks').then((t) => setTasks(t.filter(mine)), () => undefined);
    getAll<Activity>('activities').then((a) => setActs(a.filter(mine).sort((x, y) => y.when.localeCompare(x.when))), () => undefined);
  };
  useEffect(() => {
    let live = true;
    setR(getAllSync<OwnRecord>(m.id).find((x) => x.id === id) ?? null);
    setState('loading');
    setNext(null);
    getById<OwnRecord>(m.id, id, true).then((x) => {
      if (!live) return;
      setR(x ? { ...x } : null);
      setState(x ? 'ready' : 'missing');
      if (x) recordView({ module: m.id, id, label: x.name, link: `${base}/${id}`, meta: x.stage ? { Stage: x.stage } : {} });
    }, (e) => {
      if (!live) return;
      const gone = e instanceof ApiError && (e.status === 404 || e.status === 403);
      if (gone) removeViews([id]);
      setState(gone ? 'missing' : 'failed');
    });
    loadAround();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.id, id]);
  const waiting = useWaiting(m.id);
  const mover = useMove(m, (saved) => { if (saved[0]) setR(saved[0]); waiting.reload(); loadAround(); });

  if (state === 'missing') return <OwnGone text={`This ${one} is not here, or your role does not open it.`} to={base} label={`Back to ${m.name.toLowerCase()}`} />;
  if (state === 'failed' && !r) return <div className="banner banner-error" role="alert">This {one} couldn’t load. Check your connection and reload the page.</div>;
  if (!r) return <div className="page-load" aria-busy="true">Loading…</div>;

  const wait = waiting.rows.find((a) => a.recordId === r.id);
  const ed = mayOn(user, m, r, 'edit');
  const all = getAllSync<OwnRecord>(m.id);
  const at = all.findIndex((x) => x.id === r.id);
  const st = stageOf(m, r.stage);
  const opens = m.stages.filter((s) => s.kind === 'open');
  const ends = m.stages.filter((s) => s.kind !== 'open' && (s.who !== 'managers' || isManager(user)));
  const here = opens.findIndex((s) => s.name === r.stage);
  const place = (name: string) => m.stages.findIndex((s) => s.name === name);
  const links = linksOf(m, r);
  const defs = defsOf(m.id);
  const byKey = (keys: string[]) => keys.map((k) => defs.find((d) => d.key === k)).filter((d) => d && textOf(d, r) !== '') as typeof defs;
  const figures = m.cfg.top.length ? byKey(m.cfg.top) : defs.filter((d) => ['currency', 'number', 'date'].includes(d.type) && textOf(d, r)).slice(0, 3);
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(r.createdAt)) / 86_400_000));
  const stuck = stuckDays(m, r);
  const type = getAllSync<RecordType>('recordTypes').find((t) => t.id === r.recordTypeId)?.name;
  const move = (stage: string) => mover.move([r], stage);
  const shut = !ed || mover.busy || !!wait;

  const put = async (patch: Partial<OwnRecord>, ok: string) => {
    setBusy(true);
    try {
      const saved = await apiFetch<OwnRecord>(`/${m.id}/${r.id}`, { method: 'PUT', body: JSON.stringify(patch) });
      keep(saved);
      setR(saved);
      push('success', ok);
      return true;
    } catch (e) { push(...failure(e, 'The change couldn’t be saved. Try again.')); return false; } finally { setBusy(false); }
  };
  const take = async () => {
    setBusy(true);
    try {
      const saved = await apiFetch<OwnRecord>(`/${m.id}/${r.id}/take`, { method: 'POST' });
      keep(saved);
      setR(saved);
      push('success', `${saved.name} is yours now.`);
    } catch (e) { push(...failure(e, 'It couldn’t be taken. Try again.')); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await removeMany(m.id, [r.id], 'DELETE');
      removeViews([r.id]);
      push('success', `${r.name} is in the Recycle bin.`);
      navigate(base);
    } catch (e) { push(...failure(e, `The ${one} couldn’t be deleted. Try again.`)); setBusy(false); setDeleting(false); waiting.reload(); }
  };
  const decide = async (yes: boolean) => {
    if (!wait) return;
    setBusy(true);
    try {
      await apiFetch(`/approvals/${wait.id}/${yes ? 'approve' : 'reject'}`, { method: 'POST', body: JSON.stringify({ note }) });
      const fresh = await getById<OwnRecord>(m.id, r.id);
      if (fresh) setR({ ...fresh });
      else navigate(base);
      setNote('');
      push('success', yes ? 'Approved.' : 'Rejected.');
    } catch (e) { push(...failure(e, 'The decision couldn’t be saved. Try again.')); } finally { setBusy(false); waiting.reload(); }
  };
  const addTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!task.trim()) return;
    setBusy(true);
    try {
      const due = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      const saved = await upsert<TaskItem>('tasks', { id: newId('task'), title: task.trim(), dueDate: due, priority: 'Medium', completed: false, order: 0, ownerId: user?.id, recordModule: m.id as LinkedModule, recordId: r.id } as TaskItem);
      setTasks([...tasks, saved]);
      setTask('');
    } catch (x) { push(...failure(x, 'The task couldn’t be added. Try again.')); } finally { setBusy(false); }
  };
  const tick = async (t: TaskItem) => {
    try { const saved = await upsert<TaskItem>('tasks', { ...t, completed: !t.completed }); setTasks((l) => l.map((x) => (x.id === t.id ? saved : x))); } catch (x) { push(...failure(x, 'The task couldn’t be changed. Try again.')); }
  };

  const step = (d: number, label: string) => {
    const x = at < 0 ? undefined : all[at + d];
    return x ? <Link to={`${base}/${x.id}`} className="btn pq-sq" aria-label={label} title={x.name}>{d < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}</Link> : null;
  };

  const path = m.stages.length > 0 && (
    <section className="pq-card-box own-pathc" aria-label="Stage" data-testid="own-path">
      {!st || st.kind === 'open' ? (
        <>
          <div className="own-path" style={hue(m.color)}>
            {opens.map((s, i) => (
              <button key={s.name} type="button" className={classNames(i === here && 'now', i < here && 'done')} aria-current={i === here ? 'step' : undefined}
                disabled={shut || i === here || (!m.cfg.back && i < here) || (s.who === 'managers' && !isManager(user))} onClick={() => move(s.name)} data-testid={`own-stage-${s.name}`}>
                {i < here && <Check size={13} aria-hidden="true" />}{s.name}
              </button>
            ))}
          </div>
          {ed && ends.length > 0 && <div className="own-ends">{ends.map((s) => (
            <button key={s.name} type="button" className={classNames('btn', s.kind === 'good' ? 'own-good' : 'own-bad')} disabled={shut} onClick={() => move(s.name)} data-testid={`own-stage-${s.name}`}>
              {s.kind === 'good' ? <Check size={15} aria-hidden="true" /> : <X size={15} aria-hidden="true" />}{s.name}
            </button>
          ))}</div>}
        </>
      ) : (
        <div className="own-out" style={hue(stageColor(m, st.name))}>
          {st.kind === 'good' ? <Check size={17} aria-hidden="true" /> : <X size={17} aria-hidden="true" />}
          <span><b>{st.name}</b> since {formatDate(r.stageAt ?? r.createdAt)}{r.stageHistory?.[r.stageHistory.length - 1]?.reason ? `: ${r.stageHistory[r.stageHistory.length - 1].reason}` : ''}</span>
          {ed && <div className="own-ends">
            {ends.filter((s) => s.name !== st.name && (m.cfg.back || place(s.name) > place(st.name))).map((s) => <button key={s.name} type="button" className="btn" disabled={shut} onClick={() => move(s.name)}>{s.name}</button>)}
            {m.cfg.back && opens.length > 0 && <button type="button" className="btn" disabled={shut} onClick={() => move(opens[opens.length - 1].name)} data-testid="own-reopen">Reopen</button>}
          </div>}
        </div>
      )}
    </section>
  );
  const history = historyOf(mod, r);

  return (
    <div className="pq3 own3" data-testid="own-record-page">
      <Link to={base} className="contact-back"><ChevronLeft size={16} aria-hidden="true" /> {m.name}</Link>
      <section className="pq-card-box own-hero" style={hue(st ? stageColor(m, r.stage) : m.color)}>
        <OwnCrest m={m} big />
        <div className="own-ht">
          <h1>{r.name}</h1>
          <p>
            <StagePill m={m} stage={r.stage} />
            {links[0] && <Link className="link" to={links[0].to}>{links[0].name}</Link>}
            {byKey(m.cfg.under).map((d) => <span key={d.key}>{d.label}: <b>{textOf(d, r)}</b></span>)}
            {(m.cfg.owner !== 'none' || m.cfg.branch) && <span>{[m.cfg.owner !== 'none' && ownerText(m, r), m.cfg.branch && branchText(r.branchId)].filter(Boolean).join(', ')}</span>}
            {type && <span>{type}</span>}
          </p>
        </div>
        <div className="own-ha">
          {step(-1, `Previous ${one}`)}{step(1, `Next ${one}`)}
          {m.cfg.owner === 'team' && !r.ownerId && ed && <button type="button" className="btn btn-primary contacts-primary" disabled={busy} onClick={take} data-testid="own-take">Take it</button>}
          {ed && <Link to={`${base}/${r.id}/edit`} className="btn" data-testid="own-edit"><Pencil size={14} aria-hidden="true" /> Edit</Link>}
          {mayOn(user, m, r, 'delete') && <button type="button" className="btn danger" onClick={() => { setTyped(''); setImpact(null); setDeleting(true); }} data-testid="own-delete"><Trash2 size={14} aria-hidden="true" /> Delete</button>}
        </div>
      </section>

      <LayoutRecordPages module={mod} record={r} layout={layoutOf(mod, r.layoutName)} user={user} linked={false} slots={{ stage: () => path || null }}>
        {wait && (
          <div className="own-note" role="status" data-testid="own-waiting">
            <span><b>Waiting for approval</b> {wait.action === 'delete' ? 'to be deleted' : `to move to ${wait.to}`}. Asked by {wait.requestedBy}.</span>
            {(wait as { canDecide?: boolean }).canDecide && <>
              <input className="input" aria-label="Note for the person who asked" placeholder="A note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => decide(false)}>Reject</button>
              <button type="button" className="btn btn-small btn-primary" disabled={busy} onClick={() => decide(true)}>Approve</button>
            </>}
          </div>
        )}
        {stuck > 0 && <div className="own-note" data-testid="own-stuck"><span><b>{stuck} days in {r.stage}.</b> Your bank expects no more than {m.cfg.warn}.</span></div>}
        {path}
        <div className="pq-card-box own-tiles">
          {figures.map((d) => <div key={d.key}><b>{textOf(d, r)}</b><small>{d.label}</small></div>)}
          <div><b>{days} {days === 1 ? 'day' : 'days'}</b><small>Since it was added</small></div>
        </div>
        <div className="pq-cols">
          <div className="pq-stack">
            {m.cfg.next && (
              <Box title="Next step" testId="own-next-card">
                {next !== null ? (
                  <form className="own-row" onSubmit={async (e) => { e.preventDefault(); if (await put({ nextStep: next }, 'Next step saved.')) setNext(null); }}>
                    <input className="input" aria-label="Next step" value={next} maxLength={500} autoFocus onChange={(e) => setNext(e.target.value)} />
                    <button type="submit" className="btn btn-primary" disabled={busy}>Save</button>
                    <button type="button" className="btn" onClick={() => setNext(null)}>Cancel</button>
                  </form>
                ) : (
                  <>
                    {r.nextStep ? <p className="own-nx"><Flag size={16} aria-hidden="true" />{r.nextStep}</p> : <p className="pq-muted">No next step yet.</p>}
                    {ed && <button type="button" className="btn" onClick={() => setNext(r.nextStep ?? '')} data-testid="own-next-edit"><Pencil size={14} aria-hidden="true" /> {r.nextStep ? 'Change next step' : 'Add next step'}</button>}
                  </>
                )}
              </Box>
            )}
            <Box title="History" note={`${history.length} ${history.length === 1 ? 'event' : 'events'}`} testId="own-history">
              <ol className="own-hs">{history.slice(0, 8).map((h, i) => <li key={i}><b>{h.text}</b><small>{[h.at && formatDate(h.at), h.by].filter(Boolean).join(', ')}</small></li>)}</ol>
              {history.length > 8 && <p className="pq-muted">The History page has the rest, and every field change.</p>}
            </Box>
            {m.cfg.notes && <NotesCard module={m.id as NoteModule} recordId={r.id} recordName={r.name} />}
            {m.cfg.docs && <DocumentsCard module={m.id as DocModule} recordId={r.id} />}
          </div>
          <div className="pq-stack">
            {links.map((l) => (
              <Box key={l.def.key} title={l.def.label}>
                <Link to={l.to} className="own-lk"><span><b>{l.name}</b><small>{oneTitle(l.def.target ?? '')}</small></span><span className="btn btn-small">Open</span></Link>
              </Box>
            ))}
            <LinkedOwn module={m.id} record={r} />
            <Box title="Details" testId="own-details">
              <dl className="pq-kv">
                {defs.filter((d) => !(d.type === 'lookup' && d.target !== 'users')).map((d) => <div key={d.key}><dt>{d.label}</dt><dd>{textOf(d, r) || '—'}</dd></div>)}
                {m.cfg.owner !== 'none' && <div><dt>Owner</dt><dd>{ownerText(m, r)}</dd></div>}
                {m.cfg.branch && <div><dt>Branch</dt><dd>{branchText(r.branchId) || '—'}</dd></div>}
                <div><dt>Created</dt><dd>{formatDate(r.createdAt)}</dd></div>
                <div><dt>Page layout</dt><dd>{r.layoutName ?? 'Standard'}</dd></div>
              </dl>
            </Box>
            {m.cfg.tasks && (
              <Box title="Tasks and activity" testId="own-tasks">
                {tasks.map((t) => (
                  <label key={t.id} className={classNames('own-tk', t.completed && 'dn')}>
                    <input type="checkbox" checked={t.completed} disabled={!ed} onChange={() => tick(t)} /><span>{t.title}<small>{t.completed ? 'Done' : `Due ${formatDate(t.dueDate)}`}</small></span>
                  </label>
                ))}
                {!tasks.length && <p className="pq-muted">Nothing to do yet.</p>}
                {ed && <>
                  <form className="own-row" onSubmit={addTask}>
                    <input className="input" aria-label="Add a task" placeholder="Add a task" value={task} maxLength={200} onChange={(e) => setTask(e.target.value)} data-testid="own-task" />
                    <button type="submit" className="btn" disabled={busy || !task.trim()}>Add</button>
                  </form>
                  <Link className="btn btn-small own-log" to={`/activity/new?record=${m.id}:${r.id}`} data-testid="own-log">Log a call, visit or email</Link>
                </>}
                {acts.length > 0 && <ol className="own-hs own-acts">{acts.slice(0, 5).map((a) => <li key={a.id}><b>{a.text}</b><small>{[formatDate(a.when), a.userName].filter(Boolean).join(', ')}</small></li>)}</ol>}
              </Box>
            )}
          </div>
        </div>
      </LayoutRecordPages>

      {mover.dialog}
      {deleting && (
        <Modal title={`Delete ${r.name}?`} onClose={() => setDeleting(false)} footer={<>
          <button type="button" className="btn" onClick={() => setDeleting(false)}>Cancel</button>
          <button type="button" className="btn btn-danger" data-testid="own-delete-yes" disabled={busy || !!impact?.blockedBy || (!!impact?.needsConfirm && typed.trim() !== 'DELETE')} onClick={remove}>Delete {one}</button>
        </>}>
          <DeleteImpactNote module={m.id} id={r.id} onLoaded={setImpact} />
          {impact?.needsConfirm && !impact.blockedBy && (
            <div className="field"><label className="field-label" htmlFor="own-del">Type DELETE to confirm</label><input id="own-del" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} /></div>
          )}
        </Modal>
      )}
    </div>
  );
}
