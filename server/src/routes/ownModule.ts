import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { store } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { recordGuard } from '../middleware/recordGuard.js';
import { validateBody } from '../middleware/validate.js';
import { isOwnKey } from '../modules.js';
import { type OwnModule, ownModule } from '../ownModule.js';
import { moved, newRecordId, nextName } from '../ownRecords.js';
import { deleteImpact } from '../deleteImpact.js';
import { toBin } from '../recycleBin.js';
import { levelOf, viewerOf } from '../access.js';
import { recordSystemActivity } from './activities.js';
import { crudRouter } from './crud.js';
import type { BinEntry, OwnRecord } from '../types.js';

/**
 * Records of the modules a bank made itself (design/v3/modules.html), at /api/x_<module>: the same addresses
 * and answers as every built-in module. recordGuard has already checked access, fields, stages and rules.
 */
const values = z.record(z.union([z.string().max(5000), z.number(), z.boolean(), z.null(), z.array(z.string().max(200)).max(100)])).optional();
const createSchema = z.object({
  name: z.string().trim().max(200).optional(),
  stage: z.string().max(120).nullable().optional(),
  ownerId: z.string().max(80).nullable().optional(),
  layoutName: z.string().max(120).nullable().optional(),
  nextStep: z.string().trim().max(500).optional(),
  customFields: values,
});
const updateSchema = createSchema.extend({ reason: z.string().trim().max(300).optional() });

const mine = (req: Request): OwnModule => ownModule(req.baseUrl.split('/').pop())!;
const onTimeline = (req: Request, m: OwnModule, r: OwnRecord, text: string) => recordSystemActivity(req, 'Record update', `${req.user!.name} ${text}`, m.id as never, r.id);

function routerFor(key: string): Router {
  const collection = store[key as 'ownRecords'];
  const router: Router = crudRouter<OwnRecord>({
    collection, entityLabel: 'Record', auditAction: 'record', createSchema, updateSchema,
    buildCreate: (body, req) => {
      const m = mine(req), at = new Date().toISOString();
      const r: OwnRecord = {
        id: newRecordId(), module: key, name: m.by === 'number' ? nextName(m) : body.name,
        stage: body.stage ?? null, stageAt: body.stage ? at : null, ownerId: body.ownerId ?? null, layoutName: body.layoutName ?? null,
        nextStep: m.cfg.next ? body.nextStep ?? '' : '', stageHistory: body.stage ? [{ stage: body.stage, at, by: req.user!.name }] : [],
        createdById: req.user!.id, createdAt: at, updatedAt: at, customFields: body.customFields ?? {},
      };
      return r;
    },
    buildUpdate: (body, id, req) => {
      const m = mine(req), old = collection.get(id)!;
      const { reason = '', stage, ...rest } = body as z.infer<typeof updateSchema>;
      const next = { ...old, ...rest, customFields: rest.customFields ?? old.customFields, updatedAt: new Date().toISOString() } as OwnRecord;
      if (!stage || stage === old.stage) return next;
      onTimeline(req, m, old, `moved ${old.name} to ${stage}`);
      return moved(next, stage, req.user!.name, reason);
    },
  });

  /** A move on the board or the stage path. */
  router.post('/:id/transition', requireAuth, requireRole('admin', 'rep'), validateBody(z.object({ status: z.string().min(1).max(120), reason: z.string().trim().max(300).default('') })), (req, res) => {
    const m = mine(req), old = collection.get(req.params.id);
    if (!old) throw notFound('Record');
    const next = { ...moved(old, req.body.status, req.user!.name, req.body.reason), updatedAt: new Date().toISOString() };
    collection.replace(old.id, next);
    if (next.stage !== old.stage) onTimeline(req, m, next, `moved ${next.name} from ${old.stage ?? 'no stage'} to ${next.stage}`);
    res.json(next);
  });

  /** "Take it": a record waiting in the team's queue becomes this person's. */
  router.post('/:id/take', requireAuth, requireRole('admin', 'rep'), (req, res) => {
    const old = collection.get(req.params.id);
    if (!old) throw notFound('Record');
    if (old.ownerId) throw conflict('already_taken', `${store.users.get(old.ownerId)?.name ?? 'Someone'} already took it.`);
    res.json(collection.update(old.id, { ownerId: req.user!.id, updatedAt: new Date().toISOString() }));
  });

  router.delete('/:id', requireAuth, requireRole('admin', 'rep'), (req, res) => {
    const m = mine(req), old = collection.get(req.params.id);
    if (!old) throw notFound('Record');
    const impact = deleteImpact(key, old.id);
    if (impact.needsConfirm && ((req.query.confirm as string) ?? req.body?.confirm) !== 'DELETE') {
      throw conflict('linked_records', `${impact.groups.filter((g) => g.changes).map((g) => g.label).join(', ')} would lose the link to this ${m.one.toLowerCase()}. Resend with confirm=DELETE.`);
    }
    toBin(key as BinEntry['module'], old, old.name, req.user!.name);
    collection.remove(old.id);
    store.logAudit(req.user!.name, 'record.delete', `Deleted ${m.one.toLowerCase()} ${old.name}`);
    res.status(204).end();
  });
  return router;
}

const routers = new Map<string, Router>();
/** Every address no built-in route took: a module of this bank, or nothing. */
export function ownModuleRoutes(req: Request, res: Response, next: NextFunction) {
  const key = req.params.module;
  if (!isOwnKey(key)) return next();
  requireAuth(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (!ownModule(key)) return next(notFound('Module'));
    recordGuard(key as never)(req, res, (e?: unknown) => {
      if (e) return next(e);
      if (!routers.has(key)) routers.set(key, routerFor(key));
      return routers.get(key)!(req, res, next);
    });
  });
}

/** The bank's modules a person may open, and what it renamed or hid. Admins change them in Setup › Modules. */
export function modulesFor(req: Request) {
  const v = viewerOf(req.user!);
  return store.modules.all().filter((m) => !m.own || levelOf(v, m.id, 'view') !== 'none');
}
export const modulesRouter = Router();
modulesRouter.get('/', requireAuth, (req, res) => { const data = modulesFor(req); res.json({ data, page: 1, pageSize: 100, total: data.length, totalPages: 1 }); });
