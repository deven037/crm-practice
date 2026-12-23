/**
 * Card Builder (Phase 4, design/v3/card-builder.html): the shape of a card, which records it may read,
 * and the checks Publish runs. Cards are made in Setup › Cards; a record-page card is placed on layouts
 * as the card kind `card:<id>`, a Dashboard card is added to a dashboard as the card id `card:<id>`.
 * The server only keeps the settings: cards are worked out in the browser from the records the person
 * already has, so record access and field permissions apply without anything extra here.
 */
import { LINK_FIELDS, isOwnKey, modulesNow } from './modules.js';
import { featureOn } from './ownModule.js';
import { store } from './db.js';
import { CORE_FIELDS } from './setupModel.js';
import { CardBody, CardDef, CustomFieldDef, CustomFieldModule, RECORD_ONLY_CARD_TYPES } from './types.js';
import { CARD_KIND_PREFIX, CARD_LIMITS } from './cardSchema.js';
export { CARD_KIND_PREFIX, CARD_LIMITS, KEEP_CARD_VERSIONS, cardBodySchema, starterCards } from './cardSchema.js';

/* ---------- what a card may read ---------- */

/** Collections a card can read besides the modules: their fields are fixed. */
const OTHER_FIELDS: Record<string, { key: string; type: string }[]> = {
  tasks: [{ key: 'title', type: 'text' }, { key: 'dueDate', type: 'date' }, { key: 'priority', type: 'dropdown' }, { key: 'completed', type: 'checkbox' }, { key: 'ownerId', type: 'lookup' }],
  activities: [{ key: 'text', type: 'text' }, { key: 'type', type: 'dropdown' }, { key: 'when', type: 'date' }, { key: 'userName', type: 'text' }, { key: 'outcome', type: 'text' }],
};
/** Modules a card may read: every one, less the bank's own ones it keeps off cards. */
export const cardModules = (): CustomFieldModule[] => (modulesNow('fields', true) as CustomFieldModule[]).filter((m) => featureOn(m, 'cards'));

/** The fields of a module that point at another, with the module each points at; ones made for the bank's own modules are cf.<key>. */
function lookupsOf(module: string): [string, string][] {
  const core = ((CORE_FIELDS as Record<string, { key: string; type: string }[]>)[module] ?? []).filter((f) => f.type === 'lookup' && LINK_FIELDS[f.key]).map((f): [string, string] => [f.key, LINK_FIELDS[f.key]]);
  const made = (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === module && d.type === 'lookup' && d.target && (isOwnKey(module) || isOwnKey(d.target)) && d.target !== 'users').map((d): [string, string] => [`cf.${d.key}`, d.target!]);
  return [...core, ...made];
}

/**
 * The sources a record-page card of this module may read: the record itself, records whose lookup is
 * the record, tasks and activities on it, and records linked to one of its own lookups (two steps away).
 */
export function recordSources(module: CustomFieldModule): string[] {
  const out = ['self'];
  const modules = cardModules();
  for (const c of modules) for (const [f, to] of lookupsOf(c)) if (to === module) out.push(`${c}.${f}`);
  out.push('tasks.record', 'activities.record');
  for (const [own, target] of lookupsOf(module)) {
    for (const c of modules) for (const [f, to] of lookupsOf(c)) if (to === target) out.push(`${c}.${f}@${own}`);
  }
  return out;
}
export const dashboardSources = (): string[] => [...cardModules(), 'tasks', 'activities'];

/** The collection a source reads. */
export const collectionOf = (source: string, module: CustomFieldModule | null): string => (source === 'self' ? module ?? '' : source.split('.')[0]);

/** Field keys a collection has: its own keys, and cf.<key> for fields made in Setup. */
export function fieldKeysOf(collection: string, defs: CustomFieldDef[]): Set<string> {
  if (OTHER_FIELDS[collection]) return new Set(OTHER_FIELDS[collection].map((f) => f.key));
  const core = (CORE_FIELDS as Record<string, { key: string }[]>)[collection];
  if (!core) return new Set();
  return new Set([...core.map((f) => f.key), ...defs.filter((d) => d.module === collection).map((d) => `cf.${d.key}`)]);
}

/* ---------- checks before publishing ---------- */

export interface CardProblem { step: string; message: string }

/** Problems that stop a card being published. The builder shows the same ones as it goes, plus warnings. */
export function checkCard(body: CardBody, selfId: string | null): CardProblem[] {
  const out: CardProblem[] = [];
  const P = (step: string, message: string) => out.push({ step, message });
  const defs = store.customFieldDefs.all() as CustomFieldDef[];
  const dash = body.place === 'dashboard';
  const name = body.name.trim();

  if (!name) P('basics', 'Give the card a name.');
  else {
    const clash = (store.cardDefs.all() as CardDef[]).find((c) => c.id !== selfId && (c.published ?? c.draft).name.trim().toLowerCase() === name.toLowerCase());
    if (clash) P('basics', `Another card is already called “${name}”.`);
  }
  if (!dash && !body.module) P('basics', 'Pick the module whose record pages the card goes on.');
  if (dash && body.module) P('basics', 'A Dashboard card belongs to no module.');
  if (dash && RECORD_ONLY_CARD_TYPES.includes(body.type)) P('basics', 'This kind of card needs one record, so it cannot go on the Dashboard.');
  if (!dash && !body.module) return out;

  const allowed = new Set(dash ? dashboardSources() : recordSources(body.module!));
  const fieldsCache = new Map<string, Set<string>>();
  const fieldsOf = (source: string) => {
    const c = collectionOf(source, body.module);
    if (!fieldsCache.has(c)) fieldsCache.set(c, fieldKeysOf(c, defs));
    return fieldsCache.get(c)!;
  };
  const source = (s: string, step: string, related = false) => {
    if (!allowed.has(s) || (related && s === 'self')) { P(step, `The card cannot read “${s || 'nothing'}” here.`); return false; }
    return true;
  };
  const field = (s: string, f: string, step: string, what: string) => { if (f && !fieldsOf(s).has(f)) P(step, `${what} “${f}” is not a field there any more.`); };
  const condsOk = (s: string, list: CardBody['filters'], step: string) => {
    for (const c of list) {
      if (!c.field) continue;
      field(s, c.field, step, 'The condition on');
      if (!['empty', 'filled', 'past', 'future', 'yes', 'no'].includes(c.op) && !c.value.trim()) P(step, `Fill in the value of the condition on ${c.field}.`);
    }
  };

  switch (body.type) {
    case 'list':
    case 'chart':
      if (source(body.source, 'data', true)) {
        condsOk(body.source, body.filters, 'data');
        if (body.type === 'list') {
          if (!body.columns.length) P('show', 'Pick at least one column.');
          body.columns.forEach((f) => field(body.source, f, 'show', 'The column'));
          if (body.sort?.field) field(body.source, body.sort.field, 'data', 'Sorting by');
        } else {
          if (!body.chart.group) P('show', 'Pick what the chart groups by.');
          else field(body.source, body.chart.group, 'show', 'Grouping by');
          if (body.chart.measure === 'sum' && !body.chart.field) P('show', 'Pick the amount the chart adds up.');
          else if (body.chart.measure === 'sum') field(body.source, body.chart.field, 'show', 'The amount');
        }
      }
      break;
    case 'figures':
      if (!body.metrics.length) P('data', 'Add at least one figure.');
      body.metrics.forEach((m, i) => {
        if (!m.label.trim()) P('data', `Figure ${i + 1} needs a label.`);
        if (!source(m.source, 'data', true)) return;
        if (m.measure !== 'count' && !m.field) P('data', `“${m.label || `Figure ${i + 1}`}” needs a field to work from.`);
        else if (m.measure !== 'count') field(m.source, m.field, 'data', 'The field');
        condsOk(m.source, m.conds, 'data');
      });
      break;
    case 'alert':
      if (dash && body.alert.scope === 'self') P('data', 'A Dashboard alert looks at records in view, not one record.');
      else if (source(body.alert.scope, 'data')) {
        if (!body.alert.conds.some((c) => c.field)) P('data', 'Set when the alert shows.');
        condsOk(body.alert.scope, body.alert.conds, 'data');
      }
      if (!body.alert.message.trim()) P('show', 'Write the message the alert shows.');
      break;
    case 'fields':
      if (!body.fields.keys.length) P('data', 'Pick the fields to show.');
      body.fields.keys.forEach((f) => field('self', f, 'data', 'The field'));
      break;
    case 'checklist':
      if (!body.items.some((x) => x.field)) P('data', 'Add at least one item.');
      condsOk('self', body.items, 'data');
      break;
    case 'timeline':
      if (!body.timeline.sources.length) P('data', 'Pick at least one kind of event.');
      body.timeline.sources.forEach((s) => source(s, 'data', true));
      break;
    case 'actions':
      if (!body.actions.length) P('actions', 'Add at least one button.');
      break;
  }
  const maxButtons = body.type === 'actions' ? CARD_LIMITS.buttons : body.type === 'alert' ? 0 : CARD_LIMITS.headerButtons;
  if (body.actions.length > maxButtons) P('actions', `This kind of card holds at most ${maxButtons} buttons.`);
  body.actions.forEach((a, i) => {
    const n = a.label.trim() || `Button ${i + 1}`;
    if (!a.label.trim()) P('actions', `Button ${i + 1} needs a label.`);
    if (a.kind === 'link' && !/^https:\/\/\S+$/i.test(a.url.trim())) P('actions', `“${n}” needs a link starting with https://.`);
    if (a.kind === 'new' && ![...modulesNow('fields', true), 'tasks'].includes(a.module)) P('actions', `“${n}” needs the form it opens.`);
  });

  const roles = new Set(store.roleDefs.all().map((r) => r.id));
  if (!body.who.roles.length) P('who', 'Nobody can see it: pick at least one role.');
  for (const r of body.who.roles) if (!roles.has(r)) P('who', 'One of the roles it is for no longer exists.');
  if (body.who.branches !== 'all') {
    if (!body.who.branches.length) P('who', 'Pick at least one branch, or All branches.');
    const units = new Set(store.orgUnits.all().map((u) => u.id));
    for (const b of body.who.branches) if (!units.has(b)) P('who', 'One of the branches it is for no longer exists.');
  }
  if (body.when?.field) {
    if (dash) P('who', 'A Dashboard card has no record to test “Only when” on.');
    else condsOk('self', [body.when], 'who');
  }
  return out;
}

/* ---------- where a card is used ---------- */

export const cardKind = (id: string) => `${CARD_KIND_PREFIX}${id}`;

/** The layouts (published or in draft) and dashboards that use a card. */
export function cardUsage(id: string): { layouts: { id: string; name: string; module: string }[]; bankDashboard: boolean; dashboards: number } {
  const kind = cardKind(id);
  const onPages = (pages: unknown) => JSON.stringify(pages ?? []).includes(`"kind":"${kind}"`);
  const layouts = store.pageLayouts.all()
    .filter((l) => onPages((l as { pages?: unknown }).pages) || onPages((l as { draft?: unknown }).draft))
    .map((l) => ({ id: l.id, name: l.name, module: l.module }));
  const dashes = store.dashboardLayouts.all().filter((d) => d.cards.some((c) => c.id === kind && !c.hidden));
  return { layouts, bankDashboard: dashes.some((d) => d.userId === null), dashboards: dashes.length };
}
