/**
 * The rule form (Setup › Rules › a module › New rule): the draft being filled in, what is still
 * missing, and the rule in plain words. Kept free of React so it can be tested.
 */
import type { CustomFieldDef, CustomFieldModule, PageLayout, RuleCondition, RuleEvent, SetupRule, SetupRuleKind, SetupSnapshot } from '../../types';
import { moduleName, newRule, stagesOf } from './setupLogic';
import { amount } from '../../utils/rules';
import { bankMoney, bankMoneyShort, currencySymbol, usesLakh } from '../../bankFormat';

export const KIND_LOOK: Record<SetupRuleKind, { name: string; color: string; say: string }> = {
  assignment: { name: 'Assignment', color: '#2f6fe0', say: 'Give new records to the right person or team.' },
  duplicate: { name: 'Duplicate check', color: '#0f97a8', say: 'Catch a record that already exists.' },
  validation: { name: 'Validation', color: '#d33a3a', say: 'Stop a save or delete that breaks a policy.' },
  stage: { name: 'Stage control', color: '#c98a12', say: 'Stop moves into or out of a stage.' },
  approval: { name: 'Approval', color: '#6d4fd6', say: 'Ask someone to approve before it happens.' },
};
export const KIND_ORDER: SetupRuleKind[] = ['assignment', 'duplicate', 'validation', 'stage', 'approval'];

export const EVENT_NAME: Record<RuleEvent, string> = {
  create: 'Created', save: 'Saved', 'stage-enter': 'Enters a stage', 'stage-leave': 'Leaves a stage', delete: 'Deleted',
};

/** When each kind of rule can run (the server checks the same before publishing). */
export function eventsFor(kind: SetupRuleKind, hasStages: boolean): RuleEvent[] {
  const all: Record<SetupRuleKind, RuleEvent[]> = {
    assignment: ['create'],
    duplicate: ['create', 'save'],
    validation: ['create', 'save', 'delete'],
    stage: ['stage-enter', 'stage-leave'],
    approval: ['stage-enter', 'stage-leave', 'delete'],
  };
  return all[kind].filter((e) => hasStages || !e.startsWith('stage'));
}

export const one = (module: CustomFieldModule) => moduleName(module).toLowerCase().replace(/s$/, '');

/** The form's copy of a rule: the kind can still be unchosen, and "applies to" is a choice. */
export interface RuleDraft extends Omit<SetupRule, 'kind'> {
  kind: SetupRuleKind | null;
  scope: 'all' | 'some';
}

export function thenFor(kind: SetupRuleKind): SetupRule['then'] {
  switch (kind) {
    case 'assignment': return { assign: { method: 'round-robin', teamId: null, userIds: [] } };
    case 'duplicate': return { duplicate: { fields: [], match: 'exact', action: 'warn' } };
    case 'validation': case 'stage': return { block: { message: '', exceptRoleIds: [] } };
    case 'approval': return { approval: { approverRoleIds: [], escalateRoleId: null, escalateAfterHours: 48 } };
  }
}

/** A new, empty rule for a module (optionally for one layout already). */
export function blankDraft(module: CustomFieldModule, order: number, layout?: string): RuleDraft {
  const base = newRule('validation', module, order);
  return { ...base, kind: null, name: '', description: '', conditions: [], when: { event: 'save' }, then: {}, layouts: layout ? [layout] : [], scope: layout ? 'some' : 'all' };
}

export const draftOf = (r: SetupRule): RuleDraft => ({ ...structuredClone(r), layouts: r.layouts ?? [], scope: r.layouts?.length ? 'some' : 'all' });

/** Picks a kind: its own THEN, and a WHEN it allows. */
export function withKind(d: RuleDraft, kind: SetupRuleKind, hasStages: boolean, stages: string[]): RuleDraft {
  if (d.kind === kind) return d;
  const evs = eventsFor(kind, hasStages);
  const event = evs.includes(d.when.event) ? d.when.event : evs[0];
  const stage = event.startsWith('stage') ? d.when.stage || stages[0] || '' : undefined;
  return { ...d, kind, then: thenFor(kind), when: { event, stage } };
}

/** The rule as saved in Setup. */
export function toRule(d: RuleDraft): SetupRule {
  const { scope, ...rest } = d;
  const rule = { ...rest, kind: d.kind!, layouts: scope === 'some' ? d.layouts : [], name: d.name.trim(), description: d.description?.trim() || undefined };
  if (!rule.formula?.trim()) delete rule.formula;
  if (!rule.when.event.startsWith('stage')) rule.when = { event: rule.when.event };
  return rule as SetupRule;
}

/* ---------- fields a condition can use ---------- */

export interface CondField { key: string; label: string; type: 'text' | 'number' | 'currency' | 'date' | 'pick' | 'layout' | 'stage'; options?: string[] }

export function condFields(module: CustomFieldModule, s: SetupSnapshot, core: { key: string; label: string; type: string }[], layouts: string[], withNewStage: boolean): CondField[] {
  const optionsOf = (key: string) => s.statusCodeSets.find((x) => x.module === (module as string) && x.field === key)?.options;
  const kindOf = (t: string): CondField['type'] => (t === 'number' ? 'number' : t === 'currency' ? 'currency' : t === 'date' ? 'date' : t === 'dropdown' || t === 'multi' ? 'pick' : 'text');
  const own = core.filter((f) => f.type !== 'lookup').map((f) => {
    const options = optionsOf(f.key);
    return { key: f.key, label: f.label, type: options ? 'pick' : kindOf(f.type), options } as CondField;
  });
  const custom = s.customFieldDefs.filter((d: CustomFieldDef) => d.module === module && !['lookup', 'file'].includes(d.type)).map((d) => {
    const options = d.listId ? s.statusCodeSets.find((x) => x.id === d.listId)?.options : d.options;
    return { key: d.key, label: d.label, type: options?.length ? 'pick' : kindOf(d.type), options } as CondField;
  });
  const extra: CondField[] = [{ key: 'layout', label: 'Layout', type: 'layout', options: layouts }];
  const rts = s.recordTypes.filter((r) => r.module === module).map((r) => r.name);
  if (rts.length) extra.push({ key: 'recordtype', label: 'Record type', type: 'pick', options: rts });
  if (withNewStage) extra.push({ key: 'newstage', label: 'New stage', type: 'stage', options: stagesOf(module, s.statusCodeSets) });
  return [...own, ...custom, ...extra];
}

const squash = (v: string) => v.replace(/[\s_]/g, '').toLowerCase();
export const fieldFor = (fields: CondField[], name: string): CondField | undefined => fields.find((f) => squash(f.label) === squash(name) || squash(f.key) === squash(name));

export const OPS_FOR: Record<CondField['type'], RuleCondition['op'][]> = {
  text: ['is', 'is not', 'contains', 'is empty', 'is not empty'],
  pick: ['is', 'is not', 'is one of', 'is empty', 'is not empty'],
  layout: ['is', 'is not', 'is one of'],
  stage: ['is', 'is not', 'is before'],
  number: ['is over', 'is under', 'is', 'is empty', 'is not empty'],
  currency: ['is over', 'is under', 'is', 'is empty', 'is not empty'],
  date: ['is before', 'is empty', 'is not empty'],
};
export const needsValue = (op: RuleCondition['op']) => op !== 'is empty' && op !== 'is not empty';

/**
 * What an amount typed in a condition means, in the bank's currency: "5000000" -> "₹50 L" or "$5M",
 * "50 lakh" -> "₹50,00,000".
 */
export function moneyHint(v: string | undefined): string {
  const text = String(v ?? '').trim();
  const n = text ? amount(text) : null;
  if (n === null || !Number.isFinite(n) || n <= 0) return '';
  if (!/^[\d,.]+$/.test(text)) return bankMoney(n);
  if (usesLakh() && n >= 1e7) return `${currencySymbol()}${+(n / 1e7).toFixed(2)} Cr`;
  if (usesLakh() && n >= 1e5) return `${currencySymbol()}${+(n / 1e5).toFixed(2)} L`;
  return n >= 1e5 ? bankMoneyShort(n) : bankMoney(n);
}

/* ---------- what is missing ---------- */

export type ProblemKey = 'name' | 'kind' | 'layouts' | 'event' | 'stage' | 'team' | 'people' | 'dfields' | 'message' | 'approvers' | `cond${number}`;
export interface Problem { key: ProblemKey; text: string }

export function problemsOf(d: RuleDraft, layoutNames: string[], stageLabel = 'stage'): Problem[] {
  const out: Problem[] = [];
  const add = (key: ProblemKey, text: string) => out.push({ key, text });
  if (!d.name.trim()) add('name', 'Give the rule a name.');
  if (!d.kind) add('kind', 'Choose what kind of rule this is.');
  if (d.scope === 'some' && !d.layouts?.length) add('layouts', 'Choose at least one layout, or pick all layouts.');
  for (const l of d.scope === 'some' ? d.layouts ?? [] : []) if (!layoutNames.some((n) => n.toLowerCase() === l.toLowerCase())) add('layouts', `There is no layout called ${l} any more.`);
  if (d.kind && d.when.event.startsWith('stage') && !d.when.stage) add('stage', `Choose the ${stageLabel.toLowerCase()}.`);
  d.conditions.forEach((c, i) => { if (needsValue(c.op) && !c.value?.trim()) add(`cond${i}`, `Condition ${i + 1}: "${c.field} ${c.op}" needs a value.`); });
  const t = d.then;
  if (d.kind === 'assignment' && t.assign) {
    if (t.assign.method === 'person' && !t.assign.userIds?.length) add('people', 'Choose who gets the records.');
    if (t.assign.method !== 'person' && !t.assign.teamId) add('team', 'Choose the team that gets the records.');
  }
  if (d.kind === 'duplicate' && !t.duplicate?.fields.length) add('dfields', 'Choose the fields to compare.');
  if ((d.kind === 'validation' || d.kind === 'stage') && !t.block?.message.trim()) add('message', 'Write the message people see when it is blocked.');
  if (d.kind === 'approval' && !t.approval?.approverRoleIds.length) add('approvers', 'Choose who approves.');
  return out;
}

/* ---------- the rule in plain words ---------- */

/** Text pieces; `b` ones are shown bold. */
export type Words = { t: string; b?: boolean }[];

export function sentence(d: RuleDraft, names: { role: (id: string) => string; team: (id: string) => string; person: (id: string) => string; field: (key: string) => string }): Words {
  const w: Words = [];
  const say = (t: string, b?: boolean) => w.push({ t, b });
  const list = (xs: string[], joiner = ' and ') => xs.join(joiner);
  if (!d.kind) return [{ t: 'Choose a rule type to see what it will do.' }];
  const o = one(d.module);
  const when: Record<RuleEvent, string> = {
    create: `When a ${o} is created`, save: `When a ${o} is saved`, delete: `When someone deletes a ${o}`,
    'stage-enter': `When a ${o} moves to `, 'stage-leave': `When a ${o} leaves `,
  };
  say(when[d.when.event]);
  if (d.when.event.startsWith('stage')) say(d.when.stage || '…', true);
  if (d.scope === 'some' && d.layouts?.length) { say(' on the '); say(list(d.layouts, ' or '), true); say(d.layouts.length > 1 ? ' layouts' : ' layout'); }
  d.conditions.forEach((c, i) => {
    say(i ? ' and ' : ', if ');
    say(c.field, true);
    say(` ${c.op}`);
    if (needsValue(c.op)) { say(' '); say(c.value || '…', true); }
  });
  if (d.formula?.trim()) say(`${d.conditions.length ? ' and' : ', if'} the formula is true`);
  say(', ');
  const t = d.then;
  if (d.kind === 'assignment' && t.assign) {
    if (t.assign.method === 'person') { say('give it to '); say(t.assign.userIds?.length ? list(t.assign.userIds.map(names.person), ', ') : '…', true); say('.'); }
    else { say('give it to '); say(t.assign.teamId ? names.team(t.assign.teamId) : '…', true); say(t.assign.method === 'round-robin' ? ', taking turns.' : `, to whoever has the fewest open ${moduleName(d.module).toLowerCase()}.`); }
  }
  if (d.kind === 'duplicate' && t.duplicate) {
    say(`look for another ${o} with the same `);
    say(t.duplicate.fields.length ? list(t.duplicate.fields.map(names.field)) : '…', true);
    say(t.duplicate.match === 'exact' ? ' (exact match) and ' : ' (similar spelling) and ');
    say(t.duplicate.action === 'warn' ? 'warn, but let them save.' : 'block the save.', true);
  }
  if ((d.kind === 'validation' || d.kind === 'stage') && t.block) {
    say(d.kind === 'stage' ? 'block the move' : d.when.event === 'delete' ? 'block the delete' : 'block the save', true);
    const msg = t.block.message.trim() || '…';
    say(` and show “${msg}”${/[.!?…]$/.test(msg) ? '' : '.'}`);
    if (t.block.exceptRoleIds?.length) { say(' '); say(list(t.block.exceptRoleIds.map(names.role)), true); say(' can still go ahead.'); }
  }
  if (d.kind === 'approval' && t.approval) {
    say('ask '); say(t.approval.approverRoleIds.length ? list(t.approval.approverRoleIds.map(names.role), ', then ') : '…', true); say(' to approve first');
    if (t.approval.escalateRoleId) { say(`; if nobody answers in ${t.approval.escalateAfterHours ?? 48} hours, ask `); say(names.role(t.approval.escalateRoleId), true); }
    say('.');
  }
  return w;
}

/* ---------- layouts ---------- */

/** A module's layouts with how many records use each (no layout = the default). */
export function layoutsOf(module: CustomFieldModule, layouts: PageLayout[], records: { layoutName?: string | null }[]): { name: string; count: number }[] {
  return layouts.filter((l) => l.module === module).map((l) => ({
    name: l.name,
    count: records.filter((r) => r.layoutName === l.name || (l.isDefault && !r.layoutName)).length,
  }));
}

/** Short "when" text for lists: "a deal moves to Sanctioned". */
export function whenText(r: Pick<SetupRule, 'module' | 'when'>): string {
  const o = one(r.module);
  return { create: `a ${o} is created`, save: `a ${o} is saved`, delete: `someone deletes a ${o}`, 'stage-enter': `a ${o} moves to ${r.when.stage || '…'}`, 'stage-leave': `a ${o} leaves ${r.when.stage || '…'}` }[r.when.event];
}

/** Whether two rules are the same, ignoring key order and the empty layouts or description of older rules. */
export function sameRule(a: SetupRule, b: SetupRule): boolean {
  const key = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(key).join(',')}]`;
    if (v && typeof v === 'object') return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => `${k}:${key(x)}`).join(',')}}`;
    return JSON.stringify(v ?? null);
  };
  const shape = (r: SetupRule) => ({ ...r, layouts: r.layouts?.length ? r.layouts : undefined, description: r.description || undefined });
  return key(shape(a)) === key(shape(b));
}
