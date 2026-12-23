import { Request, Router } from 'express';
import { z } from 'zod';
import { newId, store } from '../db.js';
import { ApiError, forbidden, notFound } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { inScope, levelOf, shapeRecord, viewerOf } from '../access.js';
import { isManager } from '../viewModel.js';
import {
  REPORT_CARD_PREFIX, REPORT_LIMITS, REPORT_PERIODS, ReportModule, allReports, branchName, collection, fieldMap, findReport, linkOf,
  reportBodySchema, reportFields, reportLimit, reportModules, reportProblems, reportVisible, runProblems, userNameOf,
} from '../reportModel.js';
import { RunContext, recordsBehind, runReport } from '../reportEngine.js';
import { csvText, recordsCsv } from './exports.js';
import { DashboardLayout, ReportBody, SavedReport, User } from '../types.js';

/**
 * Reports (Phase 4, design/v3/reports.html). Everyone keeps private reports; managers and admins share with
 * roles and branches; only admins share with the whole bank. A shared report always shows the reader's own
 * numbers: the server works it out from the records and fields that reader may see.
 */
export const reportsRouter = Router();
reportsRouter.use(requireAuth);

const me = (req: Request): User => {
  const u = store.users.get(req.user!.id) as User | undefined;
  if (!u) throw notFound('User');
  return u;
};
function load(id: string, u: User): SavedReport {
  const r = findReport(id);
  if (!r || !reportVisible(r, u)) throw notFound('Report');
  return r;
}
function editable(r: SavedReport, u: User) {
  if (r.ready) throw new ApiError(403, 'report_ready', `“${r.name}” comes with the CRM. Copy it to make your own.`);
  if (r.ownerId !== u.id && u.role !== 'admin') throw new ApiError(403, 'not_your_report', `“${r.name}” belongs to ${r.ownerName}. Copy it to make your own.`);
}
function check(b: ReportBody, selfId: string | null, owner: User, actor: User) {
  const problems = reportProblems(b, selfId, owner, actor);
  if (problems.length) throw new ApiError(422, 'report_problems', problems[0], { problems });
  const full = reportLimit(b, owner.id, selfId);
  if (full) throw new ApiError(422, 'report_limit', full);
}

// GET /api/reports: what this person may open, and what the builder may use.
reportsRouter.get('/', (req, res) => {
  const u = me(req);
  res.json({
    reports: allReports().filter((r) => reportVisible(r, u)),
    modules: reportModules(viewerOf(req.user!)),
    canShare: isManager(u),
    canShareAll: u.role === 'admin',
    limits: REPORT_LIMITS,
  });
});

// POST /api/reports: a new report, owned by the person making it.
reportsRouter.post('/', validateBody(reportBodySchema), (req, res) => {
  const u = me(req);
  const b = req.body as ReportBody;
  check(b, null, u, u);
  const now = new Date().toISOString();
  const r: SavedReport = { ...b, id: newId('report'), ownerId: u.id, ownerName: u.name, createdAt: now, updatedAt: now };
  store.reports.create(r);
  if (r.share.mode !== 'me') store.logAudit(u.name, 'report.share', `Shared the report ${r.name}`);
  res.status(201).json(r);
});

/* ---------- working one out ---------- */

const which = {
  /** A saved report, optionally looked at over another period... */
  id: z.string().min(1).max(80).optional(),
  period: z.enum(REPORT_PERIODS).optional(),
  cmp: z.boolean().optional(),
  /** ...or one still being made. */
  report: reportBodySchema.optional(),
};
type Which = { id?: string; period?: ReportBody['period']; cmp?: boolean; report?: ReportBody };

function resolve(req: Request): { b: ReportBody; c: RunContext } {
  const q = req.body as Which;
  const c: RunContext = { v: viewerOf(req.user!), tz: req.bank?.profile.timezone || 'UTC' };
  if (!q.id && !q.report) throw new ApiError(422, 'report_missing', 'Say which report to work out.');
  const from = q.id ? load(q.id, me(req)) : q.report!;
  const b: ReportBody = { ...from, ...(q.period ? { period: q.period } : {}), ...(q.cmp === undefined ? {} : { cmp: q.cmp }) };
  const problems = runProblems(b, c.v);
  if (problems.length) throw new ApiError(422, 'report_run', problems[0], { problems });
  return { b, c };
}

// POST /api/reports/run: the totals.
reportsRouter.post('/run', validateBody(z.object(which)), (req, res) => {
  const { b, c } = resolve(req);
  res.json(runReport(b, c));
});

const PAGE = 50;
/** The columns a list of records shows: what tells records of this module apart at a glance. */
const SHOWN: Record<ReportModule, string[]> = {
  leads: ['status', 'source', 'value', 'ownerId'], contacts: ['title', 'accountId', 'createdAt'], accounts: ['industry', 'revenue', 'ownerId'],
  deals: ['stage', 'amount', 'closeDate', 'ownerId'], products: ['category', 'price', 'active'], tickets: ['status', 'priority', 'category', 'ownerId'],
  campaigns: ['status', 'channel', 'budget', 'ownerId'], quotes: ['status', 'total', 'validUntil', 'ownerId'],
};
const behindSchema = z.object({ ...which, row: z.string().max(200).nullable().default(null), col: z.string().max(200).nullable().default(null), skip: z.number().int().min(0).max(1_000_000).default(0) });

// POST /api/reports/records: the records behind one number, 50 at a time.
reportsRouter.post('/records', validateBody(behindSchema), (req, res) => {
  const { b, c } = resolve(req);
  const { row, col, skip } = req.body as z.infer<typeof behindSchema>;
  const mod = b.mod as ReportModule;
  const rows = recordsBehind(b, c, row, col);
  const fields = new Map(reportFields(c.v, mod).map((f) => [f.key, f]));
  const columns = SHOWN[mod].map((k) => fields.get(k)).filter((f) => !!f);
  const say = (f: (typeof columns)[number], v: unknown) => {
    if (v === null || v === undefined || v === '') return null;
    if (f!.type === 'user') return userNameOf(String(v));
    if (f!.type === 'branch') return branchName(String(v));
    if (f!.type === 'ref') {
      const t = collection(f!.target!)?.get(String(v));
      const open = t && inScope(c.v, f!.target!, levelOf(c.v, f!.target!, 'view'), t as never);
      return open ? String(t.name ?? t.subject ?? t.quoteNumber ?? '') : null;
    }
    return v;
  };
  res.json({
    total: rows.length,
    columns: columns.map((f) => ({ key: f!.key, label: f!.label, type: f!.type })),
    rows: rows.slice(skip, skip + PAGE).map((r) => {
      const shaped = shapeRecord(c.v, mod, r) as Record<string, unknown> & { id: string };
      return { id: r.id, name: String(shaped.name ?? shaped.subject ?? shaped.quoteNumber ?? r.id), cells: columns.map((f) => say(f, f!.get(r))) };
    }),
  });
});

const PERIOD_WORDS: Record<ReportBody['period'], string> = { all: 'all time', month: 'this month', quarter: 'this quarter', fy: 'this financial year', lastfy: 'last financial year', d90: 'the last 90 days' };
const FIGURE_WORDS = { sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest' } as const;

// POST /api/reports/export: the totals, or the records behind them, as CSV.
reportsRouter.post('/export', validateBody(z.object({ ...which, what: z.enum(['totals', 'records']) })), (req, res) => {
  const { b, c } = resolve(req);
  const mod = b.mod as ReportModule;
  const link = b.link ? linkOf(mod, b.link) : undefined;
  if (levelOf(c.v, mod, 'export') === 'none') throw forbidden('Your role cannot export these records.');
  if (link && levelOf(c.v, link.module, 'export') === 'none') throw forbidden('Your role cannot export the linked records in this report.');
  const ctx = { ...c, forExport: true };
  const name = b.name || 'Report';
  let csv: string; let n: number;
  if (req.body.what === 'records') {
    const rows = recordsBehind(b, ctx, null, null);
    n = rows.length;
    csv = recordsCsv(c.v, mod, rows);
  } else {
    const r = runReport(b, ctx);
    const F = fieldMap(c.v, b);
    const figure = (i: number) => {
      const m = b.ms[i]; const label = F.get(m.f)?.label.toLowerCase();
      return m.op === 'count' ? `Number of ${mod}` : m.op === 'clink' ? `Number of ${link!.module}` : m.op === 'rate' ? `% ${label} ${m.v}` : `${FIGURE_WORDS[m.op]} ${label}`;
    };
    const round = (v: number | null | undefined) => (v === null || v === undefined ? '' : Math.round(v * 100) / 100);
    const withCols = r.cols.length > 0;
    const head = [b.row ? F.get(b.row)!.label : '', ...(withCols ? r.cols.map((k) => k.label) : []), ...b.ms.map((_, i) => figure(i))];
    n = r.rows.length;
    csv = csvText([
      head,
      ...r.rows.map((x) => [x.label, ...(withCols ? x.cells!.map(round) : []), ...x.v.map(round)]),
      ['Total', ...(withCols ? r.cols.map((k) => round(k.v)) : []), ...r.total.map(round)],
    ]);
  }
  store.logAudit(req.user!.name, 'export', `Exported the ${req.body.what} of the report ${name} (${n} ${req.body.what === 'records' ? mod : 'rows'}, ${PERIOD_WORDS[b.period]})`);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report';
  res.json({ filename: `${slug}${req.body.what === 'records' ? `-${mod}` : ''}-${new Date().toISOString().slice(0, 10)}.csv`, rows: n, csv });
});

/* ---------- one report ---------- */

reportsRouter.get('/:id', (req, res) => {
  res.json(load(req.params.id, me(req)));
});

// PUT /api/reports/:id: change a report (owner or admin).
reportsRouter.put('/:id', validateBody(reportBodySchema), (req, res) => {
  const u = me(req);
  const r = load(req.params.id, u);
  editable(r, u);
  const b = req.body as ReportBody;
  check(b, r.id, (store.users.get(r.ownerId) as User | undefined) ?? u, u);
  const next: SavedReport = { ...r, ...b, updatedAt: new Date().toISOString() };
  store.reports.replace(r.id, next);
  if (JSON.stringify(next.share) !== JSON.stringify(r.share)) store.logAudit(u.name, 'report.share', `Changed who sees the report ${next.name}`);
  res.json(next);
});

// DELETE /api/reports/:id: gone for everyone, and off every Dashboard it was pinned to.
reportsRouter.delete('/:id', (req, res) => {
  const u = me(req);
  const r = load(req.params.id, u);
  editable(r, u);
  store.reports.remove(r.id);
  const card = REPORT_CARD_PREFIX + r.id;
  for (const l of store.dashboardLayouts.all() as DashboardLayout[]) {
    if (l.cards.some((c) => c.id === card)) store.dashboardLayouts.replace(l.id, { ...l, cards: l.cards.filter((c) => c.id !== card) });
  }
  if (r.share.mode !== 'me' || r.ownerId !== u.id) store.logAudit(u.name, 'report.delete', `Deleted the report ${r.name} (${r.ownerName}’s)`);
  res.status(204).end();
});
