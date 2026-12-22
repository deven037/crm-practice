import { Router } from 'express';
import { z } from 'zod';
import { store } from '../db.js';
import { notify, recordLink } from '../notify.js';
import { conflict, forbidden, notFound } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { viewerOf } from '../access.js';
import { canDecide, otherDeciders, policies } from '../ruleEngine.js';
import { ApprovalRequest, BankPolicies } from '../types.js';

/**
 * Maker-checker: changes an approval rule stopped, waiting for a second person.
 * GET ?for=me lists what I may decide; ?mine=1 what I asked for. Approving lets the same
 * change through once (the person who asked makes it again, or the screen retries it).
 */
export const approvalsRouter = Router();
approvalsRouter.use(requireAuth);

const escalated = (a: ApprovalRequest, now = Date.now()) =>
  Boolean(a.escalateRoleId && a.escalateAfterHours && now - Date.parse(a.requestedAt) > a.escalateAfterHours * 3_600_000);

/** Whether approval rules run at all (anyone may read it; the Approvals page and record screens say so). */
approvalsRouter.get('/policy', (_req, res) => {
  res.json(policies());
});

/**
 * Switch maker-checker approvals on or off for the whole bank, at once (not through the Setup draft).
 * Off: approval rules are skipped and changes go straight through. Requests already waiting stay and can
 * still be decided. Admins only; written to the audit log.
 */
approvalsRouter.put('/policy', requireRole('admin'), validateBody(z.object({ approvalsOn: z.boolean() })), (req, res) => {
  const next: BankPolicies = { ...policies(), approvalsOn: req.body.approvalsOn, changedBy: req.user!.name, changedAt: new Date().toISOString() };
  if (store.policies.get('policies')) store.policies.replace('policies', next);
  else store.policies.create(next);
  store.logAudit(req.user!.name, 'approvals.policy', req.body.approvalsOn ? 'Switched approvals on' : 'Switched approvals off: approval rules are skipped');
  res.json(next);
});

approvalsRouter.get('/', (req, res) => {
  const v = viewerOf(req.user!);
  let rows = store.approvals.all();
  if (req.query.mine) rows = rows.filter((a) => a.requestedById === v.id);
  else if (v.role !== 'admin' || req.query.for === 'me') rows = rows.filter((a) => a.status === 'pending' && canDecide(v, a));
  if (typeof req.query.status === 'string') rows = rows.filter((a) => a.status === req.query.status);
  res.json(rows.map((a) => ({ ...a, escalated: a.status === 'pending' && escalated(a), canDecide: a.status === 'pending' && canDecide(v, a) })));
});

function decide(status: 'approved' | 'rejected') {
  return [
    validateBody(z.object({ note: z.string().trim().max(300).default('') })),
    (req: import('express').Request, res: import('express').Response) => {
      const a = store.approvals.get(req.params.id);
      if (!a) throw notFound('Approval');
      if (a.status !== 'pending') throw conflict('already_decided', `This was already ${a.status}.`);
      const v = viewerOf(req.user!);
      const own = a.requestedById === v.id;
      if (own && otherDeciders(a).length) throw forbidden(`Someone else must decide a change you asked for: ${otherDeciders(a).map((u) => u.name).slice(0, 3).join(', ')} can.`);
      if (!canDecide(v, a)) throw forbidden('Your role cannot decide this.');
      if (status === 'rejected' && !req.body.note) throw conflict('reason_needed', 'Say why it is rejected.');
      const updated = store.approvals.update(a.id, { status, decidedBy: req.user!.name, decidedAt: new Date().toISOString(), note: req.body.note || undefined })!;
      notify(
        [a.requestedById],
        `${req.user!.name} ${status} "${a.ruleName}" for ${a.label}${req.body.note ? ` (${req.body.note})` : ''}.${status === 'approved' ? ' It can go ahead now.' : ''}`,
        { link: recordLink(a.module, a.recordId), skip: req.user!.id, kind: 'decided', actorId: req.user!.id, actorName: req.user!.name, recordModule: a.module, recordId: a.recordId },
      );
      store.logAudit(req.user!.name, `approval.${status}`, `${status === 'approved' ? 'Approved' : 'Rejected'} ${a.ruleName} (${a.label})${own ? ': their own request, as nobody else can decide it' : ''}`);
      res.json(updated);
    },
  ];
}

approvalsRouter.post('/:id/approve', ...decide('approved'));
approvalsRouter.post('/:id/reject', ...decide('rejected'));

/** The person who asked can take it back while it waits. */
approvalsRouter.post('/:id/cancel', (req, res) => {
  const a = store.approvals.get(req.params.id);
  if (!a) throw notFound('Approval');
  if (a.requestedById !== req.user!.id) throw forbidden('Only the person who asked can take it back.');
  if (a.status !== 'pending') throw conflict('already_decided', `This was already ${a.status}.`);
  res.json(store.approvals.update(a.id, { status: 'cancelled', decidedAt: new Date().toISOString() }));
});
