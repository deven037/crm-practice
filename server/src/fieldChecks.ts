/**
 * The server holds to Setup: picklist values must be in the bank's list, custom field values must
 * fit their kind, required fields must be filled, and a layout's required and read-only settings
 * apply to every save (forms, import, bulk update and the API alike), not only in the browser.
 */
import { store } from './db.js';
import { withSystemLists } from './systemLists.js';
import { useClosedStatuses } from './sla.js';
import { ApiError } from './errors.js';
import type { Viewer } from './access.js';
import {
  CAMPAIGN_STATUSES, COMPUTED_FIELD_TYPES, CustomFieldDef, CustomFieldModule, DEAL_STAGES, LEAD_STATUSES,
  PageLayout, RecordType, StatusCodeSet, TICKET_STATUSES,
} from './types.js';

type Rec = Record<string, unknown>;

// A ticket status the bank marks "closes the ticket" counts as done for the SLA, like Resolved.
useClosedStatuses(() => {
  const set = withSystemLists(store.statusCodeSets.all() as StatusCodeSet[]).find((s) => s.module === 'tickets' && s.field === 'status');
  return Object.entries(set?.meanings ?? {}).filter(([, m]) => m === 'closed').map(([v]) => v);
});

/** Values the CRM's own steps set (convert, resolve, close): always allowed next to the bank's list. */
const BUILT_IN: Record<string, readonly string[]> = {
  'leads.status': LEAD_STATUSES,
  'deals.stage': DEAL_STAGES,
  'tickets.status': TICKET_STATUSES,
  'campaigns.status': CAMPAIGN_STATUSES,
  // The kinds the CRM itself logs (calls, notes) even when a bank trims its list.
  'activities.type': ['Call', 'Meeting', 'Visit', 'Email', 'Note'],
};

const FIELD_NAMES: Record<string, string> = { source: 'Source', industry: 'Industry', priority: 'Priority', status: 'Status', stage: 'Stage', lostReason: 'Lost reason', type: 'Type', outcome: 'Outcome', channel: 'Channel', category: 'Category', rejectReason: 'Reject reason' };

/** The values a picklist field may hold, or null when the bank has no list for it. */
export function allowedValues(module: string, field: string): string[] | null {
  const list = withSystemLists(store.statusCodeSets.all() as StatusCodeSet[]).find((s) => s.module === module && s.field === field);
  const builtIn = BUILT_IN[`${module}.${field}`];
  if (!list) return builtIn ? [...builtIn] : null;
  return [...new Set([...list.options, ...(builtIn ?? [])])];
}

const problem = (message: string, field: string) => new ApiError(422, 'invalid_value', message, { field });

/** One picklist value: refused when the bank's list does not have it. */
export function checkPicklistValue(module: string, field: string, value: unknown) {
  if (typeof value !== 'string' || value === '') return;
  const allowed = allowedValues(module, field);
  if (allowed && !allowed.some((x) => x.toLowerCase() === value.toLowerCase())) {
    throw problem(`"${value}" is not one of the choices for ${FIELD_NAMES[field] ?? field}. Pick one from the list, or add it in Setup › Picklists.`, field);
  }
}

/** Every picklist field a save sets. Values a record already holds are let through, so old records stay editable. */
export function checkPicklists(module: string, body: Rec, before?: Rec) {
  const lists = withSystemLists(store.statusCodeSets.all() as StatusCodeSet[]).filter((s) => s.module === module);
  const fields = new Set([...lists.map((s) => s.field), ...Object.keys(BUILT_IN).filter((k) => k.startsWith(`${module}.`)).map((k) => k.split('.')[1])]);
  for (const field of fields) {
    if (!(field in body)) continue;
    if (before && before[field] === body[field]) continue;
    checkPicklistValue(module, field, body[field]);
  }
}

const isBlank = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** The choices of a custom picklist: the shared Setup list it uses, else its own. */
export function choicesOf(def: CustomFieldDef): string[] {
  if (def.listId) {
    const list = store.statusCodeSets.get(def.listId) as StatusCodeSet | undefined;
    if (list) return list.options;
  }
  return def.options ?? [];
}

const TRUE = ['true', 'yes', 'y', '1'];
const FALSE = ['false', 'no', 'n', '0', ''];

/**
 * One custom value made to fit its kind, or a message saying why it cannot.
 * Numbers typed as text ("1,500") and tick-boxes as Yes/No are read; anything else that does not fit is refused.
 */
export function fitValue(def: CustomFieldDef, v: unknown): { value: unknown } | { error: string } {
  if (v === undefined || v === null || v === '') return { value: v === '' && ['text', 'file'].includes(def.type) ? '' : null };
  const name = def.label;
  switch (def.type) {
    case 'number':
    case 'currency': {
      const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[\p{Sc}\s,]/gu, '')) : NaN;
      if (!Number.isFinite(n)) return { error: `${name} must be a number.` };
      const problem = numberProblem(def, n);
      return problem ? { error: problem } : { value: n };
    }
    case 'checkbox': {
      if (typeof v === 'boolean') return { value: v };
      const s = String(v).trim().toLowerCase();
      if (TRUE.includes(s)) return { value: true };
      if (FALSE.includes(s)) return { value: false };
      return { error: `${name} must be Yes or No.` };
    }
    case 'date': {
      if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) return { error: `${name} must be a date.` };
      return { value: v };
    }
    case 'dropdown': {
      const choices = choicesOf(def);
      return typeof v === 'string' && choices.includes(v) ? { value: v } : { error: `"${String(v)}" is not one of the choices for ${name}.` };
    }
    case 'multi': {
      const items = Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(/[,;]/).map((s) => s.trim()).filter(Boolean) : null;
      if (!items) return { error: `${name} must be a list of choices.` };
      const choices = choicesOf(def);
      const bad = items.filter((x) => !choices.includes(x));
      return bad.length ? { error: `"${bad.join('", "')}" ${bad.length > 1 ? 'are' : 'is'} not among the choices for ${name}.` } : { value: [...new Set(items)] };
    }
    case 'lookup': {
      if (typeof v !== 'string') return { error: `${name} must point to a record.` };
      const col = def.target ? (store as unknown as Record<string, { get?: (id: string) => unknown }>)[def.target] : undefined;
      return col?.get?.(v) ? { value: v } : { error: `${name} points to a record that does not exist.` };
    }
    case 'text':
    case 'file': {
      if (typeof v !== 'string' && typeof v !== 'number') return { error: `${name} must be text.` };
      const s = String(v);
      if (s.length > 5000) return { error: `${name} is too long (5,000 characters at most).` };
      const problem = def.type === 'text' ? textProblem(def, s) : null;
      return problem ? { error: problem } : { value: s };
    }
    default:
      return { value: v };
  }
}

/**
 * Custom values of a save, each made to fit its kind. Required fields must be filled when a record is
 * made, and cannot be emptied later; records made before a field became required stay editable.
 */
export function checkCustomFields(module: CustomFieldModule, incoming: Rec | undefined, existing: Rec | undefined, kind: 'create' | 'update'): Rec | undefined {
  const defs = (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === module && !COMPUTED_FIELD_TYPES.includes(d.type));
  if (!defs.length) return incoming;
  const out: Rec = { ...(incoming ?? {}) };
  const errors: { field: string; message: string }[] = [];
  for (const d of defs) {
    const sent = incoming !== undefined && d.key in incoming;
    if (sent) {
      // A value that has not changed is left as it is, so old records stay editable.
      const same = existing && JSON.stringify(existing[d.key]) === JSON.stringify(incoming![d.key]);
      if (!same) {
        const fit = fitValue(d, incoming![d.key]);
        if ('error' in fit) errors.push({ field: d.key, message: fit.error });
        else out[d.key] = fit.value;
      }
    }
    if (d.required) {
      const now = sent ? out[d.key] : existing?.[d.key];
      const wasBlank = isBlank(existing?.[d.key]);
      if (isBlank(now) && (kind === 'create' || (sent && !wasBlank))) errors.push({ field: d.key, message: `${d.label} is required.` });
    }
  }
  if (errors.length) throw new ApiError(422, 'invalid_value', errors.map((e) => e.message).join(' '), { fields: errors });
  return incoming === undefined && kind === 'update' ? undefined : out;
}

/* ---------- layout rules ---------- */

interface LField { key: string; required?: boolean; readOnly?: boolean; showWhen?: { field: string; values: string[] } | null }
interface LTab { id: string; roles: string[]; sections?: { fields: LField[] }[] }
interface LPage { kind: string; tabs: LTab[] }

/** The layout a record follows: by name, else the module's default. */
function layoutFor(module: string, layoutName: unknown): (PageLayout & { pages?: LPage[] | null }) | undefined {
  const all = (store.pageLayouts.all() as (PageLayout & { pages?: LPage[] | null })[]).filter((l) => l.module === module);
  return all.find((l) => l.name === layoutName) ?? all.find((l) => l.isDefault) ?? all[0];
}

function valueOf(record: Rec, key: string): unknown {
  if (key in record) return record[key];
  const cf = record.customFields as Rec | undefined;
  if (cf && key in cf) return cf[key];
  const def = (store.customFieldDefs.all() as CustomFieldDef[]).find((d) => d.id === key);
  return def ? cf?.[def.key] : undefined;
}

const shownFor = (f: LField, record: Rec) => {
  if (!f.showWhen) return true;
  const v = valueOf(record, f.showWhen.field);
  const have = Array.isArray(v) ? v.map(String) : isBlank(v) ? [] : [String(v)];
  if (!f.showWhen.values.length) return have.length > 0; // no value picked: any value (fix batch 4, Y5)
  return have.some((x) => f.showWhen!.values.includes(x));
};

/** Puts a field's old value back (read-only fields keep what they had). */
function keep(body: Rec, before: Rec, key: string) {
  if (key in before) { body[key] = before[key]; return; }
  const cfBefore = before.customFields as Rec | undefined;
  const cf = body.customFields as Rec | undefined;
  if (cf && cfBefore && key in cf) cf[key] = cfBefore[key];
}

/**
 * The layout's New/Edit page applied to a save: required fields (on tabs this role sees, shown by their
 * "show only when") must be filled; read-only fields keep their value once the record exists.
 */
export function applyLayoutRules(module: string, v: Viewer, body: Rec, next: Rec, before: Rec | undefined) {
  const layout = layoutFor(module, next.layoutName);
  const page = layout?.pages?.find((p) => p.kind === 'form');
  if (!page) return;
  const missing: string[] = [];
  for (const t of page.tabs) {
    const seen = !t.roles.length || t.roles.includes(v.roleId);
    for (const s of t.sections ?? []) {
      for (const f of s.fields) {
        if (f.readOnly && before) keep(body, before, f.key);
        if (!f.required || !seen || !shownFor(f, next)) continue;
        // New records must fill it; a saved record cannot have it emptied (records made before the rule stay editable).
        const needed = !before || !isBlank(valueOf(before, f.key));
        if (needed && isBlank(valueOf(next, f.key))) missing.push(f.key);
      }
    }
  }
  if (missing.length) {
    const defs = store.customFieldDefs.all() as CustomFieldDef[];
    const label = (k: string) => defs.find((d) => d.module === module && (d.key === k || d.id === k))?.label ?? k.replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
    throw new ApiError(422, 'invalid_value', `The layout needs ${missing.map(label).join(', ')}.`, { fields: missing.map((field) => ({ field, message: `${label(field)} is required.` })) });
  }
}

/* ---------- record types and dependent lists (fix batch 3, findings P8 and P9) ---------- */

/** A record type chosen on New: it must be one of the module's active types. */
export function checkRecordType(module: string, body: Rec) {
  const id = body.recordTypeId;
  if (id === undefined || id === null || id === '') { delete body.recordTypeId; return; }
  const rt = (store.recordTypes.all() as RecordType[]).find((r) => r.id === id);
  if (!rt || rt.module !== module || rt.active === false) throw problem('That record type is not one this module offers. Pick one from the list.', 'recordTypeId');
}

/** Where a list's value sits on a record of this module: its own field, and custom picklists using it. */
function placesOf(module: string, set: StatusCodeSet): { label: string; get: (r: Rec) => unknown }[] {
  const out: { label: string; get: (r: Rec) => unknown }[] = [];
  if (set.module === module) out.push({ label: FIELD_NAMES[set.field] ?? set.field, get: (r) => r[set.field] });
  for (const d of store.customFieldDefs.all() as CustomFieldDef[]) {
    if (d.module === module && d.listId === set.id) out.push({ label: d.label, get: (r) => (r.customFields as Rec | undefined)?.[d.key] });
  }
  return out;
}
const valuesAt = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);

/**
 * Values offered only on some record types stay on those types, and a list that depends on another
 * takes only the values its parent value allows. Checked on every save, so import and the API hold
 * to it as well as the forms.
 */
export function checkListRules(module: string, next: Rec, before?: Rec) {
  const sets = withSystemLists(store.statusCodeSets.all() as StatusCodeSet[]);
  const rtId = (next.recordTypeId ?? before?.recordTypeId) as string | undefined;
  const rt = rtId ? (store.recordTypes.all() as RecordType[]).find((r) => r.id === rtId) : undefined;
  const changed = (get: (r: Rec) => unknown) => !before || JSON.stringify(get(before)) !== JSON.stringify(get(next));
  for (const set of sets) {
    for (const place of placesOf(module, set)) {
      const vals = valuesAt(place.get(next));
      if (!vals.length || !changed(place.get)) continue;
      if (rt && set.recordTypes) {
        const off = vals.find((v) => set.recordTypes![v] && !set.recordTypes![v].includes(rt.id));
        if (off) throw problem(`"${off}" is not offered on ${rt.name} records. Pick another ${place.label.toLowerCase()}.`, place.label);
      }
      if (set.dependsOn) {
        const parent = sets.find((s) => s.id === set.dependsOn!.setId);
        if (!parent) continue;
        const parentVals = placesOf(module, parent).flatMap((p) => valuesAt(p.get(next)));
        if (!parentVals.length) continue;
        const allowed = new Set(parentVals.flatMap((pv) => set.dependsOn!.map[pv] ?? set.options));
        const off = vals.find((v) => !allowed.has(v));
        if (off) throw problem(`"${off}" does not go with ${parentVals.join(', ')}. Pick a ${place.label.toLowerCase()} that fits it.`, place.label);
      }
    }
  }
}

/* ---------- value rules of a field (fix batch 3, F10) ---------- */

/** What is wrong with a text value under the field's rules, or null. Shared wording with the forms. */
export function textProblem(def: Pick<CustomFieldDef, 'label' | 'rules'>, s: string): string | null {
  const r = def.rules;
  if (!r || s === '') return null;
  if (r.minLength !== undefined && s.length < r.minLength) return `${def.label} needs at least ${r.minLength} characters.`;
  if (r.maxLength !== undefined && s.length > r.maxLength) return `${def.label} takes at most ${r.maxLength} characters.`;
  if (r.pattern) {
    let re: RegExp | null = null;
    try { re = new RegExp(r.pattern); } catch { re = null; }
    if (re && !re.test(s)) return `${def.label} must be ${r.patternLabel || 'in the set format'}.`;
  }
  return null;
}

/** What is wrong with a number under the field's rules, or null. */
export function numberProblem(def: Pick<CustomFieldDef, 'label' | 'rules'>, n: number): string | null {
  const r = def.rules;
  if (!r) return null;
  if (r.min !== undefined && n < r.min) return `${def.label} must be ${r.min} or more.`;
  if (r.max !== undefined && n > r.max) return `${def.label} must be ${r.max} or less.`;
  if (r.decimals !== undefined) {
    const places = (String(n).split('.')[1] ?? '').length;
    if (places > r.decimals) return r.decimals === 0 ? `${def.label} must be a whole number.` : `${def.label} takes at most ${r.decimals} digits after the point.`;
  }
  return null;
}
