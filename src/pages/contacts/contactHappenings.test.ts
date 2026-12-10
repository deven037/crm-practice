import { describe, expect, it } from 'vitest';
import { contactHappenings } from './contactHappenings';
import type { Activity, TaskItem, Ticket } from '../../types';

describe('contactHappenings (re-test A3)', () => {
  it('lists calls, tasks and tickets on the contact, newest first, and nothing of anyone else', () => {
    const acts = [
      { id: 'a1', text: 'Riya called Meera', when: '2026-12-09T10:00:00Z', recordModule: 'contacts', recordId: 'c1' },
      { id: 'a2', text: 'Someone else', when: '2026-12-10T10:00:00Z', recordModule: 'contacts', recordId: 'c2' },
    ] as Activity[];
    const tasks = [{ id: 't1', title: 'Send the form', dueDate: '2026-12-11', dueTime: '11:00', completed: false, recordModule: 'contacts', recordId: 'c1' }] as TaskItem[];
    const tickets = [{ id: 'ticket-1', ticketNo: 20, subject: 'Card not delivered', status: 'Resolved', createdAt: '2026-12-10T08:00:00Z', contactId: 'c1' }] as Ticket[];
    const list = contactHappenings('c1', acts, tasks, tickets);
    expect(list.map((h) => h.kind)).toEqual(['Task', 'Ticket', 'Activity']);
    expect(list[1].text).toBe('TK-0020 Card not delivered');
    expect(list[1].link).toBe('/tickets/ticket-1');
    expect(list[0].state).toBe('Due');
  });
});
