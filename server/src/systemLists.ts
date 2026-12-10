/**
 * The standard picklists every bank has (fix batch 3, finding P4). New banks get them from the seed;
 * banks made before a list existed get it the first time Setup or a check reads the lists, so no
 * bank is left with a value fixed in code. A bank edits the values, colours and meanings in
 * Setup › Picklists; values the CRM's own steps depend on are locked (they can be recoloured).
 */
import { LEAD_SOURCES, QUOTE_STATUSES, StatusCodeSet, TASK_PRIORITIES, TICKET_PRIORITIES, TICKET_STATUSES } from './types.js';

export const INDUSTRIES = ['Agriculture', 'Education', 'Energy', 'Finance', 'Government', 'Healthcare', 'Logistics', 'Manufacturing', 'Media', 'Real estate', 'Retail', 'Technology', 'Textiles', 'Other'];

/** Lists added in fix batch 3. */
export const EXTRA_SYSTEM_LISTS: StatusCodeSet[] = [
  { id: 'status-lead-source', module: 'leads', field: 'source', name: 'Lead Source', options: [...LEAD_SOURCES], isSystem: true },
  { id: 'status-account-industry', module: 'accounts', field: 'industry', name: 'Industry', options: [...INDUSTRIES], isSystem: true },
  {
    id: 'status-ticket-status', module: 'tickets', field: 'status', name: 'Ticket Status', options: [...TICKET_STATUSES], isSystem: true,
    meanings: { Resolved: 'closed', Closed: 'closed' },
    locked: ['New', 'Resolved', 'Closed'],
    colors: { New: '#2f6fe0', Open: '#0f97a8', 'In Progress': '#6d4fd6', 'Waiting on customer': '#b8860b', Resolved: '#1f9d63', Closed: '#8a93a6' },
  },
  {
    id: 'status-ticket-priority', module: 'tickets', field: 'priority', name: 'Ticket Priority', options: [...TICKET_PRIORITIES], isSystem: true,
    colors: { Low: '#8a93a6', Medium: '#2f6fe0', High: '#d97706', Urgent: '#d33a3a' },
  },
  {
    id: 'status-quote-status', module: 'quotes', field: 'status', name: 'Quote Status', options: [...QUOTE_STATUSES], isSystem: true,
    // A quote moves through these by its own buttons (send, accept, reject): names and order are fixed, colours are the bank's.
    locked: [...QUOTE_STATUSES],
    colors: { Draft: '#8a93a6', Sent: '#2f6fe0', Accepted: '#1f9d63', Rejected: '#d33a3a', Expired: '#b8860b' },
  },
  {
    id: 'status-task-priority', module: 'tasks', field: 'priority', name: 'Task Priority', options: [...TASK_PRIORITIES], isSystem: true,
    colors: { Low: '#8a93a6', Medium: '#2f6fe0', High: '#d33a3a' },
  },
];

/** The bank's lists with any standard list it does not have yet (matched by module and field). */
export function withSystemLists(sets: StatusCodeSet[], standard: StatusCodeSet[] = EXTRA_SYSTEM_LISTS): StatusCodeSet[] {
  const has = new Set(sets.map((s) => `${s.module}.${s.field}`));
  const ids = new Set(sets.map((s) => s.id));
  // A bank that made its own list for one of these fields keeps it, and still gets the values the
  // CRM relies on locked, with their meaning (for example Resolved closes a ticket).
  const own = sets.map((s) => {
    const std = standard.find((x) => x.module === s.module && x.field === s.field);
    if (!std) return s;
    const locked = [...new Set([...(s.locked ?? []), ...(std.locked ?? []).filter((v) => s.options.includes(v))])];
    const meanings = { ...Object.fromEntries(Object.entries(std.meanings ?? {}).filter(([v]) => s.options.includes(v))), ...(s.meanings ?? {}) };
    const sameLocked = locked.length === (s.locked ?? []).length;
    const sameMeanings = Object.keys(meanings).length === Object.keys(s.meanings ?? {}).length;
    return sameLocked && sameMeanings ? s : { ...s, ...(locked.length ? { locked } : {}), ...(Object.keys(meanings).length ? { meanings } : {}) };
  });
  return [...own, ...standard.filter((s) => !has.has(`${s.module}.${s.field}`) && !ids.has(s.id)).map((s) => structuredClone(s))];
}
