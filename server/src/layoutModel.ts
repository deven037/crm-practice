/** Customise page layout: page shapes, the checks before publishing, and keeping 2.x form tabs in step. */
import { z } from 'zod';
import { store } from './db.js';
import { moduleFields } from './setupModel.js';
import { CustomFieldModule, LayoutCategory, LayoutPage, PageLayout, User } from './types.js';

const id = z.string().trim().min(1).max(80);
const fieldKey = z.string().trim().min(1).max(80);

const layoutField = z.object({
  key: fieldKey,
  required: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  help: z.string().max(300).optional(),
  showWhen: z.object({ field: fieldKey, values: z.array(z.string().max(120)).min(1).max(50) }).nullable().optional(),
});

const section = z.object({
  id,
  title: z.string().trim().max(80).default(''),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  fields: z.array(layoutField).max(120),
});

const card = z.object({
  id,
  kind: z.string().trim().min(1).max(60),
  w: z.number().int().min(1).max(12),
  h: z.number().int().min(1).max(40),
  fields: z.array(fieldKey).max(120).optional(),
});

const pageTab = z.object({
  id,
  name: z.string().trim().min(1, 'Every tab needs a name.').max(60),
  roles: z.array(id).max(60).default([]),
  sections: z.array(section).max(30).optional(),
  cards: z.array(card).max(40).optional(),
});

export const pageSchema = z.object({
  id,
  name: z.string().trim().min(1, 'Every page needs a name.').max(60),
  kind: z.enum(['form', 'record']),
  tabs: z.array(pageTab).min(1, 'Every page needs a tab.').max(20),
});

export const pagesSchema = z
  .array(pageSchema)
  .min(2)
  .max(12)
  .superRefine((pages, ctx) => {
    if (pages.filter((p) => p.kind === 'form').length !== 1) ctx.addIssue({ code: 'custom', message: 'A layout has exactly one New/Edit page.' });
    if (!pages.some((p) => p.kind === 'record' && p.name === 'Detail')) ctx.addIssue({ code: 'custom', message: 'A layout always has a Detail page.' });
    const names = pages.map((p) => p.name.toLowerCase());
    if (new Set(names).size !== names.length) ctx.addIssue({ code: 'custom', message: 'Two pages have the same name.' });
  });

/** Fields a record cannot be saved without, beyond those marked required in Setup. */
const ALWAYS_REQUIRED: Record<CustomFieldModule, string[]> = {
  leads: ['name'], contacts: ['name'], accounts: ['name'], deals: ['name'], products: ['name'],
  tickets: ['subject'], campaigns: ['name'], quotes: [],
};

export interface LayoutProblem {
  level: 'error' | 'warning';
  page: string;
  message: string;
}

/** The checks Publish runs. Errors block publishing. */
export function checkLayout(layout: PageLayout, pages: LayoutPage[]): LayoutProblem[] {
  const out: LayoutProblem[] = [];
  const defs = store.customFieldDefs.all();
  const fields = moduleFields(layout.module, defs);
  const known = new Set(fields.map((f) => f.key));
  const label = (k: string) => fields.find((f) => f.key === k)?.label ?? k;
  const form = pages.find((p) => p.kind === 'form');
  if (form) {
    const onForm = new Set(form.tabs.flatMap((t) => (t.sections ?? []).flatMap((s) => s.fields.map((f) => f.key))));
    const required = [...ALWAYS_REQUIRED[layout.module], ...defs.filter((d) => d.module === layout.module && d.required).map((d) => d.key)];
    for (const k of required) if (!onForm.has(k)) out.push({ level: 'error', page: form.name, message: `${label(k)} is required but is not on the form, so records could not be saved.` });
    for (const t of form.tabs) {
      for (const s of t.sections ?? []) {
        for (const f of s.fields) {
          if (f.showWhen && !onForm.has(f.showWhen.field)) {
            out.push({ level: 'error', page: form.name, message: `${label(f.key)} shows only when ${label(f.showWhen.field)} has a value, but ${label(f.showWhen.field)} is not on the form.` });
          }
          if (f.showWhen?.field === f.key) out.push({ level: 'error', page: form.name, message: `${label(f.key)} cannot depend on itself.` });
          if (f.required && f.readOnly) out.push({ level: 'error', page: form.name, message: `${label(f.key)} is both required and read-only here.` });
        }
      }
    }
  }
  for (const p of pages) {
    for (const t of p.tabs) {
      const keys = [...(t.sections ?? []).flatMap((s) => s.fields.map((f) => f.key)), ...(t.cards ?? []).flatMap((c) => c.fields ?? [])];
      for (const k of keys) if (!known.has(k)) out.push({ level: 'error', page: p.name, message: `"${k}" is not a field of this module any more. Take it off the ${t.name} tab.` });
      const dupes = keys.filter((k, i) => p.kind === 'form' && keys.indexOf(k) !== i);
      for (const k of new Set(dupes)) out.push({ level: 'error', page: p.name, message: `${label(k)} is on the ${t.name} tab twice.` });
      const empty = p.kind === 'form' ? !(t.sections ?? []).some((s) => s.fields.length) : !(t.cards ?? []).length;
      if (empty) out.push({ level: 'warning', page: p.name, message: `The ${t.name} tab is empty.` });
      for (const s of t.sections ?? []) if (!s.fields.length) out.push({ level: 'warning', page: p.name, message: `The ${s.title || 'untitled'} section on ${t.name} is empty.` });
      // Hidden from every role that can open this tab.
      for (const k of new Set(keys)) {
        const access = defs.find((d) => d.module === layout.module && d.key === k)?.access;
        if (!access) continue;
        const who = t.roles.length ? t.roles : store.roleDefs.all().map((r) => r.id);
        if (who.length && who.every((r) => access[r] === 'hidden')) out.push({ level: 'warning', page: p.name, message: `${label(k)} on ${t.name} is hidden from everyone who can see that tab.` });
      }
    }
  }
  return out;
}

/** 2.x screens still read `tabs` (field keys per tab): keep them in step with the published New/Edit page. */
export function legacyTabs(pages: LayoutPage[]): PageLayout['tabs'] {
  const form = pages.find((p) => p.kind === 'form');
  return (form?.tabs ?? []).map((t) => ({ id: t.id, label: t.name, fieldKeys: (t.sections ?? []).flatMap((s) => s.fields.map((f) => f.key)) }));
}

/** Pages for a 2.x layout that has only form tabs. Ids come from the layout's, so every read gives the same pages. */
export function pagesFromLegacy(layout: PageLayout): LayoutPage[] {
  const keys = [...new Set(layout.tabs.flatMap((t) => t.fieldKeys))];
  const p = layout.id;
  return [
    {
      id: `${p}-form`, name: 'New/Edit', kind: 'form',
      tabs: layout.tabs.map((t, i) => ({ id: t.id, name: t.label, roles: [], sections: [{ id: `${p}-sec-${i}`, title: '', columns: 2 as const, fields: t.fieldKeys.map((key) => ({ key })) }] })),
    },
    { id: `${p}-detail`, name: 'Detail', kind: 'record', tabs: [{ id: `${p}-overview`, name: 'Overview', roles: [], cards: [{ id: `${p}-details`, kind: 'details', w: 12, h: 6, fields: keys }] }] },
    { id: `${p}-history`, name: 'History', kind: 'record', tabs: [{ id: `${p}-changes`, name: 'All changes', roles: [], cards: [{ id: `${p}-history-card`, kind: 'history', w: 12, h: 8 }] }] },
  ];
}

/**
 * Layouts saved before 3.0 pages (old Render banks) read as if they had them: pages from their
 * form tabs, published, in the module's first category. Nothing is written until the layout is saved.
 */
export function upgradeLayout(l: PageLayout): PageLayout {
  if (l.draft && l.categoryId !== undefined) return l;
  const pages = l.pages ?? l.draft ?? pagesFromLegacy(l);
  return {
    description: '', products: [], roles: [], branches: [], active: true, order: l.isDefault ? 1000 : 0, version: 1,
    updatedBy: 'Harbor CRM', updatedAt: new Date(0).toISOString(),
    ...l,
    categoryId: l.categoryId ?? categoriesOf(l.module)[0].id,
    draft: l.draft ?? structuredClone(pages),
    pages: l.pages === undefined ? structuredClone(pages) : l.pages,
  };
}

/** A module's categories in order; a module with none has a "General" one (saved when first written). */
export function categoriesOf(module: CustomFieldModule): LayoutCategory[] {
  const list = store.layoutCategories.all().filter((c) => c.module === module).sort((a, b) => a.order - b.order);
  return list.length ? list : [{ id: `cat-general-${module}`, module, name: 'General', description: 'Layouts for any record.', color: '#8a93a6', order: 0 }];
}

/** Saves the module's "General" category if it exists only as a stand-in. */
export function saveCategories(module: CustomFieldModule) {
  for (const c of categoriesOf(module)) if (!store.layoutCategories.get(c.id)) store.layoutCategories.create(c);
}
export function moduleLayouts(module: CustomFieldModule): PageLayout[] {
  return store.pageLayouts
    .all()
    .filter((l) => l.module === module)
    .map(upgradeLayout)
    .sort((a, b) => Number(a.isDefault) - Number(b.isDefault) || (a.order ?? 0) - (b.order ?? 0));
}

/** The Setup role a person has: their roleId, or the built-in role of their sign-in tier. */
export function roleIdOf(user: Pick<User, 'role' | 'roleId'>): string {
  return user.roleId ?? `role-${user.role}`;
}

/** Whether a person may choose this layout on New, and if not, why (for Preview as). */
export function whyNotOffered(l: PageLayout, roleId: string, branchId: string | null | undefined): string | null {
  if (l.active === false) return 'Switched off';
  if (!l.pages) return 'Not published yet';
  if (l.roles?.length && !l.roles.includes(roleId)) return 'Not for this role';
  if (l.branches?.length && (!branchId || !l.branches.includes(branchId))) return 'Not for this branch';
  return null;
}
