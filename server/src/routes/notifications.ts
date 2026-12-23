import { Router } from 'express';
import { z } from 'zod';
import { asyncRoute, listRecords } from '../lists.js';
import { store } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { notFound } from '../errors.js';
import { KEEP_DAYS, NOTIF_KINDS, PER_PERSON, prefsOf, trim } from '../notify.js';
import { quoteFor } from '../notes.js';
import { tellDates } from '../ownRecords.js';
import type { AppNotification, NotifKind, NotifPrefs } from '../types.js';

/** Each person sees and clears only their own bell items, and chooses which kinds arrive. */
export const notificationsRouter = Router();

/** A mention carries the note's words, or says the note was deleted (decision 4). */
function withQuote(n: AppNotification) {
  if (n.kind !== 'mention' || !n.noteId) return n;
  const quote = quoteFor(n.recordModule, n.recordId, n.noteId);
  return quote === null ? { ...n, noteGone: true } : { ...n, quote };
}

notificationsRouter.get('/', requireAuth, asyncRoute(async (req, res) => {
  // Older than 30 days, or past the newest 200, go (decision 8); listRecords saves that first.
  trim(req.user!.id);
  tellDates(req.user!.id);
  const page = await listRecords<AppNotification>('notifications', { ...(req.query as any), userId: req.user!.id });
  res.json({ ...page, data: page.data.map(withQuote) });
}));

/** My notifications: which kinds this person gets. Mentions and approvals always arrive. */
notificationsRouter.get('/prefs', requireAuth, (req, res) => {
  res.json({ kinds: prefsOf(req.user!.id), locked: NOTIF_KINDS.filter((k) => k.locked).map((k) => k.kind), keepDays: KEEP_DAYS, perPerson: PER_PERSON });
});

const KIND_NAMES = NOTIF_KINDS.map((k) => k.kind) as [NotifKind, ...NotifKind[]];

notificationsRouter.put('/prefs', requireAuth, validateBody(z.object({ kinds: z.record(z.enum(KIND_NAMES), z.boolean()) })), (req, res) => {
  const id = req.user!.id;
  const saved = (store.notifPrefs.get(id) as NotifPrefs | undefined)?.kinds ?? {};
  const kinds = { ...saved };
  for (const [k, on] of Object.entries(req.body.kinds as Record<NotifKind, boolean>)) {
    if (NOTIF_KINDS.find((d) => d.kind === k)?.locked) continue;
    kinds[k as NotifKind] = on;
  }
  if (store.notifPrefs.get(id)) store.notifPrefs.update(id, { kinds });
  else store.notifPrefs.create({ id, kinds });
  res.json({ kinds: prefsOf(id) });
});

notificationsRouter.post('/:id/read', requireAuth, (req, res) => {
  const n = store.notifications.get(req.params.id);
  if (!n || n.userId !== req.user!.id) throw notFound('Notification');
  const updated = store.notifications.update(n.id, { read: true })!;
  res.json(updated);
});

notificationsRouter.post('/mark-all-read', requireAuth, (req, res) => {
  store.notifications.all().filter((n) => n.userId === req.user!.id && !n.read).forEach((n) => store.notifications.update(n.id, { read: true }));
  res.json({ ok: true });
});
