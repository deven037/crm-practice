import { withSystemLists } from '../systemLists.js';
import { createHash, randomUUID } from 'node:crypto';
import { backfillAutoNumbers } from '../fieldValues.js';
import { Router } from 'express';
import { z } from 'zod';
import { store } from '../db.js';
import { ApiError, conflict, notFound } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { formulaName, runFormula } from '../formula.js';
import { STAGE_FIELD, conditionHolds, findDuplicates, inScope, layoutOf, pickOwner, valuesFor } from '../ruleEngine.js';
import { ruleSchema } from '../setupModel.js';
import type { RuleCondition, SetupRule } from '../types.js';
import { allValues } from '../fieldValues.js';
import {
  applySnapshot,
  CORE_FIELDS,
  checkSnapshot,
  diffSnapshots,
  fieldUsage,
  formulaNames,
  liveSettings,
  moduleFields,
  snapshotSchema,
  stableJson,
} from '../setupModel.js';
import { applyModules, carryOwn, moduleFacts, tidySnapshot } from '../ownSetup.js';
import { withModules } from '../ownModule.js';
import { isIn } from '../modules.js';
import { CUSTOM_FIELD_MODULES, CustomFieldModule, SetupDraft, SetupSnapshot, SetupVersion } from '../types.js';

/**
 * Setup's draft and publish. Admins change a private draft of the whole setup (picklists,
 * fields, record types, roles, branches and teams, rules); "Review & publish" runs the checks
 * and makes it live as a new version. The last 20 versions are kept and any can be restored
 * into the draft.
 */
export const setupRouter = Router();
setupRouter.use(requireAuth, requireRole('admin'));

const KEEP_VERSIONS = 20;
const revision = z.object({ revision: z.string().min(1) });

// The stored lists only: standard lists added in code must not make an open draft look out of date.
// Nor may the modules part, for a bank that has none: its drafts are from before there was one.
const liveDigest = () => createHash('sha256').update(stableJson({
  ...liveSettings(), statusCodeSets: store.statusCodeSets.all(), modules: store.modules.all().length ? store.modules.all() : undefined,
})).digest('hex');

function currentRevision() {
  return store.setupDrafts.get('draft')?.revision ?? `published-${store.setupVersions.all()[0]?.number ?? 0}-${liveDigest()}`;
}

function checkRevision(expected: string) {
  if (expected !== currentRevision()) throw conflict('stale_revision', 'Setup was changed somewhere else. Reload Setup before saving.');
}

/** The settings being edited: the draft when there is one, otherwise what is live. */
export function workingSettings(): SetupSnapshot {
  const draft = store.setupDrafts.get('draft')?.settings;
  // A draft started before a standard list existed gets it too (fix batch 3, P4).
  return draft ? tidySnapshot({ ...draft, modules: draft.modules ?? [], statusCodeSets: withSystemLists(draft.statusCodeSets) }) : liveSettings();
}

/**
 * A change made straight to what is live (a layout renamed, a module restored): a draft that was up to
 * date with it still is, and gets a new revision so an open Setup reloads.
 */
export function whileLive<T>(change: () => T): T {
  const wasCurrent = store.setupDrafts.get('draft')?.baseDigest === liveDigest();
  const out = change();
  const draft = store.setupDrafts.get('draft');
  if (draft) store.setupDrafts.seed([{ ...draft, revision: randomUUID(), baseDigest: wasCurrent ? liveDigest() : draft.baseDigest }]);
  return out;
}

/** Runs fn with the modules being edited: a new module's fields can be read and tested before it is published. */
const inDraft = <T>(fn: () => T): T => withModules(workingSettings().modules ?? [], fn);

function saveDraft(settings: SetupSnapshot, by: string): SetupDraft {
  const old = store.setupDrafts.get('draft');
  const draft: SetupDraft & { by?: string; at?: string } = {
    id: 'draft', revision: randomUUID(), settings: tidySnapshot(settings), baseDigest: old?.baseDigest ?? liveDigest(), by, at: new Date().toISOString(),
  };
  store.setupDrafts.seed([draft]);
  return draft;
}

/** Rules (live or in the draft) limited to this layout, by name. */
export function rulesUsingLayout(module: CustomFieldModule, layoutName: string): string[] {
  const draft = store.setupDrafts.get('draft');
  const rules = [...store.setupRules.all(), ...(draft?.settings.setupRules ?? [])];
  const want = layoutName.toLowerCase();
  const uses = (r: SetupRule) => r.module === module && (
    (r.layouts ?? []).some((l) => l.toLowerCase() === want) ||
    r.conditions.some((c) => formulaName(c.field) === 'layout' && (c.value ?? '').split(/,|\bor\b/i).some((v) => v.trim().toLowerCase() === want)));
  return [...new Set(rules.filter(uses).map((r) => r.name))];
}

/**
 * A layout was renamed: rules (live and in the draft) follow it, as records do. The draft keeps
 * counting as up to date with what is live, and gets a new revision so an open Setup reloads.
 */
export function renameLayoutInRules(module: CustomFieldModule, from: string, to: string) {
  const swap = (v: string) => (v.toLowerCase() === from.toLowerCase() ? to : v);
  const fix = (r: SetupRule): SetupRule => r.module !== module ? r : {
    ...r,
    layouts: (r.layouts ?? []).map(swap),
    conditions: r.conditions.map((c) => (formulaName(c.field) === 'layout' && c.value
      ? { ...c, value: c.value.split(',').map((v) => swap(v.trim())).join(', ') } : c)),
  };
  const draft = store.setupDrafts.get('draft');
  const wasCurrent = draft?.baseDigest === liveDigest();
  let liveChanged = false;
  for (const r of store.setupRules.all()) {
    const next = fix(r);
    if (stableJson(next) !== stableJson(r)) { store.setupRules.replace(r.id, next); liveChanged = true; }
  }
  if (draft) {
    const settings = { ...draft.settings, setupRules: draft.settings.setupRules.map(fix) };
    if (stableJson(settings) !== stableJson(draft.settings) || (wasCurrent && liveChanged)) {
      store.setupDrafts.seed([{ ...draft, settings, revision: randomUUID(), baseDigest: wasCurrent ? liveDigest() : draft.baseDigest }]);
    }
  }
}

function draftState() {
  const draft = store.setupDrafts.get('draft') as (SetupDraft & { by?: string; at?: string }) | undefined;
  const settings = draft ? { ...draft.settings, modules: draft.settings.modules ?? [] } : liveSettings();
  return {
    revision: currentRevision(),
    dirty: Boolean(draft),
    by: draft?.by ?? null,
    at: draft?.at ?? null,
    changes: draft ? diffSnapshots(liveSettings(), settings) : [],
    problems: draft ? checkSnapshot(settings) : [],
    settings,
    /** What is live, so a screen can drop one change from the draft. */
    live: draft ? liveSettings() : null,
    /** Each module's own fields (not made in Setup), for counts and pickers. */
    core: withModules(settings.modules ?? [], () => Object.fromEntries([...CUSTOM_FIELD_MODULES, ...(settings.modules ?? []).filter((m) => m.own).map((m) => m.id)].map((m) => [m, CORE_FIELDS[m as CustomFieldModule]]))),
    /** Which own modules are published, how many records each holds and in which stage, and keys already taken. */
    facts: moduleFacts(settings),
  };
}

setupRouter.get('/draft', (_req, res) => {
  res.json(draftState());
});

setupRouter.put('/draft', validateBody(revision.extend({ settings: snapshotSchema })), (req, res) => {
  checkRevision(req.body.revision);
  saveDraft(req.body.settings, req.user!.name);
  res.json(draftState());
});

setupRouter.delete('/draft', validateBody(revision), (req, res) => {
  checkRevision(req.body.revision);
  store.setupDrafts.remove('draft');
  res.sendStatus(204);
});

export function recordVersion(settings: SetupSnapshot, author: string, note: string, changes: SetupVersion['changes']): SetupVersion {
  const number = (store.setupVersions.all()[0]?.number ?? -1) + 1;
  return store.setupVersions.create({
    id: String(number), number, author, note, changes, settings: structuredClone(settings), createdAt: new Date().toISOString(),
  });
}

setupRouter.post('/publish', validateBody(revision.extend({ note: z.string().trim().min(1, 'Say what changed.').max(500) })), (req, res) => {
  checkRevision(req.body.revision);
  const draft = store.setupDrafts.get('draft');
  if (!draft) throw conflict('no_draft', 'There is nothing to publish.');
  if (draft.baseDigest !== liveDigest()) {
    throw conflict('published_settings_changed', 'The live setup changed after this draft was started. Discard the draft and make the changes again.');
  }
  draft.settings = workingSettings();
  const errors = checkSnapshot(draft.settings).filter((p) => p.level === 'error');
  if (errors.length) throw new ApiError(422, 'setup_problems', `Fix ${errors.length} problem${errors.length === 1 ? '' : 's'} before publishing.`, errors);

  const live = liveSettings();
  if (!store.setupVersions.all().length) recordVersion(live, req.user!.name, 'Before first publish', []);
  const version = recordVersion(draft.settings, req.user!.name, req.body.note, diffSnapshots(live, draft.settings));
  applySnapshot(draft.settings);
  applyModules(draft.settings, live, req.user!.name);
  store.setupDrafts.remove('draft');
  store.setupVersions.removeMany(store.setupVersions.all().slice(KEEP_VERSIONS).map((row) => row.id));
  store.logAudit(req.user!.name, 'setup.publish', `Published Setup version ${version.number}: ${req.body.note}`);
  // A new auto-number field numbers the records that already exist.
  const numbered = backfillAutoNumbers();
  if (numbered) store.logAudit(req.user!.name, 'setup.autonumber', `Gave auto-numbers to ${numbered} existing record(s)`);
  res.status(201).json({ ...version, numbered });
});

setupRouter.get('/versions', (_req, res) => {
  res.json(store.setupVersions.all().map(({ settings: _settings, ...metadata }) => metadata));
});

setupRouter.get('/versions/:id', (req, res) => {
  const version = store.setupVersions.get(req.params.id);
  if (!version) throw notFound('Setup version');
  res.json(version);
});

// Restoring opens an editable draft. Ordinary users see the rollback only after it is published.
setupRouter.post('/versions/:id/restore', validateBody(revision), (req, res) => {
  checkRevision(req.body.revision);
  const version = store.setupVersions.get(req.params.id);
  if (!version) throw notFound('Setup version');
  // Versions from before fields, roles etc. were part of Setup keep today's values for those parts.
  saveDraft(carryOwn(structuredClone(version.settings), liveSettings()), req.user!.name);
  res.json(draftState());
});

/* ---------- helpers for the Setup screens (they read the draft) ---------- */

const moduleParam = z.string().max(80).refine((m): m is CustomFieldModule => inDraft(() => isIn('fields', m)), 'That module does not exist.');

/** A module's fields (its own and those made in Setup), with where each is used. */
setupRouter.get('/fields/:module', (req, res) => {
  const module = moduleParam.parse(req.params.module) as CustomFieldModule;
  const s = workingSettings();
  res.json(inDraft(() =>
    moduleFields(module, s.customFieldDefs).map((f) => ({
      ...f,
      def: s.customFieldDefs.find((d) => d.module === module && d.key === f.key) ?? null,
      usedIn: fieldUsage(module, f, s),
    }))
  ));
});

const formulaTest = z.object({
  module: moduleParam,
  formula: z.string().min(1).max(2000),
  /** Try it on a real record... */
  recordId: z.string().max(80).optional(),
  /** ...or on values typed into the tester, by field name. */
  values: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  /** The formula field being edited (it may not read itself). */
  fieldKey: z.string().max(80).optional(),
});

/** The formula editor's live tester. Answers 200 either way: { value } or { error, pos }. */
setupRouter.post('/formula/test', validateBody(formulaTest), (req, res) => inDraft(() => {
  const { module, formula, recordId, values, fieldKey } = req.body as z.infer<typeof formulaTest>;
  const defs = workingSettings().customFieldDefs.filter((d) => d.key !== fieldKey || d.module !== module);
  let base: Record<string, string | number | boolean | null> = {};
  if (recordId) {
    const record = ((store as any)[module] as { get: (id: string) => any }).get(recordId);
    if (!record) throw notFound('Record');
    base = allValues(module as CustomFieldModule, record, defs);
  } else {
    for (const name of formulaNames(module as CustomFieldModule, defs)) base[name] = null;
  }
  const merged: Record<string, string | number | boolean | null> = {};
  const fields = moduleFields(module as CustomFieldModule, defs);
  for (const f of fields) merged[f.key] = base[f.key] ?? null;
  for (const [k, v] of Object.entries(values ?? {})) {
    const f = fields.find((x) => formulaName(x.key) === formulaName(k) || formulaName(x.label) === formulaName(k));
    merged[f?.key ?? k] = v;
  }
  // Labels too, so "Loan amount" and loan_amount both work.
  for (const f of fields) merged[f.label] = merged[f.key];
  res.json(runFormula(formula, merged));
}));

const ruleTest = z.object({ rule: ruleSchema, recordId: z.string().min(1).max(80) });

/**
 * "Test it on a record": how a rule (as drafted) treats a real record. Nothing is saved.
 * A stage rule is tried as if the record were moving into (or out of) its stage.
 */
setupRouter.post('/rules/test', validateBody(ruleTest), (req, res) => inDraft(() => {
  const { rule, recordId } = req.body as z.infer<typeof ruleTest>;
  const record = ((store as any)[rule.module] as { get: (id: string) => any }).get(recordId);
  if (!record) throw notFound('Record');
  const values = valuesFor(rule.module, record);
  const field = STAGE_FIELD[rule.module];
  const extra: Record<string, string> = {};
  if (rule.when.stage) { extra.newstage = rule.when.event === 'stage-enter' ? rule.when.stage : String(field ? record[field] ?? '' : ''); extra.newstatus = extra.newstage; }
  const all = { ...values, ...extra } as Record<string, string | number | boolean | null>;
  const conds = rule.conditions.map((c: RuleCondition) => {
    const have = all[formulaName(c.field)];
    return { field: c.field, op: c.op, value: c.value ?? '', have: have === null || have === undefined || have === '' ? '(empty)' : String(have), pass: conditionHolds(rule.module, values, c, extra) };
  });
  // A rule for chosen layouts first checks the record's layout.
  const scope = rule.layouts.length
    ? [{ field: 'Layout', op: 'is one of', value: rule.layouts.join(', '), have: layoutOf(rule.module, record) || '(none)', pass: inScope(rule, record) }]
    : [];
  const checks = [...scope, ...conds];
  let formula: { pass: boolean; error?: string } | null = null;
  if (rule.formula) {
    const r = runFormula(rule.formula, all);
    formula = 'error' in r ? { pass: false, error: r.error } : { pass: Boolean(r.value) && r.value !== 'false' };
  }
  const applies = checks.every((c) => c.pass) && (!formula || formula.pass);
  const t = rule.then;
  let verdict = 'Rule does not apply; nothing happens.';
  if (applies) {
    if (t.block) verdict = `Blocked: ${t.block.message}`;
    else if (t.approval) verdict = 'Waits for approval before it goes ahead.';
    else if (t.duplicate) {
      const ids = findDuplicates({ module: rule.module, next: record, kind: 'update' }, t.duplicate.fields, t.duplicate.match);
      verdict = ids.length ? `${t.duplicate.action === 'block' ? 'Blocked' : 'Warned'}: looks like ${ids.length} other record${ids.length === 1 ? '' : 's'}.` : 'No duplicates found.';
    } else if (t.assign) {
      const owner = pickOwner(rule, rule.module);
      verdict = owner ? `Assigned to ${store.users.get(owner)?.name ?? owner}.` : 'Nobody to assign to (the team is empty).';
    }
  }
  res.json({ checks, formula, applies, blocks: applies && Boolean(t.block), verdict });
}));

/** The checks Review & publish shows, on the current draft. */
setupRouter.get('/checks', (_req, res) => {
  res.json(checkSnapshot(workingSettings()));
});
