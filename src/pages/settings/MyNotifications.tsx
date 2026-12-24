import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Clock, History, Lock, Mail, Monitor, Shield } from 'lucide-react';
import { apiFetch } from '../../data/apiFetch';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../auth/AuthContext';
import type { NotifKind } from '../../types';
import { KIND_LOOK } from '../../components/shell/NotificationsPanel';
import { alertsWanted, canAlert, setAlerts } from './desktopAlerts';

/**
 * My notifications (design/v3/mentions.html, decisions 5-8): each person chooses which kinds reach
 * their bell. Mentions and approvals always arrive. Desktop alerts are this browser's, and off
 * until turned on.
 */

type Kind = Exclude<NotifKind, 'other'>;
const ROWS: { kind: Kind; name: string; text: string }[] = [
  { kind: 'mention', name: 'Someone mentions you', text: 'In a note on any record you can open.' },
  { kind: 'approval', name: 'Approvals for you to decide', text: 'Discounts, stage moves and deletions that need your yes.' },
  { kind: 'decided', name: 'Your requests are decided', text: 'When someone approves or turns down what you asked for.' },
  { kind: 'assign', name: 'A record is given to you', text: 'Assigned by a person or a rule, or a converted lead’s new deal.' },
  { kind: 'handover', name: 'Work handed over to you', text: 'When someone leaves and their open work moves to you.' },
  { kind: 'stage', name: 'Your record is moved', text: 'Someone else moves a record you own to another stage, in modules your bank made.' },
  { kind: 'date', name: 'A date is coming up', text: 'On a record you own, such as a locker’s rent date, in modules your bank made.' },
  { kind: 'sla', name: 'Ticket time limits', text: 'A ticket you own is close to or past its time limit.' },
  { kind: 'note', name: 'Notes on records you own', text: 'Someone else adds a note to one of your records.' },
];

interface Prefs { kinds: Record<Kind, boolean>; locked: Kind[]; keepDays: number }

export function MyNotifications() {
  const { push } = useToast();
  const { user } = useAuth();
  const { hash } = useLocation();
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [failed, setFailed] = useState(false);
  const [desk, setDesk] = useState(() => (user ? alertsWanted(user.id) && canAlert() && Notification.permission === 'granted' : false));
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    apiFetch<Prefs>('/notifications/prefs').then(setPrefs, () => setFailed(true));
  }, []);
  // Opened from the bell's "My notifications": bring this card into view.
  useEffect(() => {
    if (hash === '#notifications' && prefs) box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash, prefs]);

  const toggle = async (kind: Kind, on: boolean) => {
    if (!prefs) return;
    const was = prefs;
    setPrefs({ ...prefs, kinds: { ...prefs.kinds, [kind]: on } });
    try {
      const saved = await apiFetch<{ kinds: Record<Kind, boolean> }>('/notifications/prefs', { method: 'PUT', body: JSON.stringify({ kinds: { [kind]: on } }) });
      setPrefs((p) => (p ? { ...p, kinds: saved.kinds } : p));
      push('success', `${ROWS.find((r) => r.kind === kind)!.name}: ${on ? 'on' : 'off'}.`);
    } catch (e) {
      setPrefs(was);
      push('error', (e as Error).message || 'That change wasn’t saved.');
    }
  };

  const toggleDesk = async (on: boolean) => {
    if (!user) return;
    const r = await setAlerts(user.id, on);
    setDesk(r.on);
    if (r.problem) push('error', r.problem);
    else push('success', r.on ? 'Desktop alerts on for this browser.' : 'Desktop alerts off.');
  };

  return (
    <section className="card" id="notifications" ref={box} data-testid="my-notifications" aria-labelledby="mynotif-h">
      <h3 id="mynotif-h">My notifications</h3>
      <p className="muted">What reaches your bell. Each person chooses for themselves. Turning one off stops new ones; what is already in your bell stays.</p>
      {failed && <p className="banner banner-error" role="alert">Your choices didn’t load. Try again in a moment.</p>}
      {prefs && (
        <div className="mynotif-list">
          {ROWS.map((r) => {
            const look = KIND_LOOK[r.kind];
            const locked = prefs.locked.includes(r.kind);
            return (
              <div key={r.kind} className="mynotif-row">
                <span className={`notif-chip${look.tone ? ` ${look.tone}` : ''}`} aria-hidden="true"><look.icon size={17} /></span>
                <div><b id={`mynotif-${r.kind}`}>{r.name}</b><small>{r.text}</small></div>
                {locked
                  ? <span className="mynotif-lock" title="Always on: someone is waiting for you."><Lock size={12} aria-hidden="true" /> Always on</span>
                  : (
                    <label className="switch">
                      <input type="checkbox" role="switch" aria-labelledby={`mynotif-${r.kind}`} checked={prefs.kinds[r.kind]} onChange={(e) => toggle(r.kind, e.target.checked)} data-testid={`notif-pref-${r.kind}`} />
                      <span className="switch-slider" />
                    </label>
                  )}
              </div>
            );
          })}
          <div className="mynotif-row">
            <span className="notif-chip" aria-hidden="true"><Monitor size={17} /></span>
            <div>
              <b id="mynotif-desk">Desktop alerts</b>
              <small>{canAlert() ? 'A small alert in the corner of your screen while Harbor is open in a tab and you are in another window. This browser only.' : 'This browser can’t show desktop alerts.'}</small>
            </div>
            <label className="switch">
              <input type="checkbox" role="switch" aria-labelledby="mynotif-desk" checked={desk} disabled={!canAlert()} onChange={(e) => toggleDesk(e.target.checked)} data-testid="notif-pref-desktop" />
              <span className="switch-slider" />
            </label>
          </div>
        </div>
      )}
      <ul className="mynotif-facts">
        <li><Clock size={15} aria-hidden="true" /><span>Harbor checks for new ones every minute while a tab is open, and at once when you move to another page.</span></li>
        <li><Mail size={15} aria-hidden="true" /><span>No emails: everything stays inside Harbor.</span></li>
        <li><History size={15} aria-hidden="true" /><span>Kept {prefs?.keepDays ?? 30} days, read or not, up to 200.</span></li>
        <li><Shield size={15} aria-hidden="true" /><span>You only hear about records you can open.</span></li>
      </ul>
    </section>
  );
}
