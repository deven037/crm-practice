import { Router } from 'express';
import { asyncRoute, listRecords } from '../lists.js';
import { store } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { notFound } from '../errors.js';

/** Each person sees and clears only their own bell items. */
export const notificationsRouter = Router();

notificationsRouter.get('/', requireAuth, asyncRoute(async (req, res) => {
  res.json(await listRecords('notifications', { ...(req.query as any), userId: req.user!.id }));
}));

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
