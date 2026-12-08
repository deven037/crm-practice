/**
 * New/Edit forms drawn from a layout's published New/Edit page (Customise page layout, module 12c).
 * The forms keep their own inputs; this adds what the admin set per field on the page: required,
 * read-only, help text and "show only when", and hides tabs not meant for the person's role.
 * A layout with no published pages (a 2.x layout) changes nothing.
 */
import { cloneElement, isValidElement, ReactElement, ReactNode, useState } from 'react';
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
  const values = { ...(record as Record<string, unknown>) };
  for (const d of defs) if (!(d.id in values)) values[d.id] = (values.customFields as Record<string, unknown> | undefined)?.[d.key];
  const shown = (key: string) => {
    const f = fields.get(key);
    if (!f) return true;
    if (!allowedTabs.has(f.tab)) return false;
    return conditionMet(f.field, values);
  };
  const builtIn = new Set([...builtInRequired, ...defs.filter((d) => d.required).map((d) => d.id)]);
  const extraRequired = (key: string) => !!fields.get(key)?.field.required && !builtIn.has(key);
  const missing = () => [...fields.keys()].filter((k) => (!only || only(k)) && extraRequired(k) && shown(k) && isEmpty(fieldValue(record, k, customKeyById)));
  const label = (key: string) => getAllModuleFields(module).find((f) => f.key === key)?.label ?? defs.find((d) => d.id === key)?.label ?? key;
  return {
    page,
    fields,
    shown,
    missing,
    extraRequired,
    label,
    tabs: <T extends { id: string }>(tabs: T[]) => (page ? tabs.filter((t) => allowedTabs.has(t.id) || !page.tabs.some((p) => p.id === t.id)) : tabs),
    tabOf: (key: string) => fields.get(key)?.tab,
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
  const r = layoutRules(module, layout, record, user, builtInRequired, only);
  const missingNow = tried ? new Set(r.missing()) : new Set<string>();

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

  return {
    shown: r.shown,
    wrap,
    missing: r.missing,
    check: () => {
      setTried(true);
      return r.missing()[0] ?? null;
    },
    tabs: r.tabs,
    tabOf: r.tabOf,
  };
}
