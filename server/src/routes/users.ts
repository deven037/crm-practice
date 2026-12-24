import { oneOf } from '../modules.js';
import { Router } from 'express';
import { asyncRoute, listRecords } from '../lists.js';
import { z } from 'zod';
import { store, newId } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { ApiError, notFound, forbidden, conflict } from '../errors.js';
import { DEMO_BANK_ID } from '../banks.js';
import { demoPasswordHash, hashPassword, passwordProblem } from '../passwords.js';
import { userCreateSchema, userUpdateSchema } from '../schemas/user.js';
import { User } from '../types.js';
import { newInvite, publicUser } from '../userView.js';
import { UNUSABLE_PASSWORD } from '../passwords.js';
import { notify } from '../notify.js';
import { isDone } from '../sla.js';
import { branchedModules } from '../access.js';
import { ownModules, stageOf } from '../ownModule.js';
import type { OwnRecord } from '../types.js';

export const usersRouter = Router();

// Names and roles of the bank's people: everyone signed in gets them (bootstrap already does; finding R4).
usersRouter.get('/', requireAuth, asyncRoute(async (req, res) => {
  const result = await listRecords<User>('users', req.query as any);
  res.json({ ...result, data: result.data.map(publicUser) });
}));

usersRouter.get('/:id', requireAuth, (req, res) => {
  const user = store.users.get(req.params.id);
  if (!user) throw notFound('User');
  res.json(publicUser(user));
});

// Adding people is an admin's job: a rep could otherwise make themselves an admin (fix batch 3).
usersRouter.post('/', requireAuth, requireRole('admin'), validateBody(userCreateSchema), (req, res) => {
  const body = req.body as z.infer<typeof userCreateSchema>;
  const email = body.email.trim().toLowerCase();
  if (store.users.all().some((u) => u.email.toLowerCase() === email)) {
    throw conflict('email_taken', 'A user with this email already exists.');
  }
  const id = newId('user');
  const user: User = { id, name: body.name, email: body.email, phone: body.phone, password: UNUSABLE_PASSWORD, role: body.role, active: body.active };
  let inviteToken: string | undefined;

  if (req.user!.bankId === DEMO_BANK_ID) {
    // The public demo bank keeps the practice app's behaviour: the documented demo
    // password when none is given, and no forced change.
    user.password = body.password ? hashPassword(body.password) : demoPasswordHash();
  } else if (body.password) {
    // The admin chose a password for this person: it must meet the rules, and the
    // person has to replace it the first time they sign in.
    const problem = passwordProblem(body.password);
    if (problem) throw new ApiError(422, 'validation_error', problem);
    user.password = hashPassword(body.password);
    user.mustChangePassword = true;
  } else {
    // No password: the person sets their own through a one-time invite link.
    const created = newInvite(req.user!.bankId, id);
    user.invite = created.invite;
    inviteToken = created.token;
  }

  store.users.create(user);
  store.logAudit(req.user!.name, 'user.save', `Saved user ${user.name}`);
  // inviteToken is returned once, here, and cannot be read again.
  res.status(201).json({ ...publicUser(user), ...(inviteToken ? { inviteToken, inviteExpiresAt: user.invite!.expiresAt } : {}) });
});

// A fresh "set your password" link for an existing user: for an invite that expired,
// or for someone who forgot their password. Their current password keeps working
// until the link is used. Admins only.
usersRouter.post('/:id/invite', requireAuth, requireRole('admin'), (req, res) => {
  const user = store.users.get(req.params.id);
  if (!user) throw notFound('User');
  if (req.user!.bankId === DEMO_BANK_ID) throw forbidden('The demo bank does not use invite links.');
  const created = newInvite(req.user!.bankId, user.id);
  store.users.update(user.id, { invite: created.invite });
  store.logAudit(req.user!.name, 'user.invite', `Sent ${user.name} a link to set a password`);
  res.json({ inviteToken: created.token, inviteExpiresAt: created.invite.expiresAt });
});

// Self-service edit (Settings.tsx) is allowed for any role; only admin/rep can
// change someone else's record or change role/active flags.
usersRouter.put(
  '/:id',
  requireAuth,
  (req, _res, next) => {
    if (req.user!.id === req.params.id || req.user!.role === 'admin') return next();
    throw forbidden();
  },
  validateBody(userUpdateSchema),
  (req, res) => {
    const existing = store.users.get(req.params.id);
    if (!existing) throw notFound('User');
    // Only an admin changes someone's sign-in tier or switches them off; people edit their own name and phone.
    const isPrivileged = req.user!.role === 'admin';
    const body = req.body as { name: string; email: string; phone?: string; role?: User['role']; active?: boolean };
    const updated = store.users.update(req.params.id, {
      name: body.name,
      email: body.email,
      phone: body.phone,
      role: isPrivileged ? body.role ?? existing.role : existing.role,
      active: isPrivileged ? body.active ?? existing.active : existing.active,
      // A new sign-in tier set here drops the Setup role, which would no longer match it.
      ...(isPrivileged && body.role && body.role !== existing.role ? { roleId: undefined } : {}),
    })!;
    store.logAudit(req.user!.name, 'user.save', `Saved user ${updated.name}`);
    res.json(publicUser(updated));
  }
);

const placementSchema = z.object({
  roleId: z.string().min(1),
  branchId: z.string().min(1).nullable().default(null),
  teamId: z.string().min(1).nullable().default(null),
});

/**
 * Setup › Users & roles: a person's role (from the published roles), branch and team.
 * The role's sign-in tier becomes the person's `role`; an admin cannot take their own admin away.
 */
usersRouter.put('/:id/placement', requireAuth, requireRole('admin'), validateBody(placementSchema), (req, res) => {
  const user = store.users.get(req.params.id);
  if (!user) throw notFound('User');
  const body = req.body as z.infer<typeof placementSchema>;
  const role = store.roleDefs.get(body.roleId);
  if (!role) throw new ApiError(422, 'validation_error', 'That role does not exist (publish Setup first if it is new).');
  const branch = body.branchId ? store.orgUnits.get(body.branchId) : null;
  if (body.branchId && branch?.kind !== 'branch') throw new ApiError(422, 'validation_error', 'That branch does not exist.');
  const team = body.teamId ? store.orgUnits.get(body.teamId) : null;
  if (body.teamId && (team?.kind !== 'team' || (body.branchId && team.parentId !== body.branchId))) {
    throw new ApiError(422, 'validation_error', 'That team is not in the chosen branch.');
  }
  const tier = role.baseRole ?? (role.id === 'role-admin' ? 'admin' : role.id === 'role-viewer' ? 'viewer' : 'rep');
  if (user.id === req.user!.id && tier !== 'admin') throw conflict('own_admin', 'You cannot take away your own admin access.');
  const newBranch = body.branchId ?? team?.parentId ?? null;
  // Moving a person to another branch does not move their past work (fix batch 4, W2): records still
  // following them by owner are pinned to the branch they belong to now. Records given to them later go with them.
  if ((user.branchId ?? null) !== newBranch) {
    for (const module of branchedModules()) {
      const col = (store as unknown as Record<string, { all: () => { id: string; ownerId?: string | null; branchId?: string | null }[]; update: (id: string, patch: object) => unknown }>)[module];
      for (const r of col.all()) if (r.ownerId === user.id && !r.branchId) col.update(r.id, { branchId: user.branchId ?? null });
    }
  }
  const updated = store.users.update(user.id, {
    roleId: role.id, role: tier, branchId: newBranch, teamId: body.teamId,
  })!;
  store.logAudit(req.user!.name, 'user.placement', `${user.name}: role ${role.name}${branch ? `, branch ${branch.name}` : ''}${team ? `, team ${team.name}` : ''}`);
  res.json(publicUser(updated));
});

/**
 * A person's open work (finding W4): what still needs an owner when they leave.
 * Closed and finished records keep their owner as a record of who did the work.
 */
function openWork(userId: string) {
  const mine = <T extends { ownerId?: string | null }>(rows: T[]) => rows.filter((r) => r.ownerId === userId);
  return {
    leads: mine(store.leads.all()).filter((l) => l.status !== 'Converted' && l.status !== 'Unqualified'),
    deals: mine(store.deals.all()).filter((d) => !/^closed/i.test(d.stage)),
    accounts: mine(store.accounts.all()),
    tickets: mine(store.tickets.all()).filter((tk) => !isDone(tk.status)),
    quotes: mine(store.quotes.all()).filter((q) => q.status === 'Draft' || q.status === 'Sent'),
    tasks: mine(store.tasks.all()).filter((tk) => !tk.completed),
    ...Object.fromEntries(ownModules().map((m) => [m.id, mine(store[m.id as 'ownRecords'].all()).filter((r) => !m.stages.length || stageOf(m, r.stage)?.kind === 'open')])) as Record<string, OwnRecord[]>,
  };
}

const counts = (work: ReturnType<typeof openWork>) => Object.fromEntries(Object.entries(work).map(([k, rows]) => [k, rows.length]));

usersRouter.get('/:id/open-work', requireAuth, requireRole('admin'), (req, res) => {
  const user = store.users.get(req.params.id);
  if (!user) throw notFound('User');
  res.json(counts(openWork(user.id)));
});

/** Hands a person's open work to someone else, and tells them. */
function handOver(from: User, toId: string, by: string, byId?: string) {
  const to = store.users.get(toId);
  if (!to || to.active === false) throw notFound('Person to hand over to');
  if (to.id === from.id) throw conflict('same_person', 'Pick someone else to take the work.');
  const work = openWork(from.id);
  const update = (col: { update: (id: string, patch: object) => unknown }, rows: { id: string }[]) => rows.forEach((r) => col.update(r.id, { ownerId: to.id }));
  update(store.leads, work.leads);
  update(store.deals, work.deals);
  update(store.accounts, work.accounts);
  update(store.tickets, work.tickets);
  update(store.quotes, work.quotes);
  update(store.tasks, work.tasks);
  for (const m of ownModules()) update(store[m.id as 'ownRecords'], work[m.id as 'tasks']);
  const moved = counts(work);
  const ownNames = new Map(ownModules().map((m) => [m.id, m.name.toLowerCase()]));
  const total = Object.values(moved).reduce((s, n) => s + n, 0);
  if (total) {
    const what = Object.entries(moved).filter(([, n]) => n).map(([k, n]) => `${n} ${n === 1 ? oneOf(k) : ownNames.get(k) ?? k}`).join(', ');
    notify([to.id], `${by} handed you ${from.name}'s open work: ${what}`, { kind: 'handover', actorId: byId ?? null, actorName: by, skip: byId });
    store.logAudit(by, 'user.handover', `Handed ${from.name}'s open work to ${to.name}: ${what}`);
  }
  return moved;
}

usersRouter.post('/:id/handover', requireAuth, requireRole('admin'), validateBody(z.object({ toUserId: z.string().min(1) })), (req, res) => {
  const user = store.users.get(req.params.id);
  if (!user) throw notFound('User');
  res.json({ moved: handOver(user, req.body.toUserId, req.user!.name, req.user!.id) });
});

/** Deactivating can hand the person's open work over in the same step ({ handoverTo }). */
usersRouter.post('/:id/toggle-active', requireAuth, requireRole('admin'), (req, res) => {
  const user = store.users.get(req.params.id);
  if (!user) throw notFound('User');
  const handoverTo = typeof req.body?.handoverTo === 'string' && req.body.handoverTo ? req.body.handoverTo : undefined;
  if (handoverTo && (!user.active || req.user!.role !== 'admin')) throw forbidden('Only an admin hands over work, when deactivating someone.');
  const moved = handoverTo ? handOver(user, handoverTo, req.user!.name, req.user!.id) : undefined;
  const updated = store.users.update(user.id, { active: !user.active })!;
  store.logAudit(req.user!.name, 'user.toggle', `${updated.active ? 'Activated' : 'Deactivated'} ${user.name}`);
  res.json({ ...publicUser(updated), moved });
});

// DELETE /api/users/:id?reassignTo=<userId> — 409 with owned-record counts if the
// user owns Leads/Accounts/Deals and no reassignTo is given; self-delete is blocked.
usersRouter.delete('/:id', requireAuth, requireRole('admin'), (req, res) => {
  const target = store.users.get(req.params.id);
  if (!target) throw notFound('User');
  if (target.id === req.user!.id) throw forbidden('You cannot delete your own account.');

  const ownedLeads = store.leads.all().filter((l) => l.ownerId === target.id);
  const ownedAccounts = store.accounts.all().filter((a) => a.ownerId === target.id);
  const ownedDeals = store.deals.all().filter((d) => d.ownerId === target.id);
  const reassignTo = req.query.reassignTo as string | undefined;

  if (ownedLeads.length + ownedAccounts.length + ownedDeals.length > 0) {
    if (!reassignTo) {
      throw conflict('has_owned_records', 'User owns records; reassign before deleting.', {
        leads: ownedLeads.length,
        accounts: ownedAccounts.length,
        deals: ownedDeals.length,
      });
    }
    if (!store.users.get(reassignTo)) throw notFound('Reassignment target user');
    ownedLeads.forEach((l) => store.leads.update(l.id, { ownerId: reassignTo }));
    ownedAccounts.forEach((a) => store.accounts.update(a.id, { ownerId: reassignTo }));
    ownedDeals.forEach((d) => store.deals.update(d.id, { ownerId: reassignTo }));
    for (const m of ownModules()) for (const r of store[m.id as 'ownRecords'].all()) if (r.ownerId === target.id) store[m.id as 'ownRecords'].update(r.id, { ownerId: reassignTo });
  }

  store.users.remove(target.id);
  store.logAudit(
    req.user!.name,
    'user.delete',
    reassignTo ? `Deleted ${target.name}; records reassigned to ${reassignTo}` : `Deleted user ${target.name}`
  );
  res.status(204).end();
});
