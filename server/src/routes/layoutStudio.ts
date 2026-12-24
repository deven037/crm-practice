import { Request, Router } from 'express';
import { z } from 'zod';
import { newId, store } from '../db.js';
import { ApiError, conflict, notFound } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  categoriesOf,
  checkLayout,
  legacyTabs,
  moduleLayouts,
  pagesSchema,
  roleIdOf,
  saveCategories,
  upgradeLayout,
  whyNotOffered,
} from '../layoutModel.js';
import { standardPages } from '../seed.js';
import { renameLayoutInRules, rulesUsingLayout, workingSettings } from './setup.js';
import { modulesNow } from '../modules.js';
import { inModules } from '../moduleParam.js';
import { ownModule } from '../ownModule.js';
import { ownPages } from '../ownSetup.js';
import { CustomFieldModule, LayoutPage, PageLayout, SetupRule } from '../types.js';

/**
 * Customise page layout (each module's ToolBox) and "Choose a layout" on New.
 * Mounted at /pageLayouts before the 2.x CRUD routes, which stay for screens not yet moved.
 */
export const layoutStudioRouter = Router();

const KEEP_VERSIONS = 20;
const moduleParam = inModules('fields');
const parseModule = (m: string) => moduleParam.parse(m) as CustomFieldModule;

function load(id: string): PageLayout {
  const l = store.pageLayouts.get(id);
  if (!l) throw notFound('Page layout');
  return upgradeLayout(l);
}

/** Saves a layout (and the module's stand-in category, so its categoryId is real). */
function save(l: PageLayout, req: Request): PageLayout {
  saveCategories(l.module);
  const next = { ...l, updatedBy: req.user!.name, updatedAt: new Date().toISOString() };
  store.pageLayouts.replace(l.id, next);
  return next;
}

function recordCollection(module: CustomFieldModule) {
  return (store as unknown as Record<string, { all: () => { id: string; layoutName?: string | null }[]; update: (id: string, p: object) => unknown }>)[module];
}

const usedBy = (l: PageLayout) =>
  recordCollection(l.module).all().filter((r) => r.layoutName === l.name || (l.isDefault && !r.layoutName)).length;

/* ---------- the Layouts screen ---------- */

layoutStudioRouter.get('/studio/:module', requireAuth, requireRole('admin'), (req, res) => {
  const module = parseModule(req.params.module);
  res.json({
    categories: categoriesOf(module),
    layouts: moduleLayouts(module).map((l) => ({
      ...l,
      usedBy: usedBy(l),
      unpublished: !l.pages || JSON.stringify(l.pages) !== JSON.stringify(l.draft),
    })),
  });
});

const details = z.object({
  name: z.string().trim().min(1, 'Give the layout a name.').max(60),
  description: z.string().trim().max(300).default(''),
  categoryId: z.string().min(1, 'Choose a category.'),
  products: z.array(z.string().max(80)).max(50).default([]),
  roles: z.array(z.string().max(80)).max(60).default([]),
  branches: z.array(z.string().max(80)).max(200).default([]),
  isDefault: z.boolean().default(false),
});

function checkDetails(module: CustomFieldModule, body: z.infer<typeof details>, selfId?: string) {
  if (!categoriesOf(module).some((c) => c.id === body.categoryId)) throw new ApiError(422, 'validation_error', 'That category does not exist.');
  const clash = store.pageLayouts.all().find((l) => l.module === module && l.id !== selfId && l.name.toLowerCase() === body.name.toLowerCase());
  if (clash) throw conflict('name_taken', `There is already a layout called ${clash.name}.`);
}

function makeDefault(l: PageLayout) {
  for (const other of store.pageLayouts.all().filter((x) => x.module === l.module && x.isDefault && x.id !== l.id)) {
    store.pageLayouts.update(other.id, { isDefault: false });
  }
}

const createBody = details.extend({
  /** 'basic' or the id of a layout to copy. */
  startFrom: z.string().min(1).default('basic'),
  /** Extra pages beyond New/Edit and Detail, e.g. History or Credit review. */
  pages: z.array(z.string().trim().min(1).max(60)).max(10).default(['History']),
});

layoutStudioRouter.post('/studio/:module', requireAuth, requireRole('admin'), validateBody(createBody), (req, res) => {
  const module = parseModule(req.params.module);
  const body = req.body as z.infer<typeof createBody>;
  checkDetails(module, body);
  const id = newId('pagelayout');
  const base = body.startFrom === 'basic' ? null : load(body.startFrom);
  if (base && base.module !== module) throw notFound('Page layout');
  const own = ownModule(module);
  const basic = own ? ownPages(own, store.customFieldDefs.all()) : standardPages(module, store.pageLayouts.get(`layout-default-${module}`)?.tabs[0]?.fieldKeys ?? []);
  const wanted = ['New/Edit', 'Detail', ...body.pages.filter((p) => !['New/Edit', 'Detail'].includes(p))];
  const fresh = (p: LayoutPage): LayoutPage => {
    // New ids so two layouts never share a page, tab, section or card.
    const copy = structuredClone(p);
    copy.id = newId('page');
    for (const t of copy.tabs) {
      t.id = newId('ptab');
      t.sections?.forEach((s) => (s.id = newId('sec')));
      t.cards?.forEach((c) => (c.id = newId('card')));
    }
    return copy;
  };
  const pages: LayoutPage[] = wanted.map((name) => {
    const from = base?.draft?.find((p) => p.name === name) ?? basic.find((p) => p.name === name);
    if (from) return fresh(from);
    return { id: newId('page'), name, kind: 'record', tabs: [{ id: newId('ptab'), name: 'Main', roles: [], cards: [] }] };
  });
  const order = Math.max(0, ...store.pageLayouts.all().filter((l) => l.module === module && !l.isDefault).map((l) => (l.order ?? 0) + 1));
  const layout: PageLayout = {
    id, module, name: body.name, isDefault: body.isDefault, description: body.description, categoryId: body.categoryId,
    products: body.products, roles: body.roles, branches: body.branches, active: true, order,
    draft: pages, pages: null, version: 0, tabs: legacyTabs(pages),
    updatedBy: req.user!.name, updatedAt: new Date().toISOString(),
  };
  saveCategories(module);
  store.pageLayouts.create(layout);
  if (body.isDefault) makeDefault(layout);
  store.logAudit(req.user!.name, 'pageLayout.create', `Created ${module} layout ${layout.name}`);
  res.status(201).json(layout);
});

layoutStudioRouter.put('/:id/details', requireAuth, requireRole('admin'), validateBody(details), (req, res) => {
  const l = load(req.params.id);
  const body = req.body as z.infer<typeof details>;
  checkDetails(l.module, body, l.id);
  if (l.isDefault && !body.isDefault) throw conflict('default_needed', 'Make another layout the default instead.');
  // Records keep their layout by name: follow a rename.
  if (body.name !== l.name) {
    const col = recordCollection(l.module);
    for (const r of col.all()) if (r.layoutName === l.name) col.update(r.id, { layoutName: body.name });
    renameLayoutInRules(l.module, l.name, body.name);
  }
  const next = save({ ...l, ...body }, req);
  if (body.isDefault) makeDefault(next);
  res.json(next);
});

layoutStudioRouter.put('/:id/draft', requireAuth, requireRole('admin'), validateBody(z.object({ pages: pagesSchema })), (req, res) => {
  const l = load(req.params.id);
  res.json(save({ ...l, draft: req.body.pages }, req));
});

/** Rules that check records of this layout (as in the Setup draft, if one is open): its own, then every-layout ones. */
layoutStudioRouter.get('/:id/rules', requireAuth, requireRole('admin'), (req, res) => {
  const l = load(req.params.id);
  const mine = workingSettings().setupRules.filter((r) => r.module === l.module).sort((a, b) => a.order - b.order);
  const row = (r: SetupRule) => ({ id: r.id, name: r.name, kind: r.kind, active: r.active, when: r.when });
  res.json({
    only: mine.filter((r) => (r.layouts ?? []).some((x) => x.toLowerCase() === l.name.toLowerCase())).map(row),
    every: mine.filter((r) => !(r.layouts ?? []).length).map(row),
  });
});

layoutStudioRouter.get('/:id/checks', requireAuth, requireRole('admin'), (req, res) => {
  const l = load(req.params.id);
  res.json(checkLayout(l, l.draft!));
});

layoutStudioRouter.post('/:id/publish', requireAuth, requireRole('admin'), validateBody(z.object({ note: z.string().trim().min(1, 'Say what changed.').max(300) })), (req, res) => {
  const l = load(req.params.id);
  const errors = checkLayout(l, l.draft!).filter((p) => p.level === 'error');
  if (errors.length) throw new ApiError(422, 'layout_problems', `Fix ${errors.length} problem${errors.length === 1 ? '' : 's'} before publishing.`, errors);
  const number = (l.version ?? 0) + 1;
  store.layoutVersions.create({
    id: newId('layoutversion'), layoutId: l.id, number, note: req.body.note, author: req.user!.name,
    createdAt: new Date().toISOString(), pages: structuredClone(l.draft!),
  });
  const mine = store.layoutVersions.all().filter((v) => v.layoutId === l.id);
  store.layoutVersions.removeMany(mine.slice(KEEP_VERSIONS).map((v) => v.id));
  const next = save({ ...l, pages: structuredClone(l.draft!), version: number, tabs: legacyTabs(l.draft!) }, req);
  store.logAudit(req.user!.name, 'pageLayout.publish', `Published ${l.module} layout ${l.name} version ${number}`);
  res.status(201).json(next);
});

layoutStudioRouter.get('/:id/versions', requireAuth, requireRole('admin'), (req, res) => {
  const l = load(req.params.id);
  res.json(store.layoutVersions.all().filter((v) => v.layoutId === l.id).map(({ pages: _p, ...meta }) => meta));
});

layoutStudioRouter.post('/:id/versions/:versionId/restore', requireAuth, requireRole('admin'), (req, res) => {
  const l = load(req.params.id);
  const v = store.layoutVersions.get(req.params.versionId);
  if (!v || v.layoutId !== l.id) throw notFound('Layout version');
  res.json(save({ ...l, draft: structuredClone(v.pages) }, req));
});

layoutStudioRouter.post('/:id/duplicate', requireAuth, requireRole('admin'), (req, res) => {
  const l = load(req.params.id);
  const taken = new Set(store.pageLayouts.all().filter((x) => x.module === l.module).map((x) => x.name.toLowerCase()));
  let name = `${l.name} (copy)`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${l.name} (copy ${n})`;
  const copy: PageLayout = {
    ...structuredClone(l), id: newId('pagelayout'), name: name.slice(0, 60), isDefault: false, pages: null, version: 0,
    order: (l.order ?? 0) + 1, updatedBy: req.user!.name, updatedAt: new Date().toISOString(),
  };
  saveCategories(l.module);
  store.pageLayouts.create(copy);
  res.status(201).json(copy);
});

layoutStudioRouter.post('/:id/default', requireAuth, requireRole('admin'), (req, res) => {
  const l = load(req.params.id);
  if (!l.pages) throw conflict('not_published', 'Publish the layout before making it the default.');
  if (l.active === false) throw conflict('switched_off', 'Switch the layout on before making it the default.');
  const next = save({ ...l, isDefault: true }, req);
  makeDefault(next);
  res.json(next);
});

layoutStudioRouter.put('/:id/active', requireAuth, requireRole('admin'), validateBody(z.object({ active: z.boolean() })), (req, res) => {
  const l = load(req.params.id);
  if (l.isDefault && !req.body.active) throw conflict('default_layout', 'The default layout cannot be switched off.');
  res.json(save({ ...l, active: req.body.active }, req));
});

/** The order of "Choose a layout". The default always comes last. */
layoutStudioRouter.put('/order/:module', requireAuth, requireRole('admin'), validateBody(z.object({ ids: z.array(z.string()).max(200) })), (req, res) => {
  const module = parseModule(req.params.module);
  const mine = moduleLayouts(module);
  const ids = req.body.ids as string[];
  if (ids.length !== mine.length || !mine.every((l) => ids.includes(l.id))) throw new ApiError(422, 'validation_error', 'Send every layout of the module once.');
  ids.forEach((id, i) => {
    const l = mine.find((x) => x.id === id)!;
    store.pageLayouts.replace(id, { ...l, order: l.isDefault ? 1000 : i });
  });
  saveCategories(module);
  res.json(moduleLayouts(module));
});

/** Replaces the 2.x delete: records using the layout move to the default; its versions go too. */
layoutStudioRouter.delete('/:id', requireAuth, requireRole('admin'), (req, res) => {
  const l = load(req.params.id);
  if (l.isDefault) throw conflict('default_layout', 'The default layout cannot be deleted.');
  const rules = rulesUsingLayout(l.module, l.name);
  if (rules.length) {
    throw conflict('layout_in_rules', `Rules use this layout: ${rules.join(', ')}. Take it out of those rules in Rules first.`, { rules });
  }
  const fallback = moduleLayouts(l.module).find((x) => x.isDefault);
  const col = recordCollection(l.module);
  let moved = 0;
  for (const r of col.all()) {
    if (r.layoutName === l.name) { col.update(r.id, { layoutName: fallback?.name ?? null }); moved++; }
  }
  store.layoutVersions.removeMany(store.layoutVersions.all().filter((v) => v.layoutId === l.id).map((v) => v.id));
  store.pageLayouts.remove(l.id);
  store.logAudit(req.user!.name, 'pageLayout.delete', `Deleted ${l.module} layout ${l.name} (${moved} record(s) moved to ${fallback?.name ?? 'the default'})`);
  res.status(204).end();
});

/* ---------- Choose a layout (anyone who creates records) ---------- */

/**
 * The layouts this person may choose on New, by category, in the admin's order; the default
 * pre-selected. Admins may pass ?asRole=&asBranch= (Preview as) to see someone else's list,
 * including why the other layouts are not offered.
 */
layoutStudioRouter.get('/choices/:module', requireAuth, (req, res) => {
  const module = parseModule(req.params.module);
  const me = store.users.get(req.user!.id);
  const preview = req.user!.role === 'admin' && (req.query.asRole || req.query.asBranch);
  const roleId = preview && typeof req.query.asRole === 'string' ? req.query.asRole : roleIdOf(me ?? req.user!);
  const branchId = preview && typeof req.query.asBranch === 'string' ? req.query.asBranch : me?.branchId;
  const all = moduleLayouts(module);
  const offered = all.filter((l) => !whyNotOffered(l, roleId, branchId));
  const groups = categoriesOf(module)
    .map((c) => ({
      category: c,
      layouts: offered.filter((l) => l.categoryId === c.id).map((l) => ({ id: l.id, name: l.name, description: l.description, products: l.products, isDefault: l.isDefault })),
    }))
    .filter((g) => g.layouts.length);
  res.json({
    groups,
    defaultId: offered.find((l) => l.isDefault)?.id ?? offered[0]?.id ?? null,
    /** Only one choice: skip the sheet. */
    skip: offered.length <= 1,
    ...(preview ? { notOffered: all.filter((l) => whyNotOffered(l, roleId, branchId)).map((l) => ({ id: l.id, name: l.name, why: whyNotOffered(l, roleId, branchId) })) } : {}),
  });
});

/** The published pages of a layout, for drawing a record's form and record page. */
layoutStudioRouter.get('/:id/pages', requireAuth, (req, res) => {
  const l = load(req.params.id);
  const me = store.users.get(req.user!.id);
  const roleId = roleIdOf(me ?? req.user!);
  const pages = (l.pages ?? []).map((p) => ({ ...p, tabs: p.tabs.filter((t) => !t.roles.length || t.roles.includes(roleId)) }));
  res.json({ id: l.id, name: l.name, version: l.version, pages });
});

/* ---------- categories (only made on the Categories page) ---------- */

export const layoutCategoriesRouter = Router();
layoutCategoriesRouter.use(requireAuth, requireRole('admin'));

const categoryBody = z.object({
  module: moduleParam,
  name: z.string().trim().min(1, 'Give the category a name.').max(60),
  description: z.string().trim().max(300).default(''),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#8a93a6'),
});

layoutCategoriesRouter.get('/:module', (req, res) => {
  const module = parseModule(req.params.module);
  const layouts = moduleLayouts(module);
  res.json(categoriesOf(module).map((c) => ({ ...c, layouts: layouts.filter((l) => l.categoryId === c.id).length })));
});

function nameFree(module: CustomFieldModule, name: string, selfId?: string) {
  const clash = categoriesOf(module).find((c) => c.id !== selfId && c.name.toLowerCase() === name.toLowerCase());
  if (clash) throw conflict('name_taken', `There is already a category called ${clash.name}.`);
}

layoutCategoriesRouter.post('/', validateBody(categoryBody), (req, res) => {
  const body = req.body as z.infer<typeof categoryBody>;
  nameFree(body.module, body.name);
  saveCategories(body.module);
  const order = Math.max(-1, ...categoriesOf(body.module).map((c) => c.order)) + 1;
  const created = store.layoutCategories.create({ id: newId('layoutcat'), ...body, order });
  res.status(201).json(created);
});

layoutCategoriesRouter.put('/:id', validateBody(categoryBody.omit({ module: true })), (req, res) => {
  const all = store.layoutCategories.all();
  const c = all.find((x) => x.id === req.params.id) ?? (modulesNow('fields', true) as CustomFieldModule[]).flatMap(categoriesOf).find((x) => x.id === req.params.id);
  if (!c) throw notFound('Category');
  nameFree(c.module, req.body.name, c.id);
  saveCategories(c.module);
  res.json(store.layoutCategories.replace(c.id, { ...c, ...req.body }));
});

layoutCategoriesRouter.put('/order/:module', validateBody(z.object({ ids: z.array(z.string()).max(100) })), (req, res) => {
  const module = parseModule(req.params.module);
  saveCategories(module);
  const mine = categoriesOf(module);
  const ids = req.body.ids as string[];
  if (ids.length !== mine.length || !mine.every((c) => ids.includes(c.id))) throw new ApiError(422, 'validation_error', 'Send every category of the module once.');
  ids.forEach((id, order) => store.layoutCategories.update(id, { order }));
  res.json(categoriesOf(module));
});

/** Its layouts move to the category named in moveTo. The last category cannot go. */
layoutCategoriesRouter.delete('/:id', validateBody(z.object({ moveTo: z.string().min(1) })), (req, res) => {
  const c = store.layoutCategories.get(req.params.id);
  if (!c) throw notFound('Category');
  const rest = categoriesOf(c.module).filter((x) => x.id !== c.id);
  if (!rest.length) throw conflict('last_category', 'A module always keeps one category.');
  const to = rest.find((x) => x.id === req.body.moveTo);
  if (!to) throw new ApiError(422, 'validation_error', 'Choose where its layouts go.');
  for (const l of moduleLayouts(c.module).filter((x) => x.categoryId === c.id)) store.pageLayouts.replace(l.id, { ...l, categoryId: to.id });
  store.layoutCategories.remove(c.id);
  res.status(204).end();
});
