import { moduleOf } from '../modules.js';
import { NextFunction, Request, Response } from 'express';
import { newId, store } from '../db.js';
import { ApiError, conflict, forbidden, notFound } from '../errors.js';
import { GuardedModule, Viewer, branchOfUser, can, inScope, keepsBranch, levelOf, shapeRecord, viewerOf, writableCustomFields } from '../access.js';
import { nextAutoNumber } from '../fieldValues.js';
import { applyLayoutRules, checkCustomFields, checkListRules, checkPicklists, checkPicklistValue, checkRecordType } from '../fieldChecks.js';
import { Change, STAGE_FIELD, judge } from '../ruleEngine.js';
import { ApprovalRequest, CustomFieldModule, LinkedModule, User } from '../types.js';
import { requireAuth } from './auth.js';
import { recordChanges } from '../fieldHistory.js';
import { admins, notify, peopleInRoles, recordLink } from '../notify.js';
import { recordSystemActivity } from '../routes/activities.js';
import { type OwnModule, ownModule } from '../ownModule.js';
import { branchFor, checkName, checkStage, checkUnique, clearLinks, keepLocked, refuseIfNeeded, startValues, tellStage } from '../ownRecords.js';

type Rec = { id: string } & Record<string, unknown>;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by recordGuard: the records of the module this person may see, for lists worked out in SQL (lists.ts). */
      listAccess?: import('../lists.js').ListAccess;
    }
  }
}

const collection = (module: string) =>
  (store as unknown as Record<string, { get: (id: string) => Rec | undefined; all: () => Rec[]; update: (id: string, patch: Record<string, unknown>) => Rec | undefined }>)[module];

/** Shapes every record in a JSON answer: one record, a list, or a page of a list. */
function shapeAnswers(res: Response, v: Viewer, module: string) {
  const send = res.json.bind(res);
  res.json = (body: unknown) => {
    const one = (x: unknown) => (x && typeof x === 'object' && 'id' in (x as object) ? shapeRecord(v, module, x as Rec) : x);
    if (Array.isArray(body)) return send(body.map(one));
    if (body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data)) {
      return send({ ...(body as object), data: (body as { data: unknown[] }).data.map(one) });
    }
    return send(one(body));
  };
}

const label = (r: Rec) => String(r.name ?? r.subject ?? r.title ?? r.quoteNumber ?? r.id);

/** Runs `fn` with the answer once the route has saved without an error, before it is sent (so it is saved too). */
function afterSave(res: Response, fn: (body: unknown) => void) {
  const send = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode < 400) {
      try { fn(body); } catch (e) { console.error('After-save step failed', e); }
    }
    return send(body);
  };
}

/** Runs `fn` once a delete has gone through, before the answer is sent (so what it changes is saved with it). */
function afterDelete(res: Response, gone: () => boolean, fn: () => void) {
  const end = res.end.bind(res) as (...args: unknown[]) => Response;
  let done = false;
  res.end = ((...args: unknown[]) => {
    if (!done && res.statusCode < 400 && gone()) { done = true; try { fn(); } catch (e) { console.error('After-delete step failed', e); } }
    return end(...args);
  }) as typeof res.end;
}

/** Puts a new lead, or a ticket about a customer, on the customer's activity timeline (finding A4). */
function createdActivity(module: string, r: Rec, req: Request) {
  const who = req.user!.name;
  if (module === 'leads') {
    recordSystemActivity(req, 'Lead update', `${who} added the lead ${label(r)}`, 'leads', r.id);
  } else if (module === 'tickets' && (r.contactId || r.accountId)) {
    const on: [LinkedModule, string] = r.contactId ? ['contacts', String(r.contactId)] : ['accounts', String(r.accountId)];
    recordSystemActivity(req, 'Ticket update', `${who} opened the ticket “${label(r)}”`, on[0], on[1]);
  }
}

/** Tells the new owner a record was given to them (not when they took it themselves). */
function tellNewOwner(module: string, record: Rec, req: Request, byRule: boolean) {
  const owner = record.ownerId as string | null | undefined;
  if (!owner || owner === req.user!.id) return;
  if (ownModule(module)?.cfg.tellNew === false) return;
  const what = `${moduleOf(module)?.one ?? 'record'} ${label(record)}`;
  notify([owner], byRule ? `New ${what} assigned to you by a rule` : `${req.user!.name} gave you the ${what}`, { link: recordLink(module, record.id), kind: 'assign', actorId: byRule ? null : req.user!.id, actorName: byRule ? null : req.user!.name, recordModule: module, recordId: record.id });
}

/**
 * An approved, unused request lets the change through once. Otherwise a pending request is made
 * (or the one already waiting is returned) and the change stops with 409 approval_needed.
 */
function needApproval(ch: Change, rule: NonNullable<ReturnType<typeof judge>['approval']>, req: Request) {
  const field = STAGE_FIELD[ch.module];
  const action: ApprovalRequest['action'] = ch.kind === 'delete' ? 'delete' : 'stage';
  const to = action === 'stage' && field ? String(ch.next[field] ?? '') : undefined;
  const same = (a: ApprovalRequest & { usedAt?: string }) => a.ruleId === rule.id && a.recordId === ch.next.id && a.action === action && (a.to ?? '') === (to ?? '');
  const all = store.approvals.all() as (ApprovalRequest & { usedAt?: string })[];
  const approved = all.find((a) => same(a) && a.status === 'approved' && !a.usedAt);
  if (approved) {
    store.approvals.update(approved.id, { usedAt: new Date().toISOString() } as Partial<ApprovalRequest>);
    return;
  }
  let pending = all.find((a) => same(a) && a.status === 'pending');
  if (!pending) {
    const ap = rule.then.approval!;
    pending = store.approvals.create({
      id: newId('approval'), ruleId: rule.id, ruleName: rule.name, module: ch.module, recordId: ch.next.id, label: label(ch.next),
      action, field: action === 'stage' ? field : undefined, from: ch.before && field ? String(ch.before[field] ?? '') : undefined, to,
      requestedBy: req.user!.name, requestedById: req.user!.id, requestedAt: new Date().toISOString(),
      approverRoleIds: ap.approverRoleIds, escalateRoleId: ap.escalateRoleId ?? null, escalateAfterHours: ap.escalateAfterHours,
      status: 'pending',
    });
    // Keep the queue bounded: decided requests older than 90 days go.
    const old = Date.now() - 90 * 86_400_000;
    store.approvals.removeMany(store.approvals.all().filter((a) => a.status !== 'pending' && Date.parse(a.decidedAt ?? a.requestedAt) < old).map((a) => a.id));
    store.logAudit(req.user!.name, 'approval.request', `Asked for approval: ${rule.name} (${pending.label})`);
    const deciders = peopleInRoles(ap.approverRoleIds);
    notify(deciders.some((id) => id !== req.user!.id) ? deciders : admins(), `${req.user!.name} asks for approval: ${rule.name} (${pending.label})`, { link: '/approvals', skip: req.user!.id, kind: 'approval', actorId: req.user!.id, actorName: req.user!.name, recordModule: ch.module, recordId: ch.next.id });
  }
  throw new ApiError(409, 'approval_needed', `${rule.name}: sent for approval. It goes ahead once it is approved.`, { approvalId: pending.id });
}

function applyRules(ch: Change, v: Viewer, req: Request, res: Response) {
  const verdict = judge(ch, v);
  if (verdict.blocked) throw new ApiError(422, 'rule_blocked', verdict.blocked.message, { ruleId: verdict.blocked.rule.id, rule: verdict.blocked.rule.name });
  if (verdict.duplicates) {
    if (verdict.duplicates.block) {
      throw new ApiError(409, 'duplicate', `${verdict.duplicates.rule.name}: this looks like a record that already exists.`, { ids: verdict.duplicates.ids });
    }
    res.setHeader('X-Possible-Duplicates', verdict.duplicates.ids.join(','));
    // Import and API callers see the warning in the answer as well (fix batch 3, U2). The saved
    // record is not changed: the answer is a copy with the note on it.
    const note = { rule: verdict.duplicates.rule.name, ids: verdict.duplicates.ids };
    const send = res.json.bind(res);
    res.json = (body: unknown) => send(body && typeof body === 'object' && !Array.isArray(body) && res.statusCode < 400 ? { ...(body as Rec), possibleDuplicates: note } : body);
  }
  if (verdict.approval && ch.kind === 'create') {
    throw new ApiError(422, 'rule_blocked', `${verdict.approval.name} needs approval: create the record at an earlier stage, then move it.`, { ruleId: verdict.approval.id, rule: verdict.approval.name });
  }
  if (verdict.approval) needApproval(ch, verdict.approval, req);
  return verdict;
}

/**
 * A change another route makes to a record (accepting a quote wins its deal): the bank's stage,
 * validation and approval rules apply as they would to a normal save. Throws 422 rule_blocked or
 * 409 approval_needed (after asking for the approval), like a save would.
 */
export function checkRulesFor(ch: Change, req: Request) {
  const verdict = judge(ch, viewerOf(req.user!));
  if (verdict.blocked) throw new ApiError(422, 'rule_blocked', verdict.blocked.message, { ruleId: verdict.blocked.rule.id, rule: verdict.blocked.rule.name });
  if (verdict.approval) needApproval(ch, verdict.approval, req);
}

/** Fills auto-number fields on a new record. */
export function autoNumbers(module: CustomFieldModule, body: Rec) {
  const defs = store.customFieldDefs.all().filter((d) => d.module === module && d.type === 'auto');
  if (!defs.length) return;
  const rt = body.recordTypeId ? store.recordTypes.get(String(body.recordTypeId)) : undefined;
  const cf = { ...((body.customFields as Record<string, unknown>) ?? {}) };
  for (const d of defs) cf[d.key] = nextAutoNumber(d, module, rt?.code ?? '');
  body.customFields = cf;
}

function guard(module: GuardedModule, req: Request, res: Response) {
  const v = viewerOf(req.user!);
  const segs = req.path.split('/').filter(Boolean);
  const col = collection(module);
  const m = module as CustomFieldModule;
  /** Set for a module the bank made: it has rules of its own (ownRecords.ts). */
  const own: OwnModule | undefined = ownModule(module);
  const person = () => store.users.get(v.id) as User;

  if (!segs.length) {
    if (req.method === 'GET') {
      const level = levelOf(v, module, 'view');
      req.listAccess = { kind: 'module', viewer: v, module, level };
      shapeAnswers(res, v, module);
      return;
    }
    if (req.method === 'POST') {
      const level = levelOf(v, module, 'create');
      if (level === 'none') throw forbidden('Your role cannot create these records.');
      const body = (req.body ?? {}) as Rec;
      const autoOwner = own ? startValues(own, body, v) : false;
      body.customFields = writableCustomFields(v, module, body.customFields as Record<string, unknown>, undefined);
      body.customFields = checkCustomFields(m, body.customFields as Record<string, unknown> | undefined, undefined, 'create');
      if (body.customFields === undefined) delete body.customFields;
      checkPicklists(module, body);
      checkRecordType(module, body);
      const recordTypeId = body.recordTypeId as string | undefined;
      delete body.branchId; // set from the owner once saved (W2)
      if (level !== 'all' && 'ownerId' in body === false && module !== 'contacts' && module !== 'products') body.ownerId = v.id;
      const next = { ...body, id: String(body.id ?? '(new)') } as Rec;
      applyLayoutRules(module, v, body, next, undefined);
      checkListRules(module, next);
      if (own) { checkName(own, next); checkUnique(own, next); checkStage(own, next, undefined, person(), ''); }
      const verdict = applyRules({ module: m, next, kind: 'create' }, v, req, res);
      // An owner picked by hand (the form says so) wins over the assignment rules (fix batch 3, L4).
      const ownerChosen = own ? !autoOwner : body.ownerChosen === true && typeof body.ownerId === 'string' && body.ownerId !== '';
      delete body.ownerChosen;
      if (verdict.ownerId && !ownerChosen && module !== 'contacts' && module !== 'products' && own?.cfg.owner !== 'none') body.ownerId = verdict.ownerId;
      // A module that hands new records out may give one to somebody else.
      if (!autoOwner && !inScope(v, module, level, { ...next, ownerId: body.ownerId as string | null })) throw forbidden('You can only create records you own.');
      if (module === 'leads' && body.status === 'Converted') throw new ApiError(422, 'convert_instead', 'A lead becomes Converted only by converting it (Convert lead), which also makes the contact, account and deal.');
      autoNumbers(m, body);
      req.body = body;
      shapeAnswers(res, v, module);
      const byRule = (Boolean(verdict.ownerId) || autoOwner) && !ownerChosen;
      afterSave(res, (saved) => {
        const r = saved as Rec;
        if (!r || typeof r !== 'object' || !('id' in r)) return;
        // The record type is set once, when the record is made (the module routes do not know it).
        if (recordTypeId) { col.update(String(r.id), { recordTypeId }); r.recordTypeId = recordTypeId; }
        // The record belongs to its owner's branch from now on, even if the owner moves later (fix batch 4, W2).
        if (keepsBranch(module)) { const branchId = own ? branchFor(r.ownerId as string | null, v) : branchOfUser(r.ownerId as string | null); col.update(String(r.id), { branchId }); r.branchId = branchId; }
        tellNewOwner(module, r, req, byRule);
        createdActivity(module, r, req);
      });
    }
    return;
  }

  const record = col.get(segs[0]);
  // Paths that are not a record (e.g. /refresh) are the module router's own business.
  if (!record) return;
  if (!can(v, module, 'view', record)) throw notFound('Record');
  shapeAnswers(res, v, module);
  if (req.method === 'GET') return;
  // Taking a record from the team's queue needs no more than being able to work in the module.
  const taking = own?.cfg.owner === 'team' && segs[1] === 'take' && req.method === 'POST';

  if (req.method === 'DELETE') {
    if (!can(v, module, 'delete', record) || (own?.cfg.owner === 'team' && !record.ownerId && levelOf(v, module, 'delete') === 'own')) throw forbidden('Your role cannot delete this record.');
    const cascade = module === 'accounts' && req.query.cascade === 'true';
    const along = (name: 'contacts' | 'deals') => (cascade ? collection(name).all().filter((r) => r.accountId === record.id).map((r) => ({ module: name, id: r.id })) : []);
    refuseIfNeeded([{ module, id: record.id }, ...along('contacts'), ...along('deals')]);
    applyRules({ module: m, next: record, before: record, kind: 'delete' }, v, req, res);
    afterDelete(res, () => !col.get(record.id), () => {
      const entry = store.recycleBin.all().find((e) => (e.module as string) === module && e.record.id === record.id);
      if (entry) clearLinks(entry);
    });
    return;
  }

  if (taking ? levelOf(v, module, 'edit') === 'none' : !can(v, module, 'edit', record)) throw forbidden('Your role cannot change this record.');
  const body = (req.body ?? {}) as Rec;
  if (module === 'leads' && record.status === 'Converted' && segs.length === 1) {
    throw conflict('converted', 'This lead is converted. It is kept as a record of where the customer came from and cannot be changed.');
  }
  if (module === 'leads' && body.status === 'Converted' && record.status !== 'Converted') {
    throw new ApiError(422, 'convert_instead', 'A lead becomes Converted only by converting it (Convert lead), which also makes the contact, account and deal.');
  }
  // Field history and the new owner's bell, once the change is saved.
  const before = structuredClone(record);
  afterSave(res, (saved) => {
    let after = col.get(record.id);
    if (!after) return;
    // What the CRM set and the form never sends survives an edit: the record type, and the branch unless
    // the owner changed (fix batch 4, W2). The module routes replace the whole record on PUT.
    const kept: Record<string, unknown> = {};
    if (before.recordTypeId && !after.recordTypeId) kept.recordTypeId = before.recordTypeId;
    if (keepsBranch(module) && after.ownerId === before.ownerId && before.branchId !== undefined && after.branchId !== before.branchId) kept.branchId = before.branchId;
    if (Object.keys(kept).length) {
      after = col.update(String(record.id), kept) ?? after;
      if (saved && typeof saved === "object") Object.assign(saved, kept);
    }
    recordChanges(module, before, after, { id: req.user!.id, name: req.user!.name });
    if (after.ownerId !== before.ownerId) {
      tellNewOwner(module, after, req, false);
      // Given to someone else: it goes to their branch (W2).
      // Put back in a team's queue, a record stays with the branch it was in.
      if (keepsBranch(module) && !(own && !after.ownerId)) col.update(String(after.id), { branchId: branchOfUser(after.ownerId as string | null) });
    }
    if (own) tellStage(own, before, after, req.user!);
  });
  if (segs.length === 1 && (req.method === 'PUT' || req.method === 'PATCH')) {
    if (own) {
      if (own.cfg.owner === 'none') delete body.ownerId;
      else if (typeof body.ownerId === 'string' && body.ownerId && body.ownerId !== record.ownerId && !store.users.get(body.ownerId)) throw new ApiError(422, 'invalid_value', 'Pick an owner from the list.', { field: 'ownerId' });
      else if ('ownerId' in body && !body.ownerId && own.cfg.owner === 'one') delete body.ownerId;
      if (!body.stage) delete body.stage;
      keepLocked(own, body, record);
    }
    body.customFields = writableCustomFields(v, module, body.customFields as Record<string, unknown>, record.customFields as Record<string, unknown>);
    body.customFields = checkCustomFields(m, body.customFields as Record<string, unknown> | undefined, record.customFields as Record<string, unknown> | undefined, 'update');
    if (body.customFields === undefined) delete body.customFields;
    checkPicklists(module, body, record);
    // The record type stays what it was made with.
    delete body.recordTypeId;
    delete body.branchId; // set by the CRM from the owner, never by the form
    applyLayoutRules(module, v, body, { ...record, ...body, id: record.id } as Rec, record);
    const next = { ...record, ...body, id: record.id } as Rec;
    checkListRules(module, next, record);
    if (!can(v, module, 'edit', next)) throw forbidden('You cannot give this record to someone outside what you may change.');
    if (own) { checkName(own, next); checkUnique(own, next, record); checkStage(own, next, record, person(), String(body.reason ?? '')); }
    applyRules({ module: m, next, before: record, kind: 'update' }, v, req, res);
    req.body = body;
    return;
  }
  // Moves made through a sub-route: /transition, /status.
  const field = STAGE_FIELD[m];
  if (req.method === 'POST' && field && typeof body.status === 'string' && ['transition', 'status'].includes(segs[1] ?? '')) {
    checkPicklistValue(module, field, body.status);
    if (own) checkStage(own, { ...record, [field]: body.status }, record, person(), String(body.reason ?? ''));
    applyRules({ module: m, next: { ...record, [field]: body.status }, before: record, kind: 'update' }, v, req, res);
  }
}

/** Put in front of a module's routes: scopes, field access, auto-numbers and rules. */
export function recordGuard(module: GuardedModule) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') return next();
    requireAuth(req, res, (err?: unknown) => {
      if (err) return next(err);
      try {
        guard(module, req, res);
        next();
      } catch (e) {
        next(e);
      }
    });
  };
}
