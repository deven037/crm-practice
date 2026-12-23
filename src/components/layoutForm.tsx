/**
 * New/Edit forms drawn from a layout's published New/Edit page (Customise page layout, module 12c).
 * The forms keep their own inputs; this adds what the admin set per field on the page: required,
 * read-only, help text and "show only when", and hides tabs not meant for the person's role.
 * A layout with no published pages (a 2.x layout) changes nothing.
 */
import { cloneElement, Fragment, isValidElement, ReactElement, ReactNode, useState } from 'react';
import { CustomFieldsSection, CustomFieldValues } from './CustomFieldsSection';
import { isComputed, type CustomValue } from './customFieldValue';
import { getAllSync } from '../data/store';
import type { CustomFieldDef, CustomFieldModule, PageLayout, User } from '../types';
import { conditionMet, LField, LPage } from '../pages/setup/layoutEditorLogic';
import { getAllModuleFields } from '../utils/moduleFields';
import { classNames } from '../utils';

export interface FormRules {
  /** False when the field's "show only when" does not hold for the record as it stands. */
  shown: (key: string) => boolean;
  /** The field's box with the layout's settings applied, or null when it is hidden. */
  wrap: (key: string, el: ReactNode) => ReactNode;
  /** Required fields the layout adds that are still empty (shown fields only), in page order. */
  missing: () => string[];
  /** Marks the form as tried: missing fields show their message. Returns the first missing key, or null. */
  check: () => string | null;
  /** The tabs this person may see. */
  tabs: <T extends { id: string }>(tabs: T[]) => T[];
  /** The tab id a field sits on. */
  tabOf: (key: string) => string | undefined;
  /** The layout has a published New/Edit page: fields are drawn by render(), in its sections. */
  page: boolean;
  /** Hands a field's box to the rules: drawn in place for a 2.x layout (when visible), else kept for render(). */
  put: (key: string, visible: boolean, el: ReactNode) => ReactNode;
  /** The New/Edit page's sections for a tab (the form's own tab when tabId is given, else its own tab bar). */
  render: (opts?: { tabId?: string; nodes?: Record<string, ReactNode>; custom?: CustomProps }) => ReactNode;
}

/** The published New/Edit page of a layout, or undefined for a 2.x layout. */
export function formPage(layout: PageLayout | undefined): LPage | undefined {
  const pages = (layout as (PageLayout & { pages?: LPage[] | null }) | undefined)?.pages;
  return pages?.find((p) => p.kind === 'form');
}

const roleIdOf = (user: Pick<User, 'role' | 'roleId'> | null | undefined) => (user ? user.roleId ?? `role-${user.role}` : null);

/** The layout with only the form tabs this person's role may see (all of them when the page says nothing). */
export function forRole<L extends PageLayout | undefined>(layout: L, user: Pick<User, 'role' | 'roleId'> | null | undefined): L {
  const page = formPage(layout);
  const role = roleIdOf(user);
  if (!layout || !page || !role) return layout;
  const hidden = new Set(page.tabs.filter((t) => t.roles.length && !t.roles.includes(role)).map((t) => t.id));
  if (!hidden.size) return layout;
  const tabs = layout.tabs.filter((t) => !hidden.has(t.id));
  return { ...layout, tabs: tabs.length ? tabs : layout.tabs.slice(0, 1) };
}

/** A record's value for a field key: a core field, or a custom field by its def id or key. */
export function fieldValue(record: object, key: string, customKeyById: Map<string, string>): unknown {
  const r = record as Record<string, unknown>;
  if (key in r) return r[key];
  const custom = r.customFields as Record<string, unknown> | undefined;
  return custom?.[customKeyById.get(key) ?? key];
}

const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

/** Pure core of useFormRules (tested without React). */
export function layoutRules(
  module: CustomFieldModule,
  layout: PageLayout | undefined,
  record: object,
  user: Pick<User, 'role' | 'roleId'> | null | undefined,
  builtInRequired: string[] = [],
  /** Only these fields are drawn through the rules (forms whose own fields do not follow layouts yet). */
  only?: (key: string) => boolean,
) {
  const page = formPage(layout);
  const defs = getAllSync<CustomFieldDef>('customFieldDefs').filter((d) => d.module === module);
  const customKeyById = new Map(defs.map((d) => [d.id, d.key]));
  const role = roleIdOf(user);
  const fields = new Map<string, { field: LField; tab: string }>();
  const allowedTabs = new Set<string>();
  for (const t of page?.tabs ?? []) {
    const allowed = !t.roles.length || !role || t.roles.includes(role);
    if (allowed) allowedTabs.add(t.id);
    for (const s of t.sections ?? []) for (const f of s.fields) if (!fields.has(f.key)) fields.set(f.key, { field: f, tab: t.id });
  }
  // Layouts name a custom field by its key; older rules and conditions by its id: both read the value.
  const values = { ...(record as Record<string, unknown>) };
  const custom = values.customFields as Record<string, unknown> | undefined;
  for (const d of defs) {
    if (!(d.id in values)) values[d.id] = custom?.[d.key];
    if (!(d.key in values)) values[d.key] = custom?.[d.key];
  }
  const shown = (key: string) => {
    const f = fields.get(key);
    if (!f) return true;
    if (!allowedTabs.has(f.tab)) return false;
    return conditionMet(f.field, values);
  };
  const builtIn = new Set([...builtInRequired, ...defs.filter((d) => d.required).flatMap((d) => [d.id, d.key])]);
  const extraRequired = (key: string) => !!fields.get(key)?.field.required && !builtIn.has(key);
  const missing = () => [...fields.keys()].filter((k) => (!only || only(k)) && extraRequired(k) && shown(k) && isEmpty(fieldValue(record, k, customKeyById)));
  const label = (key: string) => getAllModuleFields(module).find((f) => f.key === key)?.label ?? defs.find((d) => d.id === key || d.key === key)?.label ?? key;
  return {
    page,
    fields,
    shown,
    missing,
    extraRequired,
    label,
    tabs: <T extends { id: string }>(tabs: T[]) => (page ? tabs.filter((t) => allowedTabs.has(t.id) || !page.tabs.some((p) => p.id === t.id)) : tabs),
    tabOf: (key: string) => fields.get(key)?.tab,
    customIds: new Set(defs.flatMap((d) => [d.id, d.key])),
    /** Required custom fields the layout leaves off: the form still has to offer them. */
    requiredCustom: defs.filter((d) => d.required && !isComputed(d) && !fields.has(d.key) && !fields.has(d.id)).map((d) => d.key),
  };
}

/**
 * Call it after the form's own useState calls (form tests count them in order).
 * builtInRequired: keys the form already marks and checks itself.
 */
export function useFormRules(
  module: CustomFieldModule,
  layout: PageLayout | undefined,
  record: object,
  user: Pick<User, 'role' | 'roleId'> | null | undefined,
  builtInRequired: string[] = [],
  only?: (key: string) => boolean,
): FormRules {
  const [tried, setTried] = useState(false);
  const [ownTab, setOwnTab] = useState('');
  const r = layoutRules(module, layout, record, user, builtInRequired, only);
  const missingNow = tried ? new Set(r.missing()) : new Set<string>();
  const placed = new Map<string, ReactNode>();

  const wrap = (key: string, el: ReactNode): ReactNode => {
    if (!r.shown(key)) return null;
    const f = r.fields.get(key)?.field;
    if (!f || !isValidElement(el)) return el;
    const box = el as ReactElement<{ className?: string; children?: ReactNode }>;
    const err = missingNow.has(key) ? `${r.label(key)} is required.` : '';
    const extra = [
      f.help ? <span key="lf-help" className="lf-help" data-testid={`layout-help-${key}`}>{f.help}</span> : null,
      err ? <span key="lf-err" className="field-error" role="alert">{err}</span> : null,
    ];
    const cloned = cloneElement(
      box,
      {
        className: classNames(box.props.className, r.extraRequired(key) && 'lf-req', f.readOnly && 'lf-ro', err && 'lf-bad'),
        'data-layout-field': key,
      } as Record<string, unknown>,
      box.props.children,
      ...extra,
    );
    return f.readOnly ? <fieldset key={key} className="lf-lock" disabled aria-label={`${r.label(key)} (read-only)`}>{cloned}</fieldset> : cloned;
  };

  const page = r.page;
  const allowedTabs = page ? page.tabs.filter((t) => r.tabs([{ id: t.id }]).length) : [];

  const put = (key: string, visible: boolean, el: ReactNode): ReactNode => {
    if (!page) return visible ? wrap(key, el) : null;
    placed.set(key, el);
    return null;
  };

  const render = (opts: { tabId?: string; nodes?: Record<string, ReactNode>; custom?: CustomProps } = {}): ReactNode => {
    if (!page || !allowedTabs.length) return null;
    const own = opts.tabId === undefined;
    const tab = allowedTabs.find((t) => t.id === (own ? ownTab : opts.tabId)) ?? allowedTabs[0];
    const node = (key: string): ReactNode => {
      const given = opts.nodes?.[key] ?? placed.get(key);
      if (given !== undefined && given !== null && given !== false) return wrap(key, given);
      if (opts.custom && r.customIds.has(key)) {
        return wrap(key, CustomFieldsSection({ module, target: 'form', mode: 'edit', ...opts.custom, includeIds: [key], bare: true }));
      }
      return null;
    };
    // Fields the form cannot save without, that the layout leaves off: drawn on the first tab so they can be filled in.
    const first = tab.id === allowedTabs[0].id;
    const needed = first ? builtInRequired.filter((k) => !r.fields.has(k) && (opts.nodes?.[k] ?? placed.get(k))) : [];
    const neededCustom = first && opts.custom ? r.requiredCustom : [];
    return (
      <div className="lf-page" data-testid="layout-form-page">

        {own && allowedTabs.length > 1 && (
          <div className="contact-layout-tabs lf-tabs" aria-label="Form layout sections">
            {allowedTabs.map((t) => (
              <button type="button" key={t.id} aria-pressed={t.id === tab.id} className={classNames('contact-ltab', t.id === tab.id && 'active')} onClick={() => setOwnTab(t.id)}>{t.name}</button>
            ))}
          </div>
        )}
        {(tab.sections ?? []).map((s) => {
          const kids = s.fields.map((f) => <Fragment key={f.key}>{node(f.key)}</Fragment>);
          return (
            <section key={s.id} className="lf-sec" data-testid={`layout-section-${s.id}`}>
              {s.title && <h3 className="lf-sec-h">{s.title}</h3>}
              <div className="form-grid lf-grid" style={{ ['--cols' as string]: s.columns }}>{kids}</div>
            </section>
          );
        })}
        {needed.length + neededCustom.length > 0 && (
          <section className="lf-sec" data-testid="layout-section-needed">
            <div className="form-grid lf-grid" style={{ ['--cols' as string]: 2 }}>
              {needed.map((k) => <Fragment key={k}>{opts.nodes?.[k] ?? placed.get(k)}</Fragment>)}
              {neededCustom.map((k) => <Fragment key={k}>{CustomFieldsSection({ module, target: 'form', mode: 'edit', ...opts.custom!, includeIds: [k], bare: true })}</Fragment>)}
            </div>
          </section>
        )}
      </div>
    );
  };

  return {
    shown: r.shown,
    wrap,
    put,
    render,
    page: !!page,
    missing: r.missing,
    check: () => {
      setTried(true);
      const first = r.missing()[0] ?? null;
      if (first) setOwnTab(r.tabOf(first) ?? ownTab);
      return first;
    },
    tabs: r.tabs,
    tabOf: r.tabOf,
  };
}

/** What custom fields need to be drawn inside a layout's sections. */
export interface CustomProps {
  values: CustomFieldValues;
  onChange: (key: string, value: CustomValue) => void;
  errors?: Record<string, string>;
  saved?: CustomFieldValues;
}
