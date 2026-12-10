import type { Activity, TaskItem, Ticket } from '../../types';
import { ticketRef } from '../tickets/ticketLogic';

export interface Happening {
  key: string;
  kind: 'Activity' | 'Task' | 'Ticket';
  text: string;
  when: string;
  state?: string;
  /** A task's own "HH:MM": shown as written, not moved by time zones. */
  time?: string;
  link?: string;
}

/** Everything on one contact, newest first: logged calls and activity, tasks, and tickets they raised. */
export function contactHappenings(contactId: string, activities: Activity[], tasks: TaskItem[], tickets: Ticket[]): Happening[] {
  const on = (r: { recordModule?: string | null; recordId?: string | null }) => r.recordModule === 'contacts' && r.recordId === contactId;
  const list: Happening[] = [
    ...activities.filter(on).map((a) => ({ key: `a-${a.id}`, kind: 'Activity' as const, text: a.text, when: a.when })),
    ...tasks.filter(on).map((t) => ({
      key: `t-${t.id}`, kind: 'Task' as const, text: t.title,
      when: t.dueTime ? `${t.dueDate.slice(0, 10)}T${t.dueTime}:00` : t.dueDate, state: t.completed ? 'Done' : 'Due', link: '/tasks', time: t.dueTime ?? undefined,
    })),
    ...tickets.filter((t) => t.contactId === contactId).map((t) => ({
      key: `k-${t.id}`, kind: 'Ticket' as const, text: `${ticketRef(t)} ${t.subject}`, when: t.createdAt, state: t.status, link: `/tickets/${t.id}`,
    })),
  ];
  return list.sort((a, b) => String(b.when).localeCompare(String(a.when)));
}
