import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { getAllSync } from '../data/store';
import { CustomFieldDef, CustomFieldModule, LayoutDef, LayoutTarget } from '../types';
import { Select } from './Select';
import { DatePicker } from './DatePicker';
import type { FormRules } from './layoutForm';
import { fittingChoices, customText, CustomValue, isComputed, lookupChoices, lookupLink } from './customFieldValue';
import { newRecordType } from '../data/newRecordType';
import { ruleProblem } from './fieldRules';
import { ownModule } from '../ownModule';
import { currencySymbol } from '../bankFormat';

export type CustomFieldValues = Record<string, CustomValue>;

function getModuleFields(module: CustomFieldModule): CustomFieldDef[] {
  return getAllSync<CustomFieldDef>('customFieldDefs').filter((d) => d.module === module);
}

/** A layout names a custom field by its key (3.0 pages) or its id (older layouts): either matches. */
export const matchesField = (d: Pick<CustomFieldDef, 'id' | 'key'>, ids: string[]) => ids.includes(d.id) || ids.includes(d.key);

/**
 * Fields to render for a given module+target, in saved layout order. Falls back to
 * "every custom field for this module, creation order" when no layout has been saved
 * yet, so a newly-defined field is visible somewhere before an admin explicitly
 * designs a layout. Defensively drops any field id that no longer resolves to a def.
 */
function getLayoutFields(module: CustomFieldModule, target: LayoutTarget): CustomFieldDef[] {
  const defs = getModuleFields(module);
  const layout = getAllSync<LayoutDef>('layouts').find((l) => l.module === module && l.target === target);
  if (!layout) return defs;
  return layout.fieldIds.map((id) => defs.find((d) => d.id === id || d.key === id)).filter((d): d is CustomFieldDef => Boolean(d));
}

const isBlank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

export function validateCustomFields(
  module: CustomFieldModule,
  target: LayoutTarget,
  values: CustomFieldValues,
  includeIds?: string[],
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of getLayoutFields(module, target)) {
    if (includeIds && !matchesField(field, includeIds)) continue;
    if (isComputed(field)) continue;
    if (field.required && isBlank(values[field.key])) { errors[field.key] = `${field.label} is required.`; continue; }
    // Pattern, length, decimals and range set in Setup › Fields (fix batch 3, F10).
    const problem = ruleProblem(field, values[field.key]);
    if (problem) errors[field.key] = problem;
  }
  return errors;
}

export function CustomFieldsSection({
  module,
  target,
  mode,
  values,
  onChange,
  errors,
  includeIds,
  rules,
  bare,
  saved,
}: {
  module: CustomFieldModule;
  target: LayoutTarget;
  mode: 'edit' | 'view';
  values: CustomFieldValues;
  onChange?: (key: string, value: CustomValue) => void;
  errors?: Record<string, string>;
  /** When set (e.g. by a Page Layout's tab), only these fields render (by id or key) — everything else is omitted, not just hidden. */
  includeIds?: string[];
  /** The layout's field settings (required, read-only, help, show only when), from useFormRules. */
  rules?: FormRules;
  /** The values a saved record already has: a field marked "cannot be changed later" is shut once it has one. */
  saved?: CustomFieldValues;
  /** Only the field boxes, no wrapper: a layout section places them (any of the module's fields). */
  bare?: boolean;
}) {
  const allFields = bare ? getModuleFields(module) : getLayoutFields(module, target);
  const fields = includeIds ? allFields.filter((f) => matchesField(f, includeIds)) : allFields;
  if (fields.length === 0) return null;
  // A published layout page draws custom fields inside its own sections (FormRules.render).
  if (rules?.page && mode === 'edit') return null;

  // Renders bare dt/dd or field blocks — no card/heading of its own — so callers embed
  // this directly inside their existing <dl className="detail-list"> (view) or
  // <div className="form-grid"> (edit), merging custom fields into the same form/detail
  // surface as standard fields rather than a visually separate section.
  if (mode === 'view') {
    return (
      <>
        {fields.map((f) => {
          const v = values[f.key];
          const text = customText(f, v) || '—';
          const to = f.type === 'lookup' ? lookupLink(f, v) : null;
          return (
            <Fragment key={f.id}>
              <dt>{f.label}</dt>
              <dd>{to ? <Link className="link" to={to}>{text}</Link> : text}</dd>
            </Fragment>
          );
        })}
      </>
    );
  }

  const boxes = fields.map((f) => {
    const raw = values[f.key];
    const controlId = `custom-field-${f.id}`;
    const errorId = `${controlId}-error`;
    const error = errors?.[f.key];
    const aria = { 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? errorId : undefined } as const;
    const set = (v: CustomValue) => onChange?.(f.key, v);
    const num = (s: string) => (s === '' ? null : Number(s));
    let control: React.ReactNode;
    switch (f.type) {
      case 'number':
        control = <input id={controlId} className="input" type="number" inputMode="decimal" value={typeof raw === 'number' ? raw : ''} onChange={(e) => set(num(e.target.value))} {...aria} />;
        break;
      case 'currency':
        control = (
          <div className="cf-money">
            <span aria-hidden="true">{currencySymbol()}</span>
            <input id={controlId} className="input" type="number" inputMode="decimal" min={0} step="any" value={typeof raw === 'number' ? raw : ''} onChange={(e) => set(num(e.target.value))} {...aria} />
          </div>
        );
        break;
      case 'date':
        control = <DatePicker id={controlId} value={typeof raw === 'string' ? raw : null} onChange={(iso) => set(iso)} ariaInvalid={Boolean(error)} ariaDescribedby={error ? errorId : undefined} />;
        break;
      case 'dropdown': {
        const opts = fittingChoices(f, values, newRecordType(), raw);
        control = (
          <Select id={controlId} value={typeof raw === 'string' ? raw : ''} placeholder="Choose…"
            options={[{ value: '', label: 'None' }, ...opts.map((o) => ({ value: o, label: o }))]}
            onChange={(v) => set(v || null)} ariaInvalid={Boolean(error)} ariaDescribedby={error ? errorId : undefined} />
        );
        break;
      }
      case 'multi': {
        const picked = Array.isArray(raw) ? raw : typeof raw === 'string' && raw ? raw.split(',').map((s) => s.trim()) : [];
        control = (
          <div id={controlId} className="cf-multi" role="group" aria-label={f.label} {...aria}>
            {fittingChoices(f, values, newRecordType(), picked).map((o) => {
              const on = picked.includes(o);
              return (
                <button key={o} type="button" className={on ? 'cf-chip on' : 'cf-chip'} aria-pressed={on}
                  onClick={() => set(on ? picked.filter((x) => x !== o) : [...picked, o])}>{o}</button>
              );
            })}
          </div>
        );
        break;
      }
      case 'checkbox':
        control = (
          <label className="switch-row">
            <label className="switch">
              <input id={controlId} type="checkbox" checked={raw === true} onChange={(e) => set(e.target.checked)} {...aria} />
              <span className="switch-slider" />
            </label>
          </label>
        );
        break;
      case 'lookup':
        control = (
          <Select id={controlId} value={typeof raw === 'string' ? raw : ''} placeholder="Choose a record…"
            options={[{ value: '', label: 'None' }, ...lookupChoices(f)]}
            onChange={(v) => set(v || null)} ariaInvalid={Boolean(error)} ariaDescribedby={error ? errorId : undefined} />
        );
        break;
      case 'formula':
      case 'rollup':
      case 'auto':
        control = <output id={controlId} className="input cf-computed" aria-live="polite">{customText(f, raw) || (f.type === 'auto' ? 'Given when saved' : 'Worked out when saved')}</output>;
        break;
      case 'file':
        control = <input id={controlId} className="input" type="url" placeholder="Link to the document" value={typeof raw === 'string' ? raw : ''} onChange={(e) => set(e.target.value)} {...aria} />;
        break;
      default:
        control = <input id={controlId} className="input" value={typeof raw === 'string' ? raw : raw == null ? '' : String(raw)} onChange={(e) => set(e.target.value)} {...aria} />;
    }
    const extra = ownModule(module)?.fields[f.key];
    if (extra?.long) control = <textarea id={controlId} className="input" rows={4} value={raw == null ? '' : String(raw)} onChange={(e) => set(e.target.value)} {...aria} />;
    const shut = !!extra?.lock && !!saved && !isBlank(saved[f.key]);
    if (shut) control = <output id={controlId} className="input cf-computed">{customText(f, raw)}</output>;
    const box = (
      <div className={extra?.long ? 'field field-span' : 'field'} key={f.id} data-testid={`custom-field-${f.key}`}>
        <label className="field-label" htmlFor={controlId}>
          {f.label}
          {f.required && !isComputed(f) ? ' *' : ''}
        </label>
        {control}
        {shut && <span className="lf-help">Cannot be changed after saving.</span>}
        {f.help && <span className="lf-help">{f.help}</span>}
        {error && <span className="field-error" id={errorId}>{error}</span>}
      </div>
    );
    return rules ? <Fragment key={f.id}>{rules.wrap(f.key, box)}</Fragment> : box;
  });
  return bare ? boxes[0] : <>{boxes}</>;
}
