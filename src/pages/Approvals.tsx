/**
 * Approvals (maker-checker, Setup › Rules › Approval): changes waiting for a second person.
 * "For me" lists what this person may decide; "Asked by me" what they are waiting on.
 * Approving lets the same change through once: the person who asked then makes it again.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, Clock, X } from 'lucide-react';
import { apiFetch } from '../data/apiFetch';
import { useToast } from '../components/Toast';
import { recordPath } from '../utils/recordPath';
import { moduleName, when } from './setup/setupLogic';
import { fetchPolicy, type Policy } from './setup/ApprovalSwitch';

export interface ApprovalRow {
  id: string;
  ruleName: string;
  module: string;
  recordId: string;
  label: string;
  action: 'stage' | 'delete';
  from?: string;
  to?: string;
  requestedBy: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decidedBy?: string;
  decidedAt?: string;
  note?: string;
  escalated?: boolean;
  canDecide?: boolean;
}

export const fetchApprovals = (mine = false) => apiFetch<ApprovalRow[]>(mine ? '/approvals?mine=1' : '/approvals?for=me');
const what = (a: ApprovalRow) => (a.action === 'delete' ? 'Delete' : `Move${a.from ? ` from ${a.from}` : ''} to ${a.to}`);
const STATUS: Record<ApprovalRow['status'], string> = { pending: 'Waiting', approved: 'Approved', rejected: 'Not approved', cancelled: 'Taken back' };

export function Approvals() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') === 'mine' ? 'mine' : 'me';
  const { push } = useToast();
  const [rows, setRows] = useState<ApprovalRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [policy, setPolicy] = useState<Policy | null>(null);
  useEffect(() => { fetchPolicy().then(setPolicy).catch(() => undefined); }, []);
  const load = useCallback(() => {
    setRows(null);
    fetchApprovals(tab === 'mine').then((r) => { setRows(r); setErr(null); }).catch((e) => setErr(e instanceof Error ? e.message : 'Approvals could not be loaded.'));
  }, [tab]);
  useEffect(load, [load]);

  const decide = async (a: ApprovalRow, verb: 'approve' | 'reject' | 'cancel') => {
    try {
      await apiFetch(`/approvals/${a.id}/${verb}`, { method: 'POST', body: JSON.stringify(verb === 'cancel' ? {} : { note: notes[a.id] ?? '' }) });
      push('success', verb === 'approve' ? `Approved. ${a.requestedBy} can go ahead.` : verb === 'reject' ? 'Not approved; they have been told why.' : 'Taken back.');
      load();
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'That did not work.');
    }
  };

  return (
    <div className="ap3" data-testid="approvals-page">
      <div className="page-header"><div><h1>Approvals</h1><p className="muted">Changes the bank&apos;s rules hold until a second person says yes.</p></div></div>
      {policy && !policy.approvalsOn && (
        <div className="card ap-off" role="status" data-testid="approvals-off">Approvals are switched off{policy.changedBy ? ` by ${policy.changedBy}` : ''}: changes go straight through and nothing new waits here. Requests below can still be decided.</div>
      )}
      <div className="ap-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'me'} onClick={() => { sp.delete('tab'); setSp(sp, { replace: true }); }}>For me</button>
        <button type="button" role="tab" aria-selected={tab === 'mine'} onClick={() => { sp.set('tab', 'mine'); setSp(sp, { replace: true }); }}>Asked by me</button>
      </div>
      {err ? <div className="card ap-empty" role="alert">{err}</div> : !rows ? <div className="card ap-empty" aria-busy="true">Loading…</div> : !rows.length ? (
        <div className="card ap-empty">{tab === 'me' ? 'Nothing is waiting for you.' : 'You have not asked for any approvals.'}</div>
      ) : (
        <div className="ap-list">
          {rows.map((a) => (
            <section key={a.id} className="card ap-row" data-testid={`approval-${a.id}`}>
              <div className="ap-main">
                <b>{what(a)}: <Link to={recordPath(a.module, a.recordId)}>{a.label}</Link></b>
                <span className="muted">{a.ruleName} · {moduleName(a.module)} · asked by {a.requestedBy} {when(a.requestedAt)}{a.escalated ? ' · waiting long, now with the escalation role too' : ''}</span>
                {a.status !== 'pending' && <span className={`ap-st ${a.status}`}>{STATUS[a.status]}{a.decidedBy ? ` by ${a.decidedBy}` : ''}{a.note ? `: ${a.note}` : ''}</span>}
              </div>
              {a.status === 'pending' && tab === 'me' && a.canDecide && (
                <div className="ap-acts">
                  <input aria-label={`Note for ${a.label}`} placeholder="Note (needed to reject)" value={notes[a.id] ?? ''} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} />
                  <button type="button" className="btn" disabled={!(notes[a.id] ?? '').trim()} onClick={() => void decide(a, 'reject')}><X size={15} aria-hidden="true" />Reject</button>
                  <button type="button" className="btn btn-primary" onClick={() => void decide(a, 'approve')} data-testid={`approve-${a.id}`}><Check size={15} aria-hidden="true" />Approve</button>
                </div>
              )}
              {a.status === 'pending' && tab === 'mine' && (
                <div className="ap-acts"><span className="muted"><Clock size={14} aria-hidden="true" /> Waiting</span><button type="button" className="btn btn-ghost" onClick={() => void decide(a, 'cancel')}>Take it back</button></div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
