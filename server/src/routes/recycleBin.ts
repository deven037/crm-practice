import { oneOf } from '../modules.js';
import { Router } from 'express';
import { store } from '../db.js';
import { notFound } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { BIN_DAYS, purgeBin, restoreFromBin } from '../recycleBin.js';

/** Setup › Recycle bin: records deleted in the last 30 days. Admins only. */
export const recycleBinRouter = Router();
recycleBinRouter.use(requireAuth, requireRole('admin'));

recycleBinRouter.get('/', (req, res) => {
  purgeBin();
  const module = typeof req.query.module === 'string' ? req.query.module : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const now = Date.now();
  const rows = store.recycleBin
    .all()
    .filter((e) => (!module || e.module === module) && (!q || e.label.toLowerCase().includes(q) || e.deletedBy.toLowerCase().includes(q)))
    .map(({ record: _record, related, ...rest }) => ({
      ...rest,
      withIt: related.length,
      daysLeft: Math.max(0, BIN_DAYS - Math.floor((now - Date.parse(rest.deletedAt)) / 86_400_000)),
    }));
  res.json(rows);
});

recycleBinRouter.get('/:id', (req, res) => {
  const entry = store.recycleBin.get(req.params.id);
  if (!entry) throw notFound('Deleted record');
  res.json(entry);
});

recycleBinRouter.post('/:id/restore', (req, res) => {
  const entry = store.recycleBin.get(req.params.id);
  if (!entry) throw notFound('Deleted record');
  const result = restoreFromBin(entry);
  store.logAudit(req.user!.name, 'recycleBin.restore', `Restored ${oneOf(entry.module)} ${entry.label}`);
  res.json(result);
});

recycleBinRouter.delete('/:id', (req, res) => {
  const entry = store.recycleBin.get(req.params.id);
  if (!entry) throw notFound('Deleted record');
  store.recycleBin.remove(entry.id);
  store.logAudit(req.user!.name, 'recycleBin.delete', `Deleted ${oneOf(entry.module)} ${entry.label} for good`);
  res.status(204).end();
});
