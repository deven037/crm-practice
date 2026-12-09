/**
 * What a custom field holds and how it reads: choices for picklists (their own or a shared Setup list),
 * records a lookup can point to, and the value as text for record pages, lists and exports.
 */
import { getAllSync } from '../data/store';
import type { CustomFieldDef, CustomFieldModule, StatusCodeSet } from '../types';
import { formatCurrency, formatDate } from '../utils';

export type CustomValue = string | number | boolean | null | string[];

/** Fields that the server works out: shown, never typed. */
export const COMPUTED_TYPES = ['formula', 'rollup', 'auto'] as const;
export const isComputed = (d: Pick<CustomFieldDef, 'type'>) => (COMPUTED_TYPES as readonly string[]).includes(d.type);

/** A picklist's choices: the shared Setup list it uses, else its own. */
export function choicesOf(def: Pick<CustomFieldDef, 'options' | 'listId'>): string[] {
  if (def.listId) {
    const list = getAllSync<StatusCodeSet>('statusCodeSets').find((s) => s.id === def.listId);
    if (list) return list.options;
  }
  return def.options ?? [];
}

const NAME_FIELD: Partial<Record<CustomFieldModule, string>> = { tickets: 'subject', quotes: 'quoteNumber' };
const BASE: Partial<Record<CustomFieldModule, string>> = {
  leads: '/leads', contacts: '/contacts', accounts: '/accounts', deals: '/deals', products: '/products',
  campaigns: '/campaigns', tickets: '/tickets', quotes: '/quotes',
};

/** Records a lookup may point to, by name. */
export function lookupChoices(def: Pick<CustomFieldDef, 'target'>): { value: string; label: string }[] {
  if (!def.target) return [];
  const field = NAME_FIELD[def.target] ?? 'name';
  return getAllSync<Record<string, unknown> & { id: string }>(def.target)
    .map((r) => ({ value: r.id, label: String(r[field] ?? r.id) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Where a lookup's value opens, or null. */
export function lookupLink(def: Pick<CustomFieldDef, 'target'>, value: unknown): string | null {
  return def.target && typeof value === 'string' && value && BASE[def.target] ? `${BASE[def.target]}/${value}` : null;
}

/** The value as people read it ('' when empty). */
export function customText(def: Pick<CustomFieldDef, 'type' | 'target'>, v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  if (Array.isArray(v)) return v.map(String).join(', ');
  switch (def.type) {
    case 'checkbox': return v === true || v === 'true' ? 'Yes' : 'No';
    case 'currency': return typeof v === 'number' ? formatCurrency(v) : String(v);
    case 'number':
    case 'formula':
    case 'rollup': return typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(v);
    case 'date': return typeof v === 'string' ? formatDate(v) : String(v);
    case 'lookup': return lookupChoices(def).find((o) => o.value === v)?.label ?? String(v);
    default: return String(v);
  }
}
