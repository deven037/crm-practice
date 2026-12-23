import { oneOf } from '../modules.js';
import { Router } from 'express';
import { store } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { isOwnKey, moduleOf } from '../modules.js';
import { isModuleEntry, recordCount, restoreModule } from '../ownSetup.js';
import { liveSettings } from '../setupModel.js';
import { recordVersion, whileLive } from './setup.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { BIN_DAYS, purgeBin, removeForGood, restoreFromBin } from '../recycleBin.js';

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
      withIt: (rest.module as string) === 'modules' ? recordCount(_record.id) : related.length,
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
  if (isModuleEntry(entry)) {
    const def = whileLive(() => restoreModule(entry));
    const n = recordCount(def.id);
    recordVersion(liveSettings(), req.user!.name, `Brought ${def.name} back from the recycle bin`, [{ change: 'add', area: 'Modules', name: def.name }]);
    store.logAudit(req.user!.name, 'recycleBin.restore', `Restored the module ${def.name} with ${n} record${n === 1 ? '' : 's'}`);
    return res.json({ restored: 1 + n, skipped: 0 });
  }
  if (isOwnKey(entry.module) && !moduleOf(entry.module)) throw conflict('module_deleted', 'The module this record belongs to is deleted. Restore the module first.');
  const result = restoreFromBin(entry);
  store.logAudit(req.user!.name, 'recycleBin.restore', `Restored ${oneOf(entry.module)} ${entry.label}`);
  res.json(result);
});

recycleBinRouter.delete('/:id', (req, res) => {
  const entry = store.recycleBin.get(req.params.id);
  if (!entry) throw notFound('Deleted record');
  removeForGood([entry.id]);
  store.logAudit(req.user!.name, 'recycleBin.delete', isModuleEntry(entry) ? `Deleted the module ${entry.label} and its records for good` : `Deleted ${oneOf(entry.module)} ${entry.label} for good`);
  res.status(204).end();
});
