import { Request, Router } from 'express';
import { ZodSchema } from 'zod';
import { Collection, ListQuery } from '../db.js';
import { asyncRoute, listRecords } from '../lists.js';
import { store } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { notFound } from '../errors.js';
import { deleteImpact } from '../deleteImpact.js';
import { CustomFieldDef, Role } from '../types.js';
import { fieldAccess, mask, viewerOf } from '../access.js';

/**
 * Shared GET-list/GET-one/POST/PUT pattern for a resource. DELETE is intentionally
 * left to each resource's own route file, since delete business rules vary widely
 * (cascade-vs-unlink, confirmation gates, dependent-record cleanup).
 */
export function crudRouter<T extends { id: string }>(opts: {
  collection: Collection<T>;
  entityLabel: string; // e.g. "Lead" — used in 404 messages and audit details
  auditAction: string; // e.g. "lead" -> lead.create / lead.update
  createSchema: ZodSchema;
  updateSchema?: ZodSchema; // defaults to createSchema (full-replace semantics)
  buildCreate: (body: any, req: Request) => T;
  buildUpdate?: (body: any, id: string, req: Request) => T; // defaults to { ...body, id }
  mutateRoles?: Role[];
  describe?: (item: T) => string; // for audit detail strings; defaults to item.id
}) {
  const router = Router();
  const roles = opts.mutateRoles ?? (['admin', 'rep'] as Role[]);
  const describe = opts.describe ?? ((item: T) => (item as any).name ?? (item as any).id);

  router.get('/', requireAuth, asyncRoute(async (req, res) => {
    res.json(await listRecords<T>(opts.collection.collectionName, req.query as ListQuery, req.listAccess));
  }));

  router.get('/:id', requireAuth, (req, res) => {
    const item = opts.collection.get(req.params.id);
    if (!item) throw notFound(opts.entityLabel);
    res.json(item);
  });

  /** What deleting this record would touch, for the delete dialog (deleteImpact.ts). */
  router.get('/:id/delete-check', requireAuth, (req, res) => {
    const item = opts.collection.get(req.params.id);
    if (!item) throw notFound(opts.entityLabel);
    res.json(deleteImpact(opts.collection.collectionName, item.id));
  });

  /**
   * Field-level history of this record, newest first (fieldHistory.ts). Custom fields the
   * person cannot see are left out, masked ones are masked.
   */
  router.get('/:id/field-history', requireAuth, (req, res) => {
    const item = opts.collection.get(req.params.id);
    if (!item) throw notFound(opts.entityLabel);
    const module = opts.collection.collectionName;
    const v = viewerOf(req.user!);
    const defs = new Map((store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === module).map((d) => [d.key, d]));
    const rows = store.fieldHistory.all()
      .filter((h) => h.module === module && h.recordId === item.id)
      .sort((a, b) => b.at.localeCompare(a.at))
      .map((h) => ({
        ...h,
        changes: h.changes.flatMap((c) => {
          if (!c.field.startsWith('customFields.')) return [c];
          const def = defs.get(c.field.slice('customFields.'.length));
          const access = def ? fieldAccess(v, def) : 'edit';
          if (access === 'hidden') return [];
          return access === 'masked' ? [{ ...c, from: c.from === null ? null : mask(c.from), to: c.to === null ? null : mask(c.to) }] : [c];
        }),
      }))
      .filter((h) => h.changes.length);
    res.json(rows);
  });

  router.post('/', requireAuth, requireRole(...roles), validateBody(opts.createSchema), (req, res) => {
    const item = opts.buildCreate(req.body, req);
    opts.collection.create(item);
    store.logAudit(req.user!.name, `${opts.auditAction}.create`, `Created ${opts.entityLabel.toLowerCase()} ${describe(item)}`);
    res.status(201).json(item);
  });

  router.put(
    '/:id',
    requireAuth,
    requireRole(...roles),
    validateBody(opts.updateSchema ?? opts.createSchema),
    (req, res) => {
      const built = opts.buildUpdate
        ? opts.buildUpdate(req.body, req.params.id, req)
        : ({ ...req.body, id: req.params.id } as T);
      const updated = opts.collection.replace(req.params.id, built);
      if (!updated) throw notFound(opts.entityLabel);
      store.logAudit(req.user!.name, `${opts.auditAction}.update`, `Updated ${opts.entityLabel.toLowerCase()} ${describe(updated)}`);
      res.json(updated);
    }
  );

  return router;
}
