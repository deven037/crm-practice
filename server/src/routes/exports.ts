/**
 * Export (fix batch 3, findings K3 and U7): any record list as CSV, with the columns the person picks,
 * custom fields included. The role's Export level decides whose records go in (none refuses); fields the
 * role may not see are left out and masked ones stay masked. Dates are written as YYYY-MM-DD so the file
 * imports again. Every export is written to the audit log.
 */
import { isIn, oneOf } from '../modules.js';
import { featureOn, ownCoreFields, ownModule } from '../ownModule.js';
import { Router } from 'express';
import { z } from 'zod';
import { store } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { forbidden, notFound } from '../errors.js';
import { fieldAccess, inScope, levelOf, shapeRecord, viewerOf, visible, formulasOnLimitedFields } from '../access.js';
import { CustomFieldDef } from '../types.js';

type Rec = Record<string, unknown> & { id: string };
type Kind = 'text' | 'number' | 'date' | 'owner' | 'account' | 'contact' | 'campaign' | 'product' | 'deal' | 'bool' | 'list';
interface Column { key: string; label: string; kind: Kind }

const c = (key: string, label: string, kind: Kind = 'text'): Column => ({ key, label, kind });
/** The built-in columns per list, named as the importer names them. */
const EXPORT_COLUMNS: Record<string, Column[]> = {
  leads: [c('name', 'Name'), c('email', 'Email'), c('phone', 'Phone'), c('company', 'Company'), c('status', 'Status'), c('source', 'Source'), c('value', 'Value', 'number'), c('ownerId', 'Owner', 'owner'), c('campaignId', 'Campaign', 'campaign'), c('productId', 'Product', 'product'), c('createdAt', 'Created', 'date')],
  contacts: [c('name', 'Name'), c('email', 'Email'), c('phone', 'Phone'), c('title', 'Title'), c('accountId', 'Account', 'account'), c('tags', 'Tags', 'list'), c('createdAt', 'Created', 'date')],
  accounts: [c('name', 'Name'), c('industry', 'Industry'), c('phone', 'Phone'), c('website', 'Website'), c('revenue', 'Revenue', 'number'), c('employees', 'Employees', 'number'), c('ownerId', 'Owner', 'owner'), c('createdAt', 'Created', 'date')],
  deals: [c('name', 'Name'), c('accountId', 'Account', 'account'), c('amount', 'Amount', 'number'), c('stage', 'Stage'), c('probability', 'Probability', 'number'), c('closeDate', 'Close date', 'date'), c('ownerId', 'Owner', 'owner'), c('productId', 'Product', 'product'), c('campaignId', 'Campaign', 'campaign'), c('nextStep', 'Next step'), c('lostReason', 'Lost reason'), c('createdAt', 'Created', 'date')],
  products: [c('name', 'Name'), c('sku', 'SKU'), c('category', 'Family'), c('price', 'Price', 'number'), c('unit', 'Unit'), c('active', 'Active', 'bool'), c('description', 'Description'), c('createdAt', 'Created', 'date')],
  quotes: [c('quoteNumber', 'Quote number'), c('accountId', 'Account', 'account'), c('dealId', 'Deal', 'deal'), c('status', 'Status'), c('validUntil', 'Valid until', 'date'), c('ownerId', 'Owner', 'owner'), c('createdAt', 'Created', 'date')],
  campaigns: [c('name', 'Name'), c('channel', 'Channel'), c('status', 'Status'), c('startDate', 'Start date', 'date'), c('endDate', 'End date', 'date'), c('budget', 'Budget', 'number'), c('spent', 'Spent', 'number'), c('targetLeads', 'Target leads', 'number'), c('ownerId', 'Owner', 'owner'), c('audience', 'Audience')],
  tickets: [c('subject', 'Subject'), c('requester', 'Requester'), c('status', 'Status'), c('priority', 'Priority'), c('category', 'Category'), c('channel', 'Channel'), c('contactId', 'Contact', 'contact'), c('accountId', 'Account', 'account'), c('ownerId', 'Owner', 'owner'), c('slaDue', 'SLA due', 'date'), c('resolvedAt', 'Resolved', 'date'), c('createdAt', 'Created', 'date')],
};

function columnsOf(module: string): Column[] | undefined {
  const own = ownModule(module);
  if (!own) return EXPORT_COLUMNS[module];
  return ownCoreFields(own).map((f) => c(f.key, f.label, f.key === 'ownerId' ? 'owner' : f.type === 'date' ? 'date' : 'text'));
}

const col = (module: string) => (store as unknown as Record<string, { all: () => Rec[]; get: (id: string) => Rec | undefined }>)[module];
const nameIn = (module: string, id: unknown) => {
  if (!id) return '';
  const r = col(module)?.get(String(id));
  return r ? String(r.name ?? r.subject ?? r.quoteNumber ?? id) : '';
};
const day = (v: unknown) => {
  if (!v) return '';
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
};
const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Spreadsheet programs run cells that start with = + - @ as formulas: a quote keeps them as text.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

function builtIn(r: Rec, k: Column): unknown {
  const v = r[k.key];
  switch (k.kind) {
    case 'owner': return v ? store.users.get(String(v))?.name ?? '' : '';
    case 'account': return nameIn('accounts', v);
    case 'contact': return nameIn('contacts', v);
    case 'campaign': return nameIn('campaigns', v);
    case 'product': return nameIn('products', v);
    case 'deal': return nameIn('deals', v);
    case 'date': return day(v);
    case 'bool': return v === false ? 'No' : 'Yes';
    case 'list': return Array.isArray(v) ? v.join('; ') : v ?? '';
    default: return v ?? '';
  }
}

function customCell(d: CustomFieldDef, v: unknown): unknown {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.join('; ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (d.type === 'date') return day(v) || v;
  if (d.type === 'lookup') return nameIn(String((d as CustomFieldDef & { target?: string }).target ?? ''), v) || v;
  return v;
}

/** The columns this person may export from a module: built-in ones, then custom fields they may see. */
export function exportColumns(v: ReturnType<typeof viewerOf>, module: string) {
  const defs = (store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === module && d.type !== 'file');
  const leaks = formulasOnLimitedFields(v, defs);
  const custom = defs.filter((d) => (leaks.get(d.key) ?? fieldAccess(v, d)) !== 'hidden');
  return [
    ...columnsOf(module)!.map((k) => ({ key: k.key, label: k.label, custom: false })),
    ...custom.map((d) => ({ key: `cf:${d.key}`, label: d.label, custom: true })),
  ];
}

/** Rows as CSV text a spreadsheet opens safely (reports use it for their totals). */
export const csvText = (rows: unknown[][]) => '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n');

/** Records as CSV, with only the fields this person may export (masked ones stay masked). */
export function recordsCsv(v: ReturnType<typeof viewerOf>, module: string, rows: Rec[], picked = exportColumns(v, module)): string {
  const defs = new Map((store.customFieldDefs.all() as CustomFieldDef[]).filter((d) => d.module === module).map((d) => [d.key, d]));
  const builtIns = new Map(columnsOf(module)!.map((k) => [k.key, k]));
  return csvText([picked.map((p) => p.label), ...rows.map((r) => {
    const shaped = shapeRecord(v, module, r);
    const cf = (shaped.customFields ?? {}) as Record<string, unknown>;
    return picked.map((p) => {
      if (p.custom) { const key = p.key.slice(3); return customCell(defs.get(key)!, cf[key]); }
      return builtIn(r, builtIns.get(p.key)!);
    });
  })]);
}

export const exportsRouter = Router();
exportsRouter.use(requireAuth);

// A bank can keep a module of its own from being exported at all.
const known = (m: string) => Boolean(columnsOf(m)) && featureOn(m, 'export');

// GET /api/exports/:module/columns: what can be picked.
exportsRouter.get('/:module/columns', (req, res) => {
  const module = String(req.params.module);
  if (!known(module)) throw notFound('List');
  const v = viewerOf(req.user!);
  if (levelOf(v, module, 'export') === 'none') throw forbidden('Your role cannot export these records.');
  res.json({ columns: exportColumns(v, module) });
});

const bodySchema = z.object({
  columns: z.array(z.string().max(120)).max(200).optional(),
  /** The records on screen (after the list's own filters); left out, every record the role may export. */
  ids: z.array(z.string().max(200)).max(20000).optional(),
});

// POST /api/exports/:module: the CSV text.
exportsRouter.post('/:module', validateBody(bodySchema), (req, res) => {
  const module = String(req.params.module);
  if (!known(module)) throw notFound('List');
  const v = viewerOf(req.user!);
  const level = levelOf(v, module, 'export');
  if (level === 'none') throw forbidden('Your role cannot export these records.');
  const { columns, ids } = req.body as z.infer<typeof bodySchema>;
  const allowed = exportColumns(v, module);
  const picked = columns?.length ? allowed.filter((a) => columns.includes(a.key)) : allowed;
  if (!picked.length) throw forbidden('None of those columns can be exported.');
  const want = ids ? new Set(ids) : null;
  const rows = visible(v, module, col(module).all()).filter((r) => (!want || want.has(r.id)) && inScope(v, module, level, r));
  const noun = oneOf(module);
  store.logAudit(req.user!.name, 'export', `Exported ${rows.length} ${noun}${rows.length === 1 ? '' : 's'} (${picked.length} column${picked.length === 1 ? '' : 's'})`);
  res.json({ filename: `${module.replace(/^x_/, '')}-${new Date().toISOString().slice(0, 10)}.csv`, rows: rows.length, csv: recordsCsv(v, module, rows, picked) });
});

/**
 * Import history (fix batch 3, U6): Setup › Import reports each run here, so it shows in the audit log
 * with what came in, what failed and whether it was undone.
 */
export const importsRouter = Router();
const importLogSchema = z.object({
  module: z.string().max(40),
  file: z.string().max(200),
  added: z.number().int().min(0),
  updated: z.number().int().min(0),
  failed: z.number().int().min(0),
  undone: z.number().int().min(0).optional(),
});
importsRouter.post('/log', requireAuth, validateBody(importLogSchema), (req, res) => {
  if (req.user!.role !== 'admin') throw forbidden('Only an administrator imports records.');
  const b = req.body as z.infer<typeof importLogSchema>;
  const detail = b.undone !== undefined
    ? `Undid an import of ${b.module} from ${b.file}: ${b.undone} removed`
    : `Imported ${b.module} from ${b.file}: ${b.added} added, ${b.updated} updated, ${b.failed} failed`;
  store.logAudit(req.user!.name, b.undone !== undefined ? 'import.undo' : 'import', detail);
  res.status(204).end();
});
