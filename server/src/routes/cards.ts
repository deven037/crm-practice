import { Request, Router } from 'express';
import { z } from 'zod';
import { newId, store } from '../db.js';
import { ApiError, notFound } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { CARD_KIND_PREFIX, KEEP_CARD_VERSIONS, cardBodySchema, cardKind, cardUsage, checkCard } from '../cardModel.js';
import { CardBody, CardDef, LayoutPage, PageLayout } from '../types.js';

/**
 * Setup › Cards (Card Builder, Phase 4). Admins make cards here, keep them in draft, publish, roll back
 * and delete. Everyone reads the published cards from /bootstrap; the cards themselves are worked out
 * in the browser from the records each person may see.
 */
export const cardsRouter = Router();

function load(id: string): CardDef {
  const c = store.cardDefs.get(id);
  if (!c) throw notFound('Card');
  return c;
}
const withUsage = (c: CardDef) => ({ ...c, usage: cardUsage(c.id) });
const stamp = (req: Request) => ({ updatedAt: new Date().toISOString(), updatedBy: req.user!.name });

/** A published card stays where it was published: a record card cannot become a Dashboard card (duplicate it instead). */
function checkPlace(c: CardDef, next: CardBody) {
  const was = c.published;
  if (was && (was.place !== next.place || was.module !== next.module)) {
    throw new ApiError(422, 'card_in_use', `“${was.name}” is published for ${was.place === 'dashboard' ? 'the Dashboard' : `${was.module} record pages`}. Duplicate it to make one for somewhere else.`);
  }
}

// GET /api/cards — every card with where it is used, for Setup › Cards.
cardsRouter.get('/', requireAuth, requireRole('admin'), (_req, res) => {
  res.json(store.cardDefs.all().map(withUsage));
});

cardsRouter.get('/:id', requireAuth, requireRole('admin'), (req, res) => {
  res.json(withUsage(load(req.params.id)));
});

// POST /api/cards — a new card, in draft.
cardsRouter.post('/', requireAuth, requireRole('admin'), validateBody(z.object({ draft: cardBodySchema })), (req, res) => {
  const now = new Date().toISOString();
  const card: CardDef = { id: newId('card'), draft: req.body.draft as CardBody, published: null, version: 0, versions: [], createdAt: now, ...stamp(req) };
  store.cardDefs.create(card);
  res.status(201).json(withUsage(card));
});

// PUT /api/cards/:id — save the draft. Nobody sees it until it is published.
cardsRouter.put('/:id', requireAuth, requireRole('admin'), validateBody(z.object({ draft: cardBodySchema })), (req, res) => {
  const c = load(req.params.id);
  const draft = req.body.draft as CardBody;
  checkPlace(c, draft);
  const next = { ...c, draft, ...stamp(req) };
  store.cardDefs.replace(c.id, next);
  res.json(withUsage(next));
});

// POST /api/cards/:id/publish — the draft becomes the version everyone sees, if nothing blocks it.
cardsRouter.post('/:id/publish', requireAuth, requireRole('admin'), validateBody(z.object({ note: z.string().trim().max(200).default('') })), (req, res) => {
  const c = load(req.params.id);
  checkPlace(c, c.draft);
  const problems = checkCard(c.draft, c.id);
  if (problems.length) throw new ApiError(422, 'card_problems', problems[0].message, { problems });
  const version = c.version + 1;
  const at = new Date().toISOString();
  const next: CardDef = {
    ...c, published: structuredClone(c.draft), version,
    versions: [{ version, at, by: req.user!.name, note: req.body.note, body: structuredClone(c.draft) }, ...c.versions].slice(0, KEEP_CARD_VERSIONS),
    ...stamp(req),
  };
  store.cardDefs.replace(c.id, next);
  store.logAudit(req.user!.name, 'card.publish', `Published the card ${c.draft.name} v${version}${req.body.note ? `: ${req.body.note}` : ''}`);
  res.json(withUsage(next));
});

// POST /api/cards/:id/rollback — publish an earlier version again, as a new version.
cardsRouter.post('/:id/rollback', requireAuth, requireRole('admin'), validateBody(z.object({ version: z.number().int().min(1) })), (req, res) => {
  const c = load(req.params.id);
  const old = c.versions.find((v) => v.version === req.body.version);
  if (!old) throw notFound('Card version');
  const problems = checkCard(old.body, c.id);
  if (problems.length) throw new ApiError(422, 'card_problems', `v${old.version} cannot be published again: ${problems[0].message}`);
  const version = c.version + 1;
  const at = new Date().toISOString();
  const next: CardDef = {
    ...c, draft: structuredClone(old.body), published: structuredClone(old.body), version,
    versions: [{ version, at, by: req.user!.name, note: `Back to v${old.version}`, body: structuredClone(old.body) }, ...c.versions].slice(0, KEEP_CARD_VERSIONS),
    ...stamp(req),
  };
  store.cardDefs.replace(c.id, next);
  store.logAudit(req.user!.name, 'card.rollback', `Rolled the card ${old.body.name} back to v${old.version} (now v${version})`);
  res.json(withUsage(next));
});

const dropCard = (pages: LayoutPage[] | null | undefined, kind: string): LayoutPage[] | null | undefined =>
  pages?.map((p) => ({ ...p, tabs: p.tabs.map((t) => (t.cards ? { ...t, cards: t.cards.filter((k) => k.kind !== kind) } : t)) }));

// DELETE /api/cards/:id — the card comes off every layout's draft (published layouts skip it at once) and every dashboard.
cardsRouter.delete('/:id', requireAuth, requireRole('admin'), (req, res) => {
  const c = load(req.params.id);
  const kind = cardKind(c.id);
  const { layouts } = cardUsage(c.id);
  for (const l of layouts) {
    const row = store.pageLayouts.get(l.id) as (PageLayout & { draft?: LayoutPage[] | null }) | undefined;
    if (row?.draft) store.pageLayouts.replace(row.id, { ...row, draft: dropCard(row.draft, kind) } as PageLayout);
  }
  for (const d of store.dashboardLayouts.all()) {
    if (d.cards.some((x) => x.id === kind)) store.dashboardLayouts.replace(d.id, { ...d, cards: d.cards.filter((x) => x.id !== kind) });
  }
  store.cardDefs.remove(c.id);
  const name = (c.published ?? c.draft).name;
  store.logAudit(req.user!.name, 'card.delete', `Deleted the card ${name}${layouts.length ? ` (taken off ${layouts.map((l) => l.name).join(', ')})` : ''}`);
  res.status(204).end();
});

/** What everyone gets in /bootstrap: published cards only, with no drafts or versions. */
export function publishedCards() {
  return store.cardDefs.all().filter((c) => c.published).map((c) => ({ id: c.id, kind: `${CARD_KIND_PREFIX}${c.id}`, version: c.version, ...c.published! }));
}
