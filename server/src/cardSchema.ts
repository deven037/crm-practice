/** Card Builder: the shape of a card and the ready-made cards every bank starts with. No store import (seed.ts uses it). */
import { z } from 'zod';
import { inModules } from './moduleParam.js';
import { CARD_OPS, CARD_TYPES, CardBody, CardDef } from './types.js';

/* ---------- shapes ---------- */

export const CARD_KIND_PREFIX = 'card:';
export const KEEP_CARD_VERSIONS = 20;
export const CARD_LIMITS = { rows: 10, figures: 4, buttons: 4, headerButtons: 2, items: 10, conds: 6, columns: 4, fields: 24, events: 12 };

const key = z.string().trim().max(120);
const text = (max: number) => z.string().max(max).default('');
const cond = z.object({ field: key, op: z.enum(CARD_OPS), value: z.string().max(200).default('') });
const conds = z.array(cond).max(CARD_LIMITS.conds).default([]);

export const cardBodySchema = z.object({
  name: z.string().trim().max(40).default(''),
  description: text(120),
  place: z.enum(['record', 'dashboard']),
  module: inModules('fields').nullable().default(null),
  type: z.enum(CARD_TYPES),
  icon: z.string().trim().min(1).max(30).default('box'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colours are #rrggbb.').default('#2f6fe0'),
  source: key.default(''),
  filters: conds,
  columns: z.array(key).max(CARD_LIMITS.columns).default([]),
  sort: z.object({ field: key, dir: z.enum(['asc', 'desc']) }).nullable().default(null),
  limit: z.union([z.literal(3), z.literal(5), z.literal(10)]).default(5),
  viewAll: z.boolean().default(true),
  empty: text(80),
  metrics: z.array(z.object({
    label: z.string().trim().max(24).default(''), source: key, conds,
    measure: z.enum(['count', 'sum', 'avg', 'max', 'min', 'latest']), field: key.default(''),
  })).max(CARD_LIMITS.figures).default([]),
  alert: z.object({
    scope: key.default('self'), conds, message: text(160), tone: z.enum(['info', 'ok', 'warn', 'danger']).default('warn'), button: text(24),
  }).default({ scope: 'self', conds: [], message: '', tone: 'warn', button: '' }),
  fields: z.object({ keys: z.array(key).max(CARD_LIMITS.fields).default([]), columns: z.number().int().min(1).max(3).default(2), hideEmpty: z.boolean().default(true) })
    .default({ keys: [], columns: 2, hideEmpty: true }),
  items: z.array(cond.extend({ label: z.string().trim().max(40).default('') })).max(CARD_LIMITS.items).default([]),
  progress: z.boolean().default(true),
  timeline: z.object({ sources: z.array(key).max(8).default([]), limit: z.number().int().min(1).max(CARD_LIMITS.events).default(6), who: z.boolean().default(true) })
    .default({ sources: [], limit: 6, who: true }),
  chart: z.object({ group: key.default(''), measure: z.enum(['count', 'sum']).default('count'), field: key.default(''), kind: z.enum(['bar', 'donut']).default('bar') })
    .default({ group: '', measure: 'count', field: '', kind: 'bar' }),
  actions: z.array(z.object({
    label: z.string().trim().max(24).default(''), kind: z.enum(['new', 'log', 'link']), module: key.default(''), prefill: text(120),
    url: z.string().trim().max(300).default(''),
  })).max(CARD_LIMITS.buttons).default([]),
  who: z.object({ roles: z.array(key).max(60).default([]), branches: z.union([z.literal('all'), z.array(key).max(200)]).default('all') })
    .default({ roles: [], branches: 'all' }),
  when: cond.nullable().default(null),
  hideEmpty: z.boolean().default(false),
  size: z.number().int().min(1).max(12).default(6),
  phone: z.enum(['show', 'collapse', 'hide']).default('show'),
});

/* ---------- ready-made cards every bank starts with (decision 6: they replace Customer 360) ---------- */

const ALL_ROLES = ['role-admin', 'role-rep', 'role-viewer'];
function body(o: Partial<CardBody> & Pick<CardBody, 'name' | 'type'>): CardBody {
  return cardBodySchema.parse({ place: 'record', module: 'contacts', who: { roles: ALL_ROLES, branches: 'all' }, ...o }) as CardBody;
}
function starter(id: string, b: CardBody): CardDef {
  const at = '2026-12-14T00:00:00.000Z';
  return { id, draft: b, published: structuredClone(b), version: 1, versions: [{ version: 1, at, by: 'Harbor CRM', note: 'Ready-made card', body: structuredClone(b) }], createdAt: at, updatedAt: at, updatedBy: 'Harbor CRM' };
}

export function starterCards(): CardDef[] {
  return [
    starter('card-products-held', body({
      name: 'Products held', description: 'What the customer’s company has with the bank: won deals, newest first.', type: 'list', icon: 'box', color: '#1f9d63',
      source: 'deals.accountId@accountId', filters: [{ field: 'stage', op: 'is', value: 'Closed Won' }], columns: ['name', 'amount', 'closeDate'],
      sort: { field: 'closeDate', dir: 'desc' }, empty: 'No products yet. Won deals show here.', size: 7,
    })),
    starter('card-relationship-value', body({
      name: 'Relationship value', description: 'The customer at a glance, at the top of the page.', type: 'figures', icon: 'chart', color: '#2f6fe0',
      metrics: [
        { label: 'Products held', source: 'deals.accountId@accountId', conds: [{ field: 'stage', op: 'is', value: 'Closed Won' }], measure: 'count', field: '' },
        { label: 'Total with us', source: 'deals.accountId@accountId', conds: [{ field: 'stage', op: 'is', value: 'Closed Won' }], measure: 'sum', field: 'amount' },
        { label: 'Open tickets', source: 'tickets.contactId', conds: [{ field: 'status', op: 'notin', value: 'Resolved, Closed' }], measure: 'count', field: '' },
        { label: 'Last contact', source: 'activities.record', conds: [], measure: 'latest', field: 'when' },
      ], size: 12,
    })),
    starter('card-open-complaints', body({
      name: 'Open complaints', description: 'Tickets not yet resolved, newest first.', type: 'list', icon: 'ticket', color: '#d9467a',
      source: 'tickets.contactId', filters: [{ field: 'status', op: 'notin', value: 'Resolved, Closed' }], columns: ['subject', 'priority', 'status'],
      sort: { field: 'createdAt', dir: 'desc' }, empty: 'No open complaints.', hideEmpty: true,
      actions: [{ label: 'New ticket', kind: 'new', module: 'tickets', prefill: '', url: '' }],
    })),
    starter('card-pipeline-due', body({
      name: 'Closing this month', description: 'Open deals in view that are due to close in the next 30 days.', type: 'list', icon: 'calendar', color: '#c77700',
      place: 'dashboard', module: null, source: 'deals', filters: [{ field: 'stage', op: 'notin', value: 'Closed Won, Closed Lost' }, { field: 'closeDate', op: 'next', value: '30' }],
      columns: ['name', 'amount', 'closeDate'], sort: { field: 'closeDate', dir: 'asc' }, empty: 'Nothing closing in the next 30 days.',
    })),
  ];
}
