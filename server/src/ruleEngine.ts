/**
 * Runs the bank's rules (Setup › Rules) when records are created, saved, moved to a stage or
 * deleted: WHEN <event> IF <all conditions> THEN block / assign / flag duplicates / ask for approval.
 *
 * Before Setup is first published, the 2.x assignment and dedupe rules are read as rules of
 * the same shape, so nothing changes for a bank until it publishes its own.
 */
import { STAGE_FIELDS } from './modules.js';
import { ownModule, stageOf } from './ownModule.js';
import { CORE_FIELDS } from './setupModel.js';
import { store } from './db.js';
import { allValues } from './fieldValues.js';
import { FormulaValue, formulaName, runFormula } from './formula.js';
import { Viewer } from './access.js';
import { BankPolicies, CustomFieldModule, RuleCondition, SetupRule, User } from './types.js';

type Rec = { id: string } & Record<string, unknown>;

/** The field a module's records move through (stages or statuses). */
export const STAGE_FIELD = STAGE_FIELDS;

/** The bank's switches; approvals are on unless an admin switched them off. */
export function policies(): BankPolicies {
  return store.policies.get('policies') ?? { id: 'policies', approvalsOn: true };
}

/** The rules in force: the published ones, or the 2.x rules before Setup is first published. */
export function rulesInForce(): SetupRule[] {
  if (store.setupVersions.all().length || store.setupRules.all().length) {
    return store.setupRules.all().filter((r) => r.active).sort((a, b) => a.order - b.order);
  }
  return legacyRules().filter((r) => r.active);
}

/** The 2.x assignment and dedupe rules in the 3.0 shape (also what Setup shows before its first publish). */
export function legacyRules(): SetupRule[] {
  const assign: SetupRule[] = store.assignmentRules.all().map((r) => ({
    id: `legacy-${r.id}`, kind: 'assignment', module: r.module, name: r.name, active: r.active,
    when: { event: 'create' },
    conditions: r.conditions.map((c) => ({ field: c.field, op: c.operator === 'equals' ? 'is' : 'contains', value: c.value })),
    then: { assign: { method: 'person', userIds: [r.assignTo] } },
    order: r.priority,
  }));
  const dedupe: SetupRule[] = store.dedupeRules.all().map((r, i) => ({
    id: `legacy-${r.id}`, kind: 'duplicate', module: r.module, name: r.name, active: r.active,
    when: { event: 'save' }, conditions: [],
    then: { duplicate: { fields: r.matchFields, match: r.matchType === 'fuzzy' ? 'similar' : 'exact', action: 'warn' } },
    order: 100 + i,
  }));
  return [...assign, ...dedupe];
}

/* ---------- conditions ---------- */

/** "₹1 Cr", "45 lakh", "2.5L", "10,000", "80%" -> numbers. */
export function amountOf(text: string): number | null {
  const m = /(-?[\d,]*\.?\d+)\s*(cr|crore|l|lakh|lac|k|m|mn|million)?\b/i.exec(text.replace(/\p{Sc}|%/gu, ''));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] ?? '').toLowerCase();
  const times = unit.startsWith('cr') ? 1e7 : ['l', 'lakh', 'lac'].includes(unit) ? 1e5 : unit === 'k' ? 1e3 : ['m', 'mn', 'million'].includes(unit) ? 1e6 : 1;
  return n * times;
}

const blank = (v: FormulaValue | undefined) => v === null || v === undefined || v === '';
const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
const list = (s: string | undefined) => (s ?? '').split(/,|\bor\b/i).map((x) => x.trim().toLowerCase()).filter(Boolean);

/** Values by field key and label (spaces etc. ignored), plus "record type" as its name. */
export function valuesFor(module: CustomFieldModule, r: Rec): Record<string, FormulaValue> {
  const raw = allValues(module, r as never);
  const out: Record<string, FormulaValue> = Object.create(null);
  const labels = new Map<string, string>(ownModule(module) ? CORE_FIELDS[module].map((f) => [f.key, f.label]) : []);
  for (const d of store.customFieldDefs.all().filter((x) => x.module === module)) labels.set(d.key, d.label);
  for (const [k, v] of Object.entries(raw)) {
    out[formulaName(k)] = v;
    const label = labels.get(k);
    if (label) out[formulaName(label)] = v;
  }
  const rt = r.recordTypeId ? store.recordTypes.get(String(r.recordTypeId)) : undefined;
  out.recordtype = rt?.name ?? null;
  out.layout = layoutOf(module, r) || null;
  return out;
}

/** The layout a record was made with; records without one use the module's default layout. */
export function layoutOf(module: CustomFieldModule, r: Rec): string {
  if (r.layoutName) return String(r.layoutName);
  return store.pageLayouts.all().find((l) => l.module === module && l.isDefault)?.name ?? '';
}

/** Whether a rule covers this record's layout (no layouts listed = every layout). */
export function inScope(rule: SetupRule, r: Rec): boolean {
  if (!rule.layouts?.length) return true;
  const mine = norm(layoutOf(rule.module, r));
  return rule.layouts.some((l) => norm(l) === mine);
}

function stageIndex(module: CustomFieldModule, value: string): number {
  const field = STAGE_FIELD[module];
  const set = store.statusCodeSets.all().find((s) => s.module === module && s.field === field);
  return set ? set.options.findIndex((o) => o.toLowerCase() === value.toLowerCase()) : -1;
}

export function conditionHolds(module: CustomFieldModule, values: Record<string, FormulaValue>, c: RuleCondition, extra: Record<string, FormulaValue> = {}): boolean {
  const key = formulaName(c.field);
  const v = key in extra ? extra[key] : values[key];
  switch (c.op) {
    case 'is empty': return blank(v);
    case 'is not empty': return !blank(v);
    case 'is': return list(c.value).includes(norm(v));
    case 'is one of': return list(c.value).includes(norm(v));
    case 'is not': return !list(c.value).includes(norm(v));
    case 'contains': return norm(v).includes(norm(c.value));
    case 'is over':
    case 'is under': {
      const a = typeof v === 'number' ? v : amountOf(String(v ?? ''));
      const b = amountOf(c.value ?? '');
      if (a === null || b === null) return false;
      return c.op === 'is over' ? a > b : a < b;
    }
    case 'is before': {
      const si = stageIndex(module, String(v ?? ''));
      const ti = stageIndex(module, c.value ?? '');
      if (si >= 0 && ti >= 0) return si < ti;
      const a = Date.parse(String(v ?? ''));
      const b = Date.parse(c.value ?? '');
      return !Number.isNaN(a) && !Number.isNaN(b) && a < b;
    }
  }
  return false;
}

/** Whether a rule's IF part holds for a record. A formula that cannot be worked out does not hold. */
export function ruleMatches(rule: SetupRule, r: Rec, extra: Record<string, FormulaValue> = {}): boolean {
  const values = valuesFor(rule.module, r);
  if (!rule.conditions.every((c) => conditionHolds(rule.module, values, c, extra))) return false;
  if (rule.formula) {
    const res = runFormula(rule.formula, { ...Object.fromEntries(Object.entries(values)), ...extra });
    return 'value' in res && Boolean(res.value) && res.value !== 'false';
  }
  return true;
}

/* ---------- the save being checked ---------- */

export interface Change {
  module: CustomFieldModule;
  /** The record as it would be saved (for delete: as it is). */
  next: Rec;
  /** The record before (missing on create). */
  before?: Rec;
  kind: 'create' | 'update' | 'delete';
}

/** Which rules a change triggers (WHEN matches), before looking at IF. */
export function triggered(rule: SetupRule, ch: Change): boolean {
  if (rule.module !== ch.module) return false;
  const field = STAGE_FIELD[ch.module];
  const from = field && ch.before ? String(ch.before[field] ?? '') : '';
  const to = field ? String(ch.next[field] ?? '') : '';
  const moved = Boolean(field) && ch.kind !== 'delete' && (ch.kind === 'create' || from !== to);
  switch (rule.when.event) {
    case 'create': return ch.kind === 'create';
    case 'save': return ch.kind !== 'delete';
    case 'delete': return ch.kind === 'delete';
    case 'stage-enter': return moved && norm(to) === norm(rule.when.stage);
    case 'stage-leave': return ch.kind === 'update' && moved && norm(from) === norm(rule.when.stage);
  }
  return false;
}

/** "New stage" in a condition means where the record is going. */
function extraFor(ch: Change): Record<string, FormulaValue> {
  const field = STAGE_FIELD[ch.module];
  if (!field) return {};
  return { newstage: String(ch.next[field] ?? ''), newstatus: String(ch.next[field] ?? ''), oldstage: ch.before ? String(ch.before[field] ?? '') : '' };
}

export interface Verdict {
  /** Validation or stage rule that stops the save. */
  blocked?: { rule: SetupRule; message: string };
  /** Approval rule whose approval is still missing. */
  approval?: SetupRule;
  /** The owner an assignment rule gives a new record. */
  ownerId?: string;
  /** Records that look the same. */
  duplicates?: { rule: SetupRule; ids: string[]; block: boolean };
}

export function judge(ch: Change, who: Viewer): Verdict {
  const out: Verdict = {};
  const extra = extraFor(ch);
  const approvalsOn = policies().approvalsOn;
  for (const rule of rulesInForce()) {
    // Approvals switched off bank-wide (Setup › Rules): the change goes straight through.
    if (rule.kind === 'approval' && !approvalsOn) continue;
    if (!triggered(rule, ch) || !inScope(rule, ch.next) || !ruleMatches(rule, ch.next, extra)) continue;
    if ((rule.kind === 'validation' || rule.kind === 'stage') && rule.then.block && !out.blocked) {
      if (!rule.then.block.exceptRoleIds?.includes(who.roleId)) out.blocked = { rule, message: rule.then.block.message };
    }
    if (rule.kind === 'approval' && rule.then.approval && !out.approval) out.approval = rule;
    if (rule.kind === 'assignment' && rule.then.assign && ch.kind === 'create' && !out.ownerId) {
      const owner = pickOwner(rule, ch.module);
      if (owner) out.ownerId = owner;
    }
    if (rule.kind === 'duplicate' && rule.then.duplicate && !out.duplicates) {
      const ids = findDuplicates(ch, rule.then.duplicate.fields, rule.then.duplicate.match);
      if (ids.length) out.duplicates = { rule, ids, block: rule.then.duplicate.action === 'block' };
    }
  }
  return out;
}

/* ---------- assignment ---------- */

/** Who gets a new record: one person, or round robin / least busy over a team or a list. */
export function pickOwner(rule: SetupRule, module: CustomFieldModule): string | null {
  const a = rule.then.assign!;
  const active = (store.users.all() as User[]).filter((u) => u.active);
  const people = a.teamId ? active.filter((u) => u.teamId === a.teamId) : active.filter((u) => a.userIds?.includes(u.id));
  const ids = people.map((u) => u.id);
  if (!ids.length) return null;
  if (a.method === 'person' || ids.length === 1) return ids[0];
  const rows = (store as unknown as Record<string, { all: () => Rec[] }>)[module].all();
  if (a.method === 'least-busy') {
    const field = STAGE_FIELD[module];
    const mine = ownModule(module);
    const open = (r: Rec) => !field || mine ? !mine?.stages.length || stageOf(mine, r.stage)?.kind === 'open' : !/^closed|converted|resolved|completed|cancelled/i.test(String(r[field] ?? ''));
    const load = (id: string) => rows.filter((r) => r.ownerId === id && open(r)).length;
    return [...ids].sort((x, y) => load(x) - load(y) || ids.indexOf(x) - ids.indexOf(y))[0];
  }
  // Round robin: whoever got a record of this module longest ago (never = first).
  const last = (id: string) => Math.max(0, ...rows.filter((r) => r.ownerId === id).map((r) => Date.parse(String(r.createdAt ?? '')) || 0));
  return [...ids].sort((x, y) => last(x) - last(y) || ids.indexOf(x) - ids.indexOf(y))[0];
}

/* ---------- duplicates ---------- */

const squash = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9@]/g, '');

function close(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 2 || a.length < 4) return false;
  // Edit distance of at most 2.
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length] <= 2;
}

export function findDuplicates(ch: Change, fields: string[], match: 'exact' | 'similar'): string[] {
  const rows = (store as unknown as Record<string, { all: () => Rec[] }>)[ch.module].all();
  const valueOf = (r: Rec, f: string) => (f in r ? r[f] : (r.customFields as Record<string, unknown> | undefined)?.[f]);
  const mine = fields.map((f) => squash(valueOf(ch.next, f)));
  if (mine.some((v) => !v)) return [];
  return rows
    .filter((r) => r.id !== ch.next.id)
    .filter((r) => fields.every((f, i) => (match === 'exact' ? squash(valueOf(r, f)) === mine[i] : close(squash(valueOf(r, f)), mine[i]))))
    .map((r) => r.id)
    .slice(0, 5);
}

/* ---------- approvals ---------- */

/** Whether this person may decide an approval (never the one who asked). */
type Ask = { approverRoleIds: string[]; escalateRoleId?: string | null; escalateAfterHours?: number; requestedAt: string; requestedById: string };

/** Whether this person's role could decide the request, leaving aside who asked. */
function roleMayDecide(who: Viewer, a: Ask, now: number) {
  if (who.role === 'admin') return true;
  if (a.approverRoleIds.includes(who.roleId)) return true;
  const escalated = a.escalateRoleId && a.escalateAfterHours && now - Date.parse(a.requestedAt) > a.escalateAfterHours * 3_600_000;
  return Boolean(escalated && a.escalateRoleId === who.roleId);
}

/** Active people other than the one who asked who could decide it. */
export function otherDeciders(a: Ask, now = Date.now()): User[] {
  return (store.users.all() as User[]).filter((u) => u.active !== false && u.id !== a.requestedById
    && roleMayDecide({ id: u.id, role: u.role, roleId: u.roleId ?? `role-${u.role}`, branchId: u.branchId ?? null }, a, now));
}

/**
 * Whether this person may decide. Someone other than the one who asked must decide (maker-checker),
 * unless nobody else can: then the one who asked may, so a bank with a single admin is never stuck.
 */
export function canDecide(who: Viewer, a: Ask, now = Date.now()) {
  if (a.requestedById === who.id) return roleMayDecide(who, a, now) && otherDeciders(a, now).length === 0;
  if (who.role === 'admin') return true;
  if (a.approverRoleIds.includes(who.roleId)) return true;
  const escalated = a.escalateRoleId && a.escalateAfterHours && now - Date.parse(a.requestedAt) > a.escalateAfterHours * 3_600_000;
  return Boolean(escalated && a.escalateRoleId === who.roleId);
}
