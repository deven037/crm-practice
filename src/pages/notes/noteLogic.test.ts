import { describe, expect, it } from 'vitest';
import { andList, atQuery, initials, insertMention, isNoteModule, matchPeople, noteFromHash, segments, stillNamed, type Person } from './noteLogic';
import { groupNotifications, lookFor } from '../../components/shell/NotificationsPanel';
import type { AppNotification } from '../../types';

const P = (id: string, name: string, canSee = true): Person => ({ id, name, role: 'Sales rep', branch: 'Pune Baner', canSee, ...(canSee ? {} : { why: 'Can’t open this contact' }) });
const people = [P('u1', 'Ravi Kumar'), P('u2', 'Priya Shah'), P('u3', 'Sunita Pawar'), P('u6', 'Suresh Menon', false), P('u7', 'Anita Rao')];

describe('the @ picker', () => {
  it('finds the word typed after @ where the caret is', () => {
    expect(atQuery('Hello @su', 9)).toEqual({ q: 'su', start: 6 });
    expect(atQuery('@', 1)).toEqual({ q: '', start: 0 });
    expect(atQuery('ask @Sunita P', 13)).toEqual({ q: 'Sunita P', start: 4 });
    expect(atQuery('mail me at a@b.com', 18)).toBeNull();
    expect(atQuery('Hello @su and more', 18)).toBeNull();
    expect(atQuery('Hello @su and more', 9)).toEqual({ q: 'su', start: 6 });
  });

  it('matches a name or any word of it, people who can open the record first', () => {
    expect(matchPeople(people, 'su').map((p) => p.id)).toEqual(['u3', 'u6']);
    expect(matchPeople(people, 'ra').map((p) => p.id)).toEqual(['u1', 'u7']);
    expect(matchPeople(people, 'kumar').map((p) => p.id)).toEqual(['u1']);
    expect(matchPeople(people, '').map((p) => p.id).at(-1)).toBe('u6');
    expect(matchPeople(people, 'zz')).toEqual([]);
  });

  it('puts the name in place of the @word and the caret after it', () => {
    expect(insertMention('Please @su check', 7, 10, 'Sunita Pawar')).toEqual({ value: 'Please @Sunita Pawar check', caret: 21 });
    expect(insertMention('@', 0, 1, 'Ravi Kumar')).toEqual({ value: '@Ravi Kumar ', caret: 12 });
  });

  it('tells only the picked people still written in the text', () => {
    expect(stillNamed('@Ravi Kumar and @Priya Shah', ['u1', 'u2', 'u3'], people)).toEqual(['u1', 'u2']);
    expect(stillNamed('@Ravi Kum', ['u1'], people)).toEqual([]);
  });
});

describe('showing a note', () => {
  it('splits a note into text and mention chips, longest names first', () => {
    const named = [{ id: 'u1', name: 'Ravi' }, { id: 'u2', name: 'Ravi Kumar' }];
    expect(segments('@Ravi Kumar please ask @Ravi.', named)).toEqual([
      { mention: '@Ravi Kumar', id: 'u2' }, { text: ' please ask ' }, { mention: '@Ravi', id: 'u1' }, { text: '.' },
    ]);
    expect(segments('No one here', named)).toEqual([{ text: 'No one here' }]);
    expect(segments('@Someone else', [])).toEqual([{ text: '@Someone else' }]);
  });

  it('words and small helpers', () => {
    expect(andList(['A'])).toBe('A');
    expect(andList(['A', 'B'])).toBe('A and B');
    expect(andList(['A', 'B', 'C'])).toBe('A, B and C');
    expect(initials('Sunita Pawar')).toBe('SP');
    expect(initials('')).toBe('?');
    expect(noteFromHash('#note-note-12')).toBe('note-12');
    expect(noteFromHash('#notifications')).toBe('');
    expect(isNoteModule('deals')).toBe(true);
    expect(isNoteModule('tickets')).toBe(false);
  });
});

describe('the bell', () => {
  const now = new Date('2026-12-22T16:00:00');
  const n = (id: string, kind: AppNotification['kind'], read: boolean, when: string): AppNotification => ({ id, text: id, read, when, kind });
  const items = [n('a', 'mention', false, '2026-12-22T15:00:00'), n('b', 'approval', false, '2026-12-22T11:00:00'), n('c', 'mention', true, '2026-12-19T10:00:00'), n('d', 'sla', true, '2026-12-18T10:00:00')];

  it('has a Mentions tab', () => {
    expect(groupNotifications(items, 'mentions', now).map((g) => [g.day, g.items.map((x) => x.id)])).toEqual([['Today', ['a']], ['Earlier', ['c']]]);
    expect(groupNotifications(items, 'unread', now).flatMap((g) => g.items.map((x) => x.id))).toEqual(['a', 'b']);
  });

  it('picks the picture from the kind, and from the words for older items', () => {
    expect(lookFor('anything', 'sla').tone).toBe('warn');
    expect(lookFor('anything', 'approval').tone).toBe('violet');
    expect(lookFor('Ticket T-1 is overdue', 'other').tone).toBe('warn');
    expect(lookFor('Ticket T-1 is overdue').tone).toBe('warn');
  });
});
