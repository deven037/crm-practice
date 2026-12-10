import { useEffect, useState } from 'react';
import { User } from '../../types';
import { apiFetch } from '../../data/apiFetch';
import { Dialog } from './setupBits';

type OpenWork = Record<'leads' | 'deals' | 'accounts' | 'tickets' | 'quotes' | 'tasks', number>;

const NAMES: Record<keyof OpenWork, [string, string]> = {
  leads: ['open lead', 'open leads'], deals: ['open deal', 'open deals'], accounts: ['account', 'accounts'],
  tickets: ['open ticket', 'open tickets'], quotes: ['draft or sent quote', 'draft or sent quotes'], tasks: ['unfinished task', 'unfinished tasks'],
};

/**
 * Switching someone off (finding W4): their open work is listed and can go to someone else in
 * the same step, so nothing is left with a person who can no longer sign in.
 */
export function SwitchOffDialog({ user, people, onClose, onDone }: { user: User; people: User[]; onClose: () => void; onDone: (message: string) => void }) {
  const [work, setWork] = useState<OpenWork | null>(null);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    apiFetch<OpenWork>(`/users/${user.id}/open-work`).then(setWork).catch(() => setError('Could not load their open work.'));
  }, [user.id]);
  const total = work ? Object.values(work).reduce((s, n) => s + n, 0) : 0;
  const others = people.filter((p) => p.id !== user.id && p.active && p.role !== 'viewer');

  const go = async (handover: boolean) => {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/users/${user.id}/toggle-active`, { method: 'POST', body: JSON.stringify(handover ? { handoverTo: to } : {}) });
      const who = others.find((p) => p.id === to)?.name;
      onDone(handover && who ? `${user.name} is switched off. Their open work went to ${who}.` : `${user.name} is switched off.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not switch them off.');
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={`Switch off ${user.name}?`}
      onClose={onClose}
      testId="switch-off-dialog"
      foot={
        <>
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          {total > 0 && <button type="button" className="btn" disabled={busy} onClick={() => void go(false)}>Switch off, keep their work</button>}
          <button type="button" className="btn btn-primary" data-testid="switch-off-confirm" disabled={busy || !work || (total > 0 && !to)} onClick={() => void go(total > 0)}>
            {busy ? 'Switching off…' : total > 0 ? 'Hand over and switch off' : 'Switch off'}
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>{user.name} will no longer be able to sign in. You can switch them on again later.</p>
      {error && <div className="banner banner-error" role="alert">{error}</div>}
      {!work && !error && <p className="muted">Looking at their open work…</p>}
      {work && total === 0 && <p className="muted">They have no open work to hand over.</p>}
      {work && total > 0 && (
        <>
          <p>They still own:</p>
          <ul className="su-handover" data-testid="switch-off-work">
            {(Object.keys(NAMES) as (keyof OpenWork)[]).filter((k) => work[k]).map((k) => (
              <li key={k}><b>{work[k]}</b> {NAMES[k][work[k] === 1 ? 0 : 1]}</li>
            ))}
          </ul>
          <label className="su-field">
            <span>Hand it to</span>
            <select aria-label="Hand their open work to" value={to} onChange={(e) => setTo(e.target.value)} data-testid="switch-off-to">
              <option value="">Choose someone…</option>
              {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <p className="muted" style={{ marginBottom: 0 }}>Closed deals, converted leads and finished work keep their owner, as a record of who did it. The new owner is told.</p>
        </>
      )}
    </Dialog>
  );
}
