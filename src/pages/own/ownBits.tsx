/** Small pieces of the own-module pages: the crest, a stage pill, the board, and moving a record to a stage. */
import { CSSProperties, DragEvent, ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { ApiError, apiFetch } from '../../data/apiFetch';
import { getAllSync, setCached } from '../../data/store';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { type OwnModule, ownPath, stageOf, stuckDays } from '../../ownModule';
import { classNames } from '../../utils';
import { initialsOf } from '../activity/activityBits';
import { ApprovalRow, fetchApprovals } from '../Approvals';
import { ownIcon } from '../setup/moduleIcons';
import { type OwnRecord, dayText, failure, linksOf, ownerText, plural, stageColor, sumField, sumText, textOf, userName } from './ownLogic';

export const hue = (c: string) => ({ '--c': c }) as CSSProperties;

export function OwnCrest({ m, big = false }: { m: OwnModule; big?: boolean }) {
  const Icon = ownIcon(m.icon);
  return <span className={classNames('mo-ic', big && 'big')} style={hue(m.color)} aria-hidden="true"><Icon size={big ? 25 : 20} /></span>;
}
export function StagePill({ m, stage }: { m: OwnModule; stage: string | null | undefined }) {
  return stage ? <span className="mo-pill" style={hue(stageColor(m, stage))}><i />{stage}</span> : null;
}

/** Puts a saved record into the app's copy, so every list shows it as it is now. */
export function keep(r: OwnRecord) {
  const rows = getAllSync<OwnRecord>(r.module);
  setCached(r.module, rows.some((x) => x.id === r.id) ? rows.map((x) => (x.id === r.id ? r : x)) : [r, ...rows]);
}

/** Changes waiting for a decision on this module's records, that this person asked for or may decide. */
export function useWaiting(module: string): { rows: ApprovalRow[]; reload: () => void } {
  const [rows, setRows] = useState<ApprovalRow[]>([]);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.all([fetchApprovals(true).catch(() => []), fetchApprovals(false).catch(() => [])]).then(([mine, forMe]) => {
      if (!live) return;
      const all = new Map([...mine, ...forMe].map((a) => [a.id, a]));
      setRows([...all.values()].filter((a) => a.module === module && a.status === 'pending'));
    });
    return () => { live = false; };
  }, [module, turn]);
  return { rows, reload: () => setTurn((t) => t + 1) };
}

/** Asks why a record is being closed, when the bank wants to know. */
export function ReasonDialog({ m, stage, busy, onClose, onSave }: { m: OwnModule; stage: string; busy: boolean; onClose: () => void; onSave: (reason: string) => void }) {
  const [text, setText] = useState('');
  return (
    <Modal title={`Why ${stage}?`} onClose={onClose} footer={<>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => onSave(text.trim())} data-testid="own-reason-save">Move to {stage}</button>
    </>}>
      <div className="field">
        <label className="field-label" htmlFor="own-reason">Reason *</label>
        <textarea id="own-reason" className="input" rows={3} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} data-testid="own-reason" autoFocus />
        <span className="pq-hint">It stays in this {m.one.toLowerCase()}’s history.</span>
      </div>
    </Modal>
  );
}

/** Moves records to a stage: asks for the reason when one is needed, and says what the server answered. */
export function useMove(m: OwnModule | undefined, done: (saved: OwnRecord[]) => void): { move: (rows: OwnRecord[], stage: string) => void; busy: boolean; dialog: ReactNode } {
  const { push } = useToast();
  const [ask, setAsk] = useState<{ rows: OwnRecord[]; stage: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (rows: OwnRecord[], stage: string, reason = '') => {
    if (!m) return;
    setBusy(true);
    const saved: OwnRecord[] = [];
    const said: ['success' | 'error', string][] = [];
    for (const r of rows) {
      try {
        const next = await apiFetch<OwnRecord>(`/${m.id}/${r.id}/transition`, { method: 'POST', body: JSON.stringify({ status: stage, reason }) });
        keep(next);
        saved.push(next);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'reason_needed' && !reason) { setBusy(false); setAsk({ rows: rows.filter((x) => !saved.some((s) => s.id === x.id)), stage }); done(saved); return; }
        said.push(failure(e, 'The stage couldn’t be changed. Try again.'));
      }
    }
    setBusy(false);
    setAsk(null);
    done(saved);
    if (saved.length) push('success', saved.length === 1 ? `${saved[0].name} moved to ${stage}.` : `${plural(m, saved.length)} moved to ${stage}.`);
    for (const text of new Set(said.map(([t, x]) => `${t}|${x}`))) push(text.split('|')[0] as 'success' | 'error', text.slice(text.indexOf('|') + 1));
  };
  const move = (rows: OwnRecord[], stage: string) => {
    const going = rows.filter((r) => r.stage !== stage);
    if (!m || !going.length || busy) return;
    if (m.cfg.reason && stageOf(m, stage)?.kind !== 'open') setAsk({ rows: going, stage });
    else void run(going, stage);
  };
  return { move, busy, dialog: ask && m ? <ReasonDialog m={m} stage={ask.stage} busy={busy} onClose={() => setAsk(null)} onSave={(reason) => run(ask.rows, ask.stage, reason)} /> : null };
}

/** The record as the board shows it. */
export function CardFace({ m, r, waiting = false }: { m: OwnModule; r: OwnRecord; waiting?: boolean }) {
  const total = sumField(m), days = stuckDays(m, r);
  return (
    <>
      <b>{r.name}</b>
      <span className="own-who">{linksOf(m, r)[0]?.name ?? ''}</span>
      {total && textOf(total, r) && <strong>{textOf(total, r)}</strong>}
      <span className="own-ft">
        {waiting ? <em><Lock size={12} aria-hidden="true" /> Waiting for approval</em> : days ? <em>{days} days here</em> : <span>{dayText(r.createdAt)}</span>}
        {m.cfg.owner !== 'none' && <i className="own-av" title={ownerText(m, r)}>{initialsOf(userName(r.ownerId) || m.name)}</i>}
      </span>
    </>
  );
}

const SHOWN = 50;
/** One column per stage; a card is dragged to another, or opened to move it. */
export function OwnBoard({ m, rows, canMove, onMove, waiting }: { m: OwnModule; rows: OwnRecord[]; canMove: (r: OwnRecord) => boolean; onMove: (r: OwnRecord, stage: string) => void; waiting: Set<string> }) {
  const [over, setOver] = useState('');
  const total = sumField(m);
  const drop = (e: DragEvent, stage: string) => {
    e.preventDefault();
    setOver('');
    const r = rows.find((x) => x.id === e.dataTransfer.getData('text/plain'));
    if (r) onMove(r, stage);
  };
  return (
    <div className="own-board" data-testid="own-board">
      {m.stages.map((s) => {
        const here = rows.filter((r) => r.stage === s.name);
        return (
          <section key={s.name} className={classNames('own-col', over === s.name && 'over')} style={hue(stageColor(m, s.name))} aria-label={`${s.name}, ${here.length}`} data-testid={`own-col-${s.name}`}
            onDragOver={(e) => { e.preventDefault(); if (over !== s.name) setOver(s.name); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(''); }} onDrop={(e) => drop(e, s.name)}>
            <header><small><i />{s.name}</small><b>{total ? sumText(total, here) : here.length}</b><span>{plural(m, here.length)}</span></header>
            {here.slice(0, SHOWN).map((r) => (
              <Link key={r.id} to={`${ownPath(m.id)}/${r.id}`} className="own-card" draggable={canMove(r)} onDragStart={(e) => { e.dataTransfer.setData('text/plain', r.id); e.dataTransfer.effectAllowed = 'move'; }}>
                <CardFace m={m} r={r} waiting={waiting.has(r.id)} />
              </Link>
            ))}
            {here.length > SHOWN && <p className="own-hint">{here.length - SHOWN} more: use the list to see them all.</p>}
          </section>
        );
      })}
    </div>
  );
}
