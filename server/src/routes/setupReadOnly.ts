import { Router } from 'express';
import { Collection, ListQuery } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { ApiError, notFound } from '../errors.js';

/**
 * Read-only routes for settings that are changed only in Setup (draft, then publish).
 * Writing here would change the live setup behind the draft's back, so every write is refused.
 */
export function setupReadOnlyRouter<T extends { id: string }>(collection: Collection<T>, label: string, area: string): Router {
  const router = Router();
  router.get('/', requireAuth, (req, res) => {
    res.json(collection.list(req.query as ListQuery));
  });
  router.get('/:id', requireAuth, (req, res) => {
    const item = collection.get(req.params.id);
    if (!item) throw notFound(label);
    res.json(item);
  });
  router.all(['/', '/:id'], requireAuth, (_req, res) => {
    res.set('Allow', 'GET');
    throw new ApiError(405, 'use_setup', `${label}s are changed in Setup › ${area}, then published.`);
  });
  return router;
}
