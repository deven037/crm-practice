import { useEffect, useRef, useState } from 'react';
import {
  ArrowRightLeft, CalendarClock,
  Bell, Check, CheckCheck, CheckSquare, Clock, FileText, Hand, Receipt, SlidersHorizontal, Target, TrendingUp, User, Users, X, type LucideIcon,
} from 'lucide-react';
import { apiFetch } from '../../data/apiFetch';
import { AppNotification, NotifKind } from '../../types';
import { timeAgo } from '../../utils';
import { closeWithExit } from '../v3';
import { initials } from '../../pages/notes/noteLogic';

export type NotificationTab = 'all' | 'mentions' | 'unread';

export interface NotificationDay {
  day: 'Today' | 'Earlier';
  items: AppNotification[];
}

/** Newest first, split into today and everything before it. */
export function groupNotifications(items: AppNotification[], tab: NotificationTab, now = new Date()): NotificationDay[] {
  const today = now.toDateString();
  const shown = items
    .filter((n) => tab === 'all' || (tab === 'unread' ? !n.read : n.kind === 'mention'))
    .sort((a, b) => new Date(b.when).getTime() - new Date(a.when).getTime());
  const groups: NotificationDay[] = [
    { day: 'Today', items: shown.filter((n) => new Date(n.when).toDateString() === today) },
    { day: 'Earlier', items: shown.filter((n) => new Date(n.when).toDateString() !== today) },
  ];
  return groups.filter((g) => g.items.length > 0);
}

type Tone = 'warn' | 'violet' | 'ok' | 'info';

const LOOKS: { match: RegExp; icon: LucideIcon; tone?: Tone }[] = [
  { match: /overdue|sla|breach|time limit|due/i, icon: Clock, tone: 'warn' },
  { match: /ticket/i, icon: Clock },
  { match: /lead/i, icon: Target },
  { match: /deal/i, icon: TrendingUp },
  { match: /quote/i, icon: Receipt },
  { match: /task/i, icon: CheckSquare },
  { match: /contact|user|team|joined/i, icon: User },
];

/** Each kind's picture and short name (design/v3/mentions.html, decision 5). */
export const KIND_LOOK: Record<Exclude<NotifKind, 'other'>, { icon: LucideIcon; tone?: Tone; name: string }> = {
  mention: { icon: Bell, tone: 'warn', name: 'Mention' },
  approval: { icon: CheckSquare, tone: 'violet', name: 'Approval' },
  decided: { icon: Check, tone: 'ok', name: 'Decided' },
  assign: { icon: Users, tone: 'info', name: 'Given to you' },
  handover: { icon: Hand, name: 'Handover' },
  stage: { icon: ArrowRightLeft, tone: 'info', name: 'Moved' },
  date: { icon: CalendarClock, tone: 'warn', name: 'Coming up' },
  sla: { icon: Clock, tone: 'warn', name: 'Time limit' },
  note: { icon: FileText, name: 'Note' },
};

/** The picture for a notification: from its kind, or from its words for items made before kinds existed. */
export function lookFor(text: string, kind?: NotifKind): { icon: LucideIcon; tone?: Tone } {
  if (kind && kind !== 'other') return KIND_LOOK[kind];
  return LOOKS.find((l) => l.match.test(text)) ?? { icon: Bell };
}

interface Props {
  items: AppNotification[];
  onChange: (next: AppNotification[]) => void;
  onClose: () => void;
  /** Opens the record an item is about, or a page such as My notifications. */
  onOpen?: (link: string) => void;
}

/** Notifications as a panel that slides in from the right, grouped by day, with a Mentions tab. */
export function NotificationsPanel({ items, onChange, onClose, onOpen }: Props) {
  const [tab, setTab] = useState<NotificationTab>('all');
  const overlay = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const unread = items.filter((n) => !n.read).length;
  const unreadMentions = items.filter((n) => !n.read && n.kind === 'mention').length;
  const groups = groupNotifications(items, tab);
  const close = () => closeWithExit(overlay.current, onClose);

  useEffect(() => {
    const opener = document.activeElement;
    closeBtn.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  const markRead = (id: string) => {
    onChange(items.map((n) => (n.id === id ? { ...n, read: true } : n)));
    apiFetch(`/notifications/${id}/read`, { method: 'POST' }).catch(() => undefined);
  };
  const markAllRead = () => {
    onChange(items.map((n) => ({ ...n, read: true })));
    apiFetch('/notifications/mark-all-read', { method: 'POST' }).catch(() => undefined);
  };

  const empty = {
    all: ['You’re all caught up', 'Mentions, approvals and records given to you show here.'],
    mentions: ['No mentions', 'When someone types @ and your name in a note, it shows here.'],
    unread: ['You’re all caught up', 'You have read everything.'],
  }[tab];

  let row = 0;
  return (
    <div className="notif-overlay" ref={overlay} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section className="notif-panel" role="dialog" aria-label="Notifications" data-testid="notifications-panel">
        <div className="notif-head">
          <h2>Notifications</h2>
          <button ref={closeBtn} className="icon-btn" aria-label="Close notifications" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <div className="notif-tools">
          <div className="notif-tabs" role="tablist" aria-label="Which notifications to show">
            {([['all', 'All', 0], ['mentions', 'Mentions', unreadMentions], ['unread', 'Unread', unread]] as const).map(([t, name, count]) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)} data-testid={`notif-tab-${t}`}>
                {name}{count ? <small>{count}</small> : null}
              </button>
            ))}
          </div>
          <button className="link-btn" onClick={markAllRead} disabled={unread === 0}>
            <CheckCheck size={14} aria-hidden="true" /> Mark all read
          </button>
        </div>
        <div className="notif-list">
          {groups.length === 0 && (
            <div className="notif-empty">
              <strong>{empty[0]}</strong>
              {empty[1]}
            </div>
          )}
          {groups.map((group) => (
            <div key={group.day}>
              <div className="notif-day">{group.day}</div>
              {group.items.map((n) => {
                const look = lookFor(n.text, n.kind);
                const mention = n.kind === 'mention';
                const kindName = n.kind && n.kind !== 'other' ? KIND_LOOK[n.kind].name : '';
                return (
                  <button
                    key={n.id}
                    className={`notif-item${n.read ? '' : ' unread'}`}
                    style={{ animationDelay: `${Math.min(row++, 8) * 35}ms` }}
                    data-testid="notif-item"
                    data-kind={n.kind ?? 'other'}
                    onClick={() => {
                      if (!n.read) markRead(n.id);
                      if (n.link && onOpen) onOpen(n.link);
                    }}
                  >
                    {n.actorName
                      ? <span className="notif-person" aria-hidden="true">{initials(n.actorName)}{mention && <span className="at">@</span>}</span>
                      : <span className={`notif-chip${look.tone ? ` ${look.tone}` : ''}`}><look.icon size={17} /></span>}
                    <span className="notif-text">
                      <span>{n.text}</span>
                      {mention && (n.noteGone
                        ? <span className="notif-quote gone">This note was deleted.</span>
                        : n.quote ? <span className="notif-quote"><span>{n.quote}</span></span> : null)}
                      <small>{[kindName, timeAgo(n.when)].filter(Boolean).join(' · ')}{n.link ? ' · Open' : ''}</small>
                    </span>
                    <span className="notif-unread-dot" aria-label={n.read ? undefined : 'Unread'} />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="notif-foot">
          <span>Kept for 30 days.</span>
          <button type="button" className="btn" onClick={() => onOpen?.('/settings#notifications')} data-testid="my-notifications-link">
            <SlidersHorizontal size={14} aria-hidden="true" /> My notifications
          </button>
        </div>
      </section>
    </div>
  );
}
