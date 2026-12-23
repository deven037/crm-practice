import { Request, Router } from 'express';
import { z } from 'zod';
import { newId, store } from '../db.js';
import { ApiError, notFound } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  bankPrefs, isManager, isStandard, limitProblem, prefsOf, savePrefs, standardModule, standardViewIds,
  viewBodySchema, viewProblems, viewVisible,
} from '../viewModel.js';
import { inModules } from '../moduleParam.js';
import { SavedView, SavedViewBody, User } from '../types.js';

/**
 * Saved views (Phase 4). Everyone keeps private views; managers and admins share with roles and branches;
 * only admins share with the whole bank. Admins see, change and delete every view. Standard views live in the
 * browser: here admins only hide them from roles, and people may pick them as their default.
 */
export const viewsRouter = Router();

const me = (req: Request): User => {
  const u = store.users.get(req.user!.id) as User | undefined;
  if (!u) throw notFound('User');
  return u;
};
function load(id: string): SavedView {
  const v = store.savedViews.get(id) as SavedView | undefined;
  if (!v) throw notFound('View');
  return v;
}
/** Only the owner changes a view; admins may change any. */
function editable(v: SavedView, u: User) {
  if (v.ownerId !== u.id && u.role !== 'admin') throw new ApiError(403, 'not_your_view', `“${v.name}” belongs to ${v.ownerName}. Copy it to make your own.`);
}
function check(b: SavedViewBody, selfId: string | null, owner: User, actor: User) {
  // An admin changing someone else's view is checked as the admin (they may share it wider than its owner could).
  const problems = viewProblems(b, selfId, actor.role === 'admin' ? actor : owner);
  if (problems.length) throw new ApiError(422, 'view_problems', problems[0], { problems });
  const full = limitProblem(b, owner.id, selfId);
  if (full) throw new ApiError(422, 'view_limit', full);
}
const isMgr = (u: User) => isManager(u);

// GET /api/views — the views this person may pick, their own choices and the standard views hidden from their role.
viewsRouter.get('/', requireAuth, (req, res) => {
  const u = me(req);
  const roleId = u.roleId ?? `role-${u.role}`;
  const hidden = bankPrefs().stdHidden;
  res.json({
    views: (store.savedViews.all() as SavedView[]).filter((v) => viewVisible(v, u)),
    prefs: prefsOf(u.id),
    // Admins see every standard view (so they can show one again), with the roles it is hidden from.
    stdHidden: u.role === 'admin' ? hidden : Object.fromEntries(Object.entries(hidden).filter(([, roles]) => roles.includes(roleId))),
    canShare: isMgr(u),
    canShareAll: u.role === 'admin',
  });
});

// POST /api/views — a new view, owned by the person making it.
viewsRouter.post('/', requireAuth, validateBody(viewBodySchema), (req, res) => {
  const u = me(req);
  const b = req.body as SavedViewBody;
  check(b, null, u, u);
  const now = new Date().toISOString();
  const v: SavedView = { ...b, id: newId('view'), ownerId: u.id, ownerName: u.name, createdAt: now, updatedAt: now };
  store.savedViews.create(v);
  if (v.share.mode !== 'me') store.logAudit(u.name, 'view.share', `Shared the ${v.mod} view ${v.name}`);
  res.status(201).json(v);
});

// PUT /api/views/prefs — this person's default view for a module (null = none).
viewsRouter.put('/prefs', requireAuth, validateBody(z.object({ mod: inModules('views'), defaultId: z.string().max(80).nullable() })), (req, res) => {
  const u = me(req);
  const { mod, defaultId } = req.body as { mod: string; defaultId: string | null };
  if (defaultId) {
    const ok = isStandard(defaultId) ? standardModule(defaultId) === mod : (() => { const v = store.savedViews.get(defaultId) as SavedView | undefined; return !!v && v.mod === mod && viewVisible(v, u); })();
    if (!ok) throw new ApiError(422, 'view_unknown', 'That view is not one you can pick here.');
  }
  const p = prefsOf(u.id);
  const defaults = { ...p.defaults };
  if (defaultId) defaults[mod] = defaultId; else delete defaults[mod];
  res.json(savePrefs({ ...p, defaults }));
});

// POST /api/views/used — remember when this person last opened a view (for "Last used").
viewsRouter.post('/used', requireAuth, validateBody(z.object({ id: z.string().min(1).max(80) })), (req, res) => {
  const u = me(req);
  const p = prefsOf(u.id);
  // Keep the 200 most recent, so the document never grows without end.
  const used: Record<string, string> = Object.fromEntries(Object.entries<string>({ ...p.used, [req.body.id as string]: new Date().toISOString() }).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 200));
  savePrefs({ ...p, used });
  res.status(204).end();
});

// PUT /api/views/standard/:id — admins hide a standard view from roles (decision 5).
viewsRouter.put('/standard/:id', requireAuth, requireRole('admin'), validateBody(z.object({ hiddenFor: z.array(z.string().min(1).max(120)).max(60) })), (req, res) => {
  const id = req.params.id;
  const mod = standardModule(id);
  if (!mod) throw notFound('Standard view');
  const p = bankPrefs();
  const stdHidden = { ...p.stdHidden };
  const roles = [...new Set(req.body.hiddenFor as string[])];
  if (roles.length) stdHidden[id] = roles; else delete stdHidden[id];
  // Every module keeps at least one standard view for each role.
  for (const r of roles) {
    if (standardViewIds(mod).every((s) => (stdHidden[s] ?? []).includes(r))) throw new ApiError(422, 'view_last_standard', 'Every role keeps at least one standard view in each module.');
  }
  savePrefs({ ...p, stdHidden });
  store.logAudit(req.user!.name, 'view.standard', roles.length ? `Hid the standard view ${id} from ${roles.length} role(s)` : `Showed the standard view ${id} to every role`);
  res.json({ stdHidden });
});

viewsRouter.get('/:id', requireAuth, (req, res) => {
  const v = load(req.params.id);
  if (!viewVisible(v, me(req))) throw notFound('View');
  res.json(v);
});

// PUT /api/views/:id — change a view (owner or admin). The module cannot change.
viewsRouter.put('/:id', requireAuth, validateBody(viewBodySchema), (req, res) => {
  const u = me(req);
  const v = load(req.params.id);
  editable(v, u);
  const b = req.body as SavedViewBody;
  if (b.mod !== v.mod) throw new ApiError(422, 'view_module', 'A view stays in its module. Copy it to make one for another module.');
  const owner = (store.users.get(v.ownerId) as User | undefined) ?? u;
  check(b, v.id, owner, u);
  const next: SavedView = { ...v, ...b, updatedAt: new Date().toISOString() };
  store.savedViews.replace(v.id, next);
  if (next.share.mode !== v.share.mode) store.logAudit(u.name, 'view.share', `Changed who sees the ${v.mod} view ${next.name}`);
  res.json(next);
});

// DELETE /api/views/:id — gone for everyone; people who had it as their default go back to the standard one.
viewsRouter.delete('/:id', requireAuth, (req, res) => {
  const u = me(req);
  const v = load(req.params.id);
  editable(v, u);
  store.savedViews.remove(v.id);
  for (const p of store.viewPrefs.all()) {
    if (p.defaults[v.mod] === v.id) {
      const defaults = { ...p.defaults };
      delete defaults[v.mod];
      store.viewPrefs.replace(p.id, { ...p, defaults });
    }
  }
  if (v.share.mode !== 'me' || v.ownerId !== u.id) store.logAudit(u.name, 'view.delete', `Deleted the ${v.mod} view ${v.name} (${v.ownerName}’s)`);
  res.status(204).end();
});
