/**
 * Values of the fields people never type: formulas and roll-ups are worked out when a record is
 * shown (never stored), auto-numbers are given once when a record is created.
 */
import { store } from './db.js';
import { evaluateFormula, FormulaValue, formulaName, parseFormula } from './formula.js';
import { CORE_FIELDS } from './setupModel.js';
import { CustomFieldDef, CustomFieldModule } from './types.js';

type Row = { id: string; customFields?: Record<string, unknown> } & Record<string, unknown>;

const collectionOf = (module: CustomFieldModule) => (store as unknown as Record<string, { all: () => Row[] }>)[module];

/** The key a child record uses to point at a parent: deals -> dealId, accounts -> accountId. */
export const parentKey = (parent: CustomFieldModule) => `${parent.replace(/s$/, '')}Id`;

function plain(v: unknown): FormulaValue {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.join(', ');
  return null;
}

/** A record's own values by field key: its own fields, then fields made in Setup. */
export function rawValues(module: CustomFieldModule, record: Row, defs: CustomFieldDef[]): Record<string, FormulaValue> {
  const out: Record<string, FormulaValue> = Object.create(null);
  for (const f of CORE_FIELDS[module]) out[f.key] = plain(record[f.key]);
  for (const d of defs.filter((x) => x.module === module)) out[d.key] = plain(record.customFields?.[d.key]);
  return out;
}

function rollup(def: CustomFieldDef, module: CustomFieldModule, record: Row): FormulaValue {
  const r = def.rollup;
  if (!r) return null;
  const key = parentKey(module);
  const valueAt = (c: Row, f: string) => (f in c ? c[f] : c.customFields?.[f]);
  // A module without a built-in link to this one is followed through the link fields made in Setup.
  const links = CORE_FIELDS[r.module].some((f) => f.key === key) ? [] : (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === r.module && d.type === 'lookup' && d.target === module).map((d) => d.key);
  const children = collectionOf(r.module).all().filter((c) => (c[key] === record.id || links.some((k) => c.customFields?.[k] === record.id))
    && (!r.where || [valueAt(c, r.where.field)].flat().some((v) => r.where!.values.includes(String(v)))));
  if (r.op === 'count') return children.length;
  const nums = children
    .map((c) => Number(r.field! in c ? c[r.field!] : c.customFields?.[r.field!]))
    .filter((n) => Number.isFinite(n));
  if (!nums.length) return r.op === 'sum' ? 0 : null;
  if (r.op === 'sum') return nums.reduce((a, b) => a + b, 0);
  if (r.op === 'min') return Math.min(...nums);
  if (r.op === 'max') return Math.max(...nums);
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

/**
 * Every value of a record, formulas and roll-ups included, by field key. A formula that
 * cannot be worked out (bad text, a circle) gives blank.
 */
export function allValues(module: CustomFieldModule, record: Row, defs: CustomFieldDef[] = store.customFieldDefs.all(), today?: Date) {
  const values = rawValues(module, record, defs);
  const mine = defs.filter((d) => d.module === module);
  for (const d of mine.filter((x) => x.type === 'rollup')) values[d.key] = rollup(d, module, record);
  const formulas = mine.filter((d) => d.type === 'formula' && d.formula);
  for (const d of formulas) values[d.key] = null;
  // Formulas can read other formulas: repeat until nothing changes (at most once per formula).
  const byName = (): Record<string, FormulaValue> => {
    const keyed: Record<string, FormulaValue> = Object.create(null);
    for (const f of CORE_FIELDS[module]) { keyed[formulaName(f.key)] = values[f.key]; keyed[formulaName(f.label)] = values[f.key]; }
    for (const f of mine) { keyed[formulaName(f.key)] = values[f.key]; keyed[formulaName(f.label)] = values[f.key]; }
    keyed.recordtype = plain(record.recordTypeId);
    return keyed;
  };
  for (let pass = 0; pass <= formulas.length; pass++) {
    let changed = false;
    for (const d of formulas) {
      let v: FormulaValue = null;
      try {
        v = evaluateFormula(parseFormula(d.formula!), { values: byName(), today });
      } catch {
        v = null;
      }
      if (v !== values[d.key]) { values[d.key] = v; changed = true; }
    }
    if (!changed) break;
  }
  return values;
}

/** The next auto-number for a field, e.g. {RT}-{YYYY}-{0000} -> RB-2026-0007. */
export function nextAutoNumber(def: CustomFieldDef, module: CustomFieldModule, recordTypeCode = '', now = new Date()): string {
  const pattern = def.autoFormat ?? '{0000}';
  const fill = (n: number) =>
    pattern
      .replace(/\{RT\}/g, recordTypeCode)
      .replace(/\{YYYY\}/g, String(now.getFullYear()))
      .replace(/\{MM\}/g, String(now.getMonth() + 1).padStart(2, '0'))
      .replace(/\{(0+)\}/, (_m, zeros: string) => String(n).padStart(zeros.length, '0'));
  const taken = new Set(collectionOf(module).all().map((r) => String(r.customFields?.[def.key] ?? '')).filter(Boolean));
  let n = taken.size + 1;
  while (taken.has(fill(n))) n++;
  return fill(n);
}

/**
 * Gives an auto-number to every record that has none (finding F7): records made before the
 * field existed, oldest first, numbered for the year (and month) they were created.
 * Runs when Setup is published. Returns how many records were numbered.
 */
export function backfillAutoNumbers(): number {
  let filled = 0;
  for (const def of store.customFieldDefs.all().filter((d) => d.type === 'auto')) {
    const module = def.module as CustomFieldModule;
    const col = (store as unknown as Record<string, { all: () => Row[]; update: (id: string, patch: object) => unknown }>)[module];
    if (!col) continue;
    const missing = col.all()
      .filter((r) => r.customFields?.[def.key] === undefined || r.customFields?.[def.key] === null || r.customFields?.[def.key] === '')
      .sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
    for (const r of missing) {
      const rt = r.recordTypeId ? store.recordTypes.get(String(r.recordTypeId)) : undefined;
      const made = Date.parse(String(r.createdAt ?? ''));
      const value = nextAutoNumber(def, module, rt?.code ?? '', Number.isNaN(made) ? new Date() : new Date(made));
      col.update(r.id, { customFields: { ...(r.customFields ?? {}), [def.key]: value } });
      filled++;
    }
  }
  return filled;
}
