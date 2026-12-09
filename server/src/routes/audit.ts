import { Router } from 'express';
import { asyncRoute, listRecords } from '../lists.js';
import { store } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

export const auditRouter = Router();

// Read-only: entries are written internally by other routes only, never via POST/PUT/DELETE here.
auditRouter.get('/', requireAuth, requireRole('admin', 'rep'), asyncRoute(async (req, res) => {
  res.json(await listRecords('audit', req.query as any));
}));
