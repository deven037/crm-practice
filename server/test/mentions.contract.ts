import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import express from 'express';
import { store } from '../src/db.js';
import { demoToken, useDemoBank } from './helpers.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { signToken } from '../src/middleware/auth.js';
import { DEMO_BANK_ID } from '../src/banks.js';
import { notesRouter } from '../src/routes/notes.js';
import { notificationsRouter } from '../src/routes/notifications.js';
import { ticketsRouter } from '../src/routes/tickets.js';
import { getBankStore } from '../src/tenancy.js';
import { KEEP_DAYS, PER_PERSON, notify, trim } from '../src/notify.js';
import { purgeOrphanNotes } from '../src/notes.js';
import type { AppNotification, NoteItem, Role, User } from '../src/types.js';

/**
 * Notes with @mentions and the bell (Phase 4, design/v3/mentions.html, decisions 1-8).
 * Alex Admin (user-1), Riya Rep (user-2, leads the Sales team so counts as a manager),
 * Vik Viewer (user-3), Sam Sales (user-4, a rep who manages nobody), Priya Patel (user-5, left).
 */
let server: Server;
let base = '';

before(async () => {
  await useDemoBank();
  const bankStore = await getBankStore(DEMO_BANK_ID);
  bankStore.store.reset();
  await bankStore.flush();
  const app = express();
  app.use(express.json());
  app.use('/api/notes', notesRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/tickets', ticketsRouter);
  app.use(errorHandler);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  const bankStore = await getBankStore(DEMO_BANK_ID);
  bankStore.store.reset();
  await bankStore.flush();
});

type Who = Role | 'sam';
const SAM = (): string => {
  const u = store.users.get('user-4') as User;
  return signToken({ id: u.id, name: u.name, email: u.email, role: u.role }, DEMO_BANK_ID);
};
const token = (who: Who) => (who === 'sam' ? SAM() : demoToken(who));

async function call(method: string, path: string, body?: object, who: Who = 'admin') {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${token(who)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const bell = async (who: Who) => (await call('GET', '/notifications?pageSize=200&sort=-when', undefined, who)).body.data as (AppNotification & { quote?: string; noteGone?: boolean })[];
/** Store calls outside a request reach the demo bank (useDemoBank sets it as the fallback). */
const inBank = <T>(fn: () => T) => fn();

describe('notes on records', () => {
  it('moves the seeded contact notes into notes and lists them newest first', async () => {
    const r = await call('GET', '/notes?module=contacts&recordId=contact-1');
    assert.equal(r.status, 200);
    assert.ok(r.body.notes.length >= 2, 'the trade-show note and the demo mention');
    const times = r.body.notes.map((n: NoteItem) => n.createdAt);
    assert.deepEqual(times, [...times].sort().reverse());
    assert.equal(r.body.canAdd, true);
    assert.equal(r.body.maxChars, 2000);
    assert.equal(r.body.maxMentions, 10);
  });

  it('adds a note on any of the seven modules, not on tickets or tasks', async () => {
    for (const [module, id] of [['leads', 'lead-1'], ['accounts', 'account-1'], ['deals', 'deal-1'], ['quotes', store.quotes.all()[0].id], ['products', 'product-1'], ['campaigns', store.campaigns.all()[0].id]]) {
      const r = await call('POST', '/notes', { module, recordId: id, text: `A note on ${module}` });
      assert.equal(r.status, 201, module);
      assert.equal(r.body.note.authorName, 'Alex Admin');
    }
    assert.equal((await call('POST', '/notes', { module: 'tickets', recordId: 'ticket-1', text: 'x' })).status, 422);
    assert.equal((await call('POST', '/notes', { module: 'tasks', recordId: 'task-1', text: 'x' })).status, 422);
  });

  it('refuses an empty or too long note, and read-only people', async () => {
    assert.equal((await call('POST', '/notes', { module: 'contacts', recordId: 'contact-1', text: '   ' })).status, 422);
    assert.equal((await call('POST', '/notes', { module: 'contacts', recordId: 'contact-1', text: 'x'.repeat(2001) })).status, 422);
    assert.equal((await call('POST', '/notes', { module: 'contacts', recordId: 'contact-1', text: 'hi' }, 'viewer')).status, 403);
    assert.equal((await call('GET', '/notes?module=contacts&recordId=nope')).status, 404);
  });
});

describe('mentions', () => {
  it('tells the people named, with the note in their bell, and nobody else', async () => {
    const before = (await bell('sam')).length;
    const r = await call('POST', '/notes', { module: 'contacts', recordId: 'contact-3', text: '@Sam Sales can you call her about the Form 16?', mentions: ['user-4'] }, 'rep');
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.note.mentions, ['user-4']);
    assert.deepEqual(r.body.told, ['Sam Sales']);
    const mine = await bell('sam');
    assert.equal(mine.length, before + 1);
    const n = mine.find((x) => x.noteId === r.body.note.id)!;
    assert.equal(n.kind, 'mention');
    assert.equal(n.actorName, 'Riya Rep');
    assert.equal(n.recordModule, 'contacts');
    assert.match(n.text, /^Riya Rep mentioned you on /);
    assert.equal(n.link, `/contacts/contact-3#note-${r.body.note.id}`);
    assert.equal(n.quote, '@Sam Sales can you call her about the Form 16?');
    assert.equal(n.read, false);
  });

  it('drops a picked person whose @Name is no longer in the text, the writer, and people who left', async () => {
    const r = await call('POST', '/notes', { module: 'contacts', recordId: 'contact-3', text: '@Alex Admin and @Priya Patel, fyi', mentions: ['user-2', 'user-1', 'user-5'] }, 'admin');
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.note.mentions, [], 'Riya is not in the text, Alex wrote it, Priya left');
  });

  it('lists people who can’t open the record greyed, and refuses mentioning them', async () => {
    // Sam gets a role that sees only his own leads; lead-1 is not his.
    inBank(() => {
      store.roleDefs.create({ id: 'role-own-leads', name: 'Own-leads rep', description: '', isSystem: false, baseRole: 'rep', permissions: {}, scopes: { leads: { view: 'own', create: 'own', edit: 'own', delete: 'own', export: 'none' } } } as never);
      store.users.update('user-4', { roleId: 'role-own-leads' });
    });
    const lead = inBank(() => store.leads.all().find((l) => l.ownerId !== 'user-4')!);
    try {
      const people = (await call('GET', `/notes/people?module=leads&recordId=${lead.id}`)).body.people as { id: string; canSee: boolean; why?: string }[];
      const sam = people.find((p) => p.id === 'user-4')!;
      assert.equal(sam.canSee, false);
      assert.match(sam.why!, /Can’t open this lead/);
      assert.ok(!people.some((p) => p.id === 'user-1'), 'not the writer');
      assert.ok(!people.some((p) => p.id === 'user-5'), 'not someone who left');
      assert.ok(people.findIndex((p) => !p.canSee) > people.findIndex((p) => p.canSee), 'those who can open it come first');
      const r = await call('POST', '/notes', { module: 'leads', recordId: lead.id, text: '@Sam Sales look', mentions: ['user-4'] });
      assert.equal(r.status, 422);
      assert.equal(r.body.error.code, 'mention_problem');
    } finally {
      inBank(() => {
        store.users.update('user-4', { roleId: undefined });
        store.roleDefs.remove('role-own-leads');
      });
    }
  });

  it('takes up to ten people in one note', async () => {
    const extra = inBank(() => Array.from({ length: 11 }, (_, i) => store.users.create({ id: `user-x${i}`, name: `Extra Person ${String.fromCharCode(65 + i)}`, email: `x${i}@crm.com`, password: '', role: 'rep', active: true } as User)));
    try {
      const text = extra.map((u) => `@${u.name}`).join(' ');
      const many = await call('POST', '/notes', { module: 'contacts', recordId: 'contact-4', text, mentions: extra.map((u) => u.id) });
      assert.equal(many.status, 422);
      assert.match(many.body.error.message, /up to 10 people/);
      const ten = await call('POST', '/notes', { module: 'contacts', recordId: 'contact-4', text, mentions: extra.slice(0, 10).map((u) => u.id) });
      assert.equal(ten.status, 201);
      assert.equal(ten.body.note.mentions.length, 10);
    } finally {
      inBank(() => store.users.removeMany(extra.map((u) => u.id)));
    }
  });
});

describe('editing and deleting notes', () => {
  it('lets only the writer edit, marks it edited, and tells only the people added', async () => {
    const made = (await call('POST', '/notes', { module: 'contacts', recordId: 'contact-5', text: '@Riya Rep please check', mentions: ['user-2'] }, 'sam')).body.note as NoteItem;
    const riyaBefore = (await bell('rep')).filter((n) => n.noteId === made.id).length;
    assert.equal(riyaBefore, 1);
    assert.equal((await call('PATCH', `/notes/${made.id}`, { text: 'changed' }, 'admin')).status, 403, 'an admin can’t edit someone else’s note');
    const same = await call('PATCH', `/notes/${made.id}`, { text: made.text, mentions: ['user-2'] }, 'sam');
    assert.equal(same.body.changed, false);
    const r = await call('PATCH', `/notes/${made.id}`, { text: '@Riya Rep please check, and @Alex Admin too', mentions: ['user-2', 'user-1'] }, 'sam');
    assert.equal(r.status, 200);
    assert.ok(r.body.note.editedAt);
    assert.deepEqual(r.body.told, ['Alex Admin']);
    assert.equal((await bell('rep')).filter((n) => n.noteId === made.id).length, 1, 'Riya is not told again');
    assert.equal((await bell('admin')).filter((n) => n.noteId === made.id).length, 1);
    const listed = (await call('GET', '/notes?module=contacts&recordId=contact-5', undefined, 'admin')).body.notes.find((n: NoteItem) => n.id === made.id);
    assert.equal(listed.canEdit, false);
    assert.equal(listed.canDelete, true, 'admins delete any note');
    assert.match(listed.editWhy, /Only the person who wrote it/);
  });

  it('lets the writer, managers and admins delete; the mention then says the note was deleted', async () => {
    const made = (await call('POST', '/notes', { module: 'contacts', recordId: 'contact-6', text: '@Sam Sales call her', mentions: ['user-4'] }, 'admin')).body.note as NoteItem;
    // Sam is a rep who manages nobody: he can't delete Alex's note. Riya leads a team: she can.
    const listedForSam = (await call('GET', '/notes?module=contacts&recordId=contact-6', undefined, 'sam')).body.notes.find((n: NoteItem) => n.id === made.id);
    assert.equal(listedForSam.canDelete, false);
    assert.equal((await call('DELETE', `/notes/${made.id}`, undefined, 'sam')).status, 403);
    assert.equal((await call('DELETE', `/notes/${made.id}`, undefined, 'rep')).status, 204);
    assert.equal((await call('GET', '/notes?module=contacts&recordId=contact-6', undefined, 'sam')).body.notes.some((n: NoteItem) => n.id === made.id), false);
    const n = (await bell('sam')).find((x) => x.noteId === made.id)!;
    assert.equal(n.noteGone, true);
    assert.equal(n.quote, undefined);
  });

  it('clears notes of records gone for good, and keeps those still in the recycle bin', async () => {
    inBank(() => {
      store.notes.create({ id: 'note-orphan', recordModule: 'leads', recordId: 'lead-gone', text: 'x', authorName: '', mentions: [], createdAt: new Date().toISOString() });
      store.notes.create({ id: 'note-binned', recordModule: 'leads', recordId: 'lead-binned', text: 'x', authorName: '', mentions: [], createdAt: new Date().toISOString() });
      store.recycleBin.create({ id: 'bin-x', module: 'leads', label: 'x', record: { id: 'lead-binned' }, related: [], relink: [], deletedBy: 'Alex Admin', deletedAt: new Date().toISOString() } as never);
      assert.deepEqual(purgeOrphanNotes(), ['note-orphan']);
      assert.ok(store.notes.get('note-binned'));
      store.recycleBin.remove('bin-x');
      store.notes.remove('note-binned');
    });
  });
});

describe('ticket internal notes', () => {
  it('tells people mentioned in an internal note, never in a reply', async () => {
    const before = (await bell('sam')).length;
    const reply = await call('POST', '/tickets/ticket-2/comments', { text: '@Sam Sales hello', kind: 'reply', mentions: ['user-4'] }, 'rep');
    assert.equal(reply.status, 201);
    assert.equal((await bell('sam')).length, before, 'a reply the customer sees tells nobody');
    const note = await call('POST', '/tickets/ticket-2/comments', { text: '@Sam Sales can you take this one?', kind: 'note', mentions: ['user-4'] }, 'rep');
    assert.equal(note.status, 201);
    const comment = note.body.comments.at(-1);
    assert.deepEqual(comment.mentions, ['user-4']);
    const n = (await bell('sam')).find((x) => x.noteId === comment.id)!;
    assert.equal(n.kind, 'mention');
    assert.equal(n.link, `/tickets/ticket-2#note-${comment.id}`);
    assert.equal(n.quote, '@Sam Sales can you take this one?');
  });
});

describe('the bell', () => {
  it('stores what each item is about, for the picture and the place it opens', async () => {
    const seeded = (await bell('admin')).find((n) => n.id === 'notif-note-m1')!;
    assert.equal(seeded.kind, 'mention');
    assert.equal(seeded.actorName, 'Riya Rep');
    assert.ok(seeded.quote);
  });

  it('keeps each person’s choices; mentions and approvals can’t be turned off', async () => {
    const start = (await call('GET', '/notifications/prefs', undefined, 'sam')).body;
    assert.equal(start.kinds.note, false, 'notes on records you own start off');
    assert.equal(start.kinds.assign, true);
    assert.deepEqual(start.locked.sort(), ['approval', 'mention']);
    assert.equal(start.keepDays, KEEP_DAYS);
    const r = await call('PUT', '/notifications/prefs', { kinds: { assign: false, note: true, mention: false } }, 'sam');
    assert.equal(r.status, 200);
    assert.equal(r.body.kinds.assign, false);
    assert.equal(r.body.kinds.note, true);
    assert.equal(r.body.kinds.mention, true, 'mentions stay on');
    assert.equal((await call('PUT', '/notifications/prefs', { kinds: { nope: true } }, 'sam')).status, 422);
    // Another person's choices are their own.
    assert.equal((await call('GET', '/notifications/prefs', undefined, 'rep')).body.kinds.assign, true);
    const made = inBank(() => [...notify(['user-4'], 'gave you a lead', { kind: 'assign' }), ...notify(['user-4'], 'mention', { kind: 'mention' })]);
    assert.deepEqual(made.map((n) => n.kind), ['mention'], 'an assignment is not sent to someone who turned it off');
    await call('PUT', '/notifications/prefs', { kinds: { assign: true, note: false } }, 'sam');
  });

  it('tells the owner about a note on their record only if they turned it on', async () => {
    // deal-1's owner hears about notes others write there once they choose to.
    const deal = inBank(() => store.deals.all().find((d) => d.ownerId === 'user-4')!);
    const count = async () => (await bell('sam')).filter((n) => n.kind === 'note').length;
    const before = await count();
    await call('POST', '/notes', { module: 'deals', recordId: deal.id, text: 'Spoke to the CFO' }, 'admin');
    assert.equal(await count(), before, 'off by default');
    await call('PUT', '/notifications/prefs', { kinds: { note: true } }, 'sam');
    await call('POST', '/notes', { module: 'deals', recordId: deal.id, text: 'Sent the term sheet' }, 'admin');
    assert.equal(await count(), before + 1);
    await call('PUT', '/notifications/prefs', { kinds: { note: false } }, 'sam');
  });

  it('keeps 30 days, at most 200 per person', () => {
    inBank(() => {
      const old = new Date(Date.now() - (KEEP_DAYS + 1) * 86_400_000).toISOString();
      store.notifications.create({ id: 'notif-old', userId: 'user-3', text: 'old', read: true, when: old, kind: 'other' });
      for (let i = 0; i < PER_PERSON + 5; i++) store.notifications.create({ id: `notif-many-${i}`, userId: 'user-3', text: 'x', read: false, when: new Date(Date.now() - i * 1000).toISOString(), kind: 'other' });
      trim('user-3');
      const left = store.notifications.all().filter((n) => n.userId === 'user-3');
      assert.equal(left.length, PER_PERSON);
      assert.ok(!left.some((n) => n.id === 'notif-old'));
      assert.ok(!left.some((n) => n.id === `notif-many-${PER_PERSON + 4}`), 'the oldest beyond 200 go');
      store.notifications.removeMany(left.map((n) => n.id));
    });
  });
});
