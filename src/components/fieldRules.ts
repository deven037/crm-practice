/**
 * Value rules of a text, number or money field (fix batch 3, F10), checked on the form with the same
 * wording the server uses (server/src/fieldChecks.ts textProblem and numberProblem).
 */
import type { CustomFieldDef, FieldValueRules } from '../types';

/** Common Indian banking formats, offered as presets in Setup › Fields. */
export const PATTERN_PRESETS: { id: string; name: string; pattern: string; label: string }[] = [
  { id: 'pan', name: 'PAN', pattern: '^[A-Z]{5}[0-9]{4}[A-Z]$', label: 'a PAN like ABCDE1234F' },
  { id: 'ifsc', name: 'IFSC', pattern: '^[A-Z]{4}0[A-Z0-9]{6}$', label: 'an IFSC like HDFC0001234' },
  { id: 'gstin', name: 'GSTIN', pattern: '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$', label: 'a GSTIN like 27ABCDE1234F1Z5' },
  { id: 'aadhaar4', name: 'Aadhaar, last 4 digits', pattern: '^[0-9]{4}$', label: '4 digits' },
  { id: 'mobile', name: 'Indian mobile number', pattern: '^[6-9][0-9]{9}$', label: 'a 10-digit mobile number' },
  { id: 'pincode', name: 'PIN code', pattern: '^[1-9][0-9]{5}$', label: 'a 6-digit PIN code' },
];

export function textProblem(def: Pick<CustomFieldDef, 'label'> & { rules?: FieldValueRules }, s: string): string | null {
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

export function numberProblem(def: Pick<CustomFieldDef, 'label'> & { rules?: FieldValueRules }, n: number): string | null {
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

/** The problem with a value of a field under its rules, or null. */
export function ruleProblem(def: CustomFieldDef, v: unknown): string | null {
  if (!def.rules || v === undefined || v === null || v === '') return null;
  if (def.type === 'text') return textProblem(def, String(v));
  if (def.type === 'number' || def.type === 'currency') {
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[\p{Sc}\s,]/gu, ''));
    return Number.isFinite(n) ? numberProblem(def, n) : `${def.label} must be a number.`;
  }
  return null;
}
