/**
 * The bank-wide maker-checker switch (Setup › Rules). It takes effect at once, not through the draft:
 * while it is off, approval rules are skipped and changes go straight through.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PauseCircle, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../../data/apiFetch';
import { setCached } from '../../data/store';
import { useToast } from '../../components/Toast';
import { useSetup } from './SetupContext';
import { Dialog, Switch } from './setupBits';
import { plural, when } from './setupLogic';

export interface Policy { id: 'policies'; approvalsOn: boolean; changedBy?: string; changedAt?: string }

export const fetchPolicy = () => apiFetch<Policy>('/approvals/policy');
export const savePolicy = (approvalsOn: boolean) => apiFetch<Policy>('/approvals/policy', { method: 'PUT', body: JSON.stringify({ approvalsOn }) });

export function ApprovalSwitch() {
  const { settings } = useSetup();
  const { push } = useToast();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetchPolicy().then(setPolicy).catch(() => setPolicy(null));
    apiFetch<{ status: string }[]>('/approvals?status=pending').then((r) => setWaiting(r.length)).catch(() => undefined);
  }, []);
  if (!policy) return null;
  const rules = settings.setupRules.filter((r) => r.kind === 'approval' && r.active).length;

  const set = async (on: boolean) => {
    setBusy(true);
    try {
      const next = await savePolicy(on);
      setPolicy(next);
      setCached('policies', [next]);
      push('success', on ? 'Approvals are on again. Approval rules ask for a second person.' : 'Approvals are off. Changes go straight through until you switch them back on.');
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'Could not change that.');
    } finally { setBusy(false); }
  };

  return (
    <section className={`su-card su-policy${policy.approvalsOn ? '' : ' off'}`} aria-label="Maker-checker approvals" data-testid="setup-approvals-policy">
      <span className="su-policy-ic" aria-hidden="true">{policy.approvalsOn ? <ShieldCheck size={18} /> : <PauseCircle size={18} />}</span>
      <div className="su-policy-txt">
        <b>Maker-checker approvals {policy.approvalsOn ? 'on' : 'off'}</b>
        <span className="muted">
          {policy.approvalsOn
            ? `${plural(rules, 'approval rule')} ${rules === 1 ? 'asks' : 'ask'} a second person before a stage move or delete. Switch off while making many changes at once.`
            : 'Approval rules are skipped: stage moves and deletes go straight through. The rules stay as they are for when you switch back on.'}
          {policy.changedBy && policy.changedAt ? ` Last changed by ${policy.changedBy}, ${when(policy.changedAt)}.` : ''}
          {' '}Takes effect at once; no publish needed.
          {waiting > 0 && <> <Link className="link" to="/approvals">{plural(waiting, 'request')} waiting</Link>.</>}
        </span>
      </div>
      <Switch label="Maker-checker approvals" on={policy.approvalsOn} disabled={busy} onChange={(v) => (v ? void set(true) : setAsk(true))} testId="setup-approvals-switch" />
      {ask && (
        <Dialog title="Switch approvals off for the whole bank?" onClose={() => setAsk(false)}
          foot={<><button className="btn btn-ghost" onClick={() => setAsk(false)}>Keep them on</button><span className="sp" /><button className="btn btn-primary" data-testid="setup-approvals-off" onClick={() => { setAsk(false); void set(false); }}>Switch off</button></>}>
          Until you switch them back on, {rules ? plural(rules, 'approval rule') : 'approval rules'} will not ask anyone: stage moves and deletes go straight through.
          {waiting > 0 ? ` ${waiting === 1 ? 'The request already waiting stays' : `The ${waiting} requests already waiting stay`}, and can still be approved or rejected.` : ''} The change is written to the audit log.
        </Dialog>
      )}
    </section>
  );
}
