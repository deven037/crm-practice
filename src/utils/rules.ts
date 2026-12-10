import { getAllSync } from '../data/store';
import { AssignmentRuleModule, CustomFieldDef, DedupeRuleModule, PageLayout, RuleCondition, SetupRule, StatusCodeModule, StatusCodeSet } from '../types';

/** Setup → Status Codes: options for a module+field <Select>, falling back to the hardcoded constant if unconfigured. */
/** The bank's lead sources (Setup › Picklists), fix batch 3. */
export const leadSources = () => getStatusOptions('leads', 'source', ['Web', 'Referral', 'Cold Call', 'Event', 'Partner']);
/** The bank's industries for accounts. */
export const industries = () => getStatusOptions('accounts', 'industry', ['Agriculture', 'Education', 'Energy', 'Finance', 'Government', 'Healthcare', 'Logistics', 'Manufacturing', 'Media', 'Real estate', 'Retail', 'Technology', 'Textiles', 'Other']);
/** The bank's task priorities. */
export const taskPriorities = () => getStatusOptions('tasks', 'priority', ['Low', 'Medium', 'High']);

export function getStatusOptions(module: StatusCodeModule, field: string, fallback: string[]): string[] {
  const set = getAllSync<StatusCodeSet>('statusCodeSets').find((s) => s.module === module && s.field === field);
  return set && set.options.length > 0 ? set.options : fallback;
}

/** `field` is either a literal system-field key (e.g. 'status', 'layoutName') or a CustomFieldDef id. */
export function fieldOf(record: object, field: string): unknown {
  const rec = record as Record<string, unknown>;
  if (field in rec) return rec[field];
  const customFields = rec.customFields as Record<string, unknown> | undefined;
  if (customFields) {
    const def = getAllSync<CustomFieldDef>('customFieldDefs').find((d) => d.id === field);
    if (def) return customFields[def.key];
  }
  return undefined;
}

/** AutoFlow's decision/gateway branch routing (equals / contains on a field key or custom field id). */
export function matchesCondition(record: object, condition: { field: string; operator: string; value: string }): boolean {
  const fieldValue = String(fieldOf(record, condition.field) ?? '');
  if (condition.operator === 'equals') return fieldValue === condition.value;
  return fieldValue.toLowerCase().includes(condition.value.toLowerCase());
}

/*
 * Previews of the bank's rules (Setup › Rules) while a form is filled in. The server runs the same
 * rules on every save and has the last word; these only show what will happen. Before Setup is
 * first published the server sends the 2.x assignment and dedupe rules in the same shape.
 */
const squash = (s: string) => s.replace(/[\s_]/g, '').toLowerCase();

/** A rule's field (key or label) on a record: its own fields first, then fields made in Setup. */
function valueOf(record: object, field: string): unknown {
  const rec = record as Record<string, unknown>;
  const want = squash(field);
  const own = Object.keys(rec).find((k) => squash(k) === want);
  if (own) return rec[own];
  const def = getAllSync<CustomFieldDef>('customFieldDefs').find((d) => squash(d.key) === want || squash(d.label) === want);
  const cf = rec.customFields as Record<string, unknown> | undefined;
  return def && cf ? cf[def.key] : undefined;
}

/** "₹1 Cr", "45 lakh", "2.5L", "10,000" -> a number (the server reads amounts the same way). */
export function amount(text: string): number | null {
  const m = /(-?[\d,]*\.?\d+)\s*(cr|crore|l|lakh|lac|k)?\b/i.exec(text.replace(/\p{Sc}|%/gu, ''));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  const u = (m[2] ?? '').toLowerCase();
  return n * (u.startsWith('cr') ? 1e7 : ['l', 'lakh', 'lac'].includes(u) ? 1e5 : u === 'k' ? 1e3 : 1);
}

/** The layout a record was made with: its own, or the module's default layout for older records. */
export function layoutOf(module: string, record: object): string {
  const own = (record as { layoutName?: string | null }).layoutName;
  if (own) return String(own);
  return getAllSync<PageLayout>('pageLayouts').find((l) => l.module === module && l.isDefault)?.name ?? '';
}

/** Whether a rule covers this record's layout: a rule with no layouts covers every layout. */
export function inScope(rule: SetupRule, record: object): boolean {
  if (!rule.layouts?.length) return true;
  const mine = layoutOf(rule.module, record).toLowerCase();
  return rule.layouts.some((l) => l.toLowerCase() === mine);
}

/** Pass the module so a "Layout" condition can fall back to the module's default layout. */
export function ruleConditionHolds(record: object, c: RuleCondition, module?: string): boolean {
  const raw = module && squash(c.field) === 'layout' ? layoutOf(module, record) : valueOf(record, c.field);
  const v = String(raw ?? '').trim().toLowerCase();
  const list = (c.value ?? '').split(/,|\bor\b/i).map((x) => x.trim().toLowerCase()).filter(Boolean);
  switch (c.op) {
    case 'is empty': return !v;
    case 'is not empty': return !!v;
    case 'is': case 'is one of': return list.includes(v);
    case 'is not': return !list.includes(v);
    case 'contains': return v.includes((c.value ?? '').toLowerCase());
    case 'is over': case 'is under': {
      const a = typeof raw === 'number' ? raw : amount(v);
      const b = amount(c.value ?? '');
      return a !== null && b !== null && (c.op === 'is over' ? a > b : a < b);
    }
    default: return false;
  }
}

/** The owner the first matching "one person" assignment rule gives a new record, or null (teams are assigned by the server). */
export function applyAssignmentRule<T extends object>(module: AssignmentRuleModule, record: T): string | null {
  const rules = getAllSync<SetupRule>('setupRules')
    .filter((r) => r.kind === 'assignment' && r.module === module && r.active && r.when.event === 'create' && inScope(r, record))
    .sort((a, b) => a.order - b.order);
  for (const rule of rules) {
    if (rule.conditions.every((c) => ruleConditionHolds(record, c, module))) {
      return rule.then.assign?.method === 'person' ? rule.then.assign.userIds?.[0] ?? null : null;
    }
  }
  return null;
}

/** The first existing record a duplicate check says looks the same, or null. Empty values never match. */
export function findDuplicate<T extends { id: string }>(module: DedupeRuleModule, draft: T, existing: T[]): T | null {
  const rules = getAllSync<SetupRule>('setupRules').filter((r) => r.kind === 'duplicate' && r.module === module && r.active && r.then.duplicate
    && inScope(r, draft) && r.conditions.every((c) => ruleConditionHolds(draft, c, module)));
  for (const rule of rules) {
    const { fields, match } = rule.then.duplicate!;
    const found = existing.find((item) => {
      if (item.id === draft.id) return false;
      return fields.every((field) => {
        const a = String(valueOf(draft, field) ?? '').trim().toLowerCase();
        const b = String(valueOf(item, field) ?? '').trim().toLowerCase();
        if (!a) return false;
        return match === 'exact' ? a === b : a.includes(b) || b.includes(a);
      });
    });
    if (found) return found;
  }
  return null;
}