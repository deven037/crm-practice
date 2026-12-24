import { store } from './db.js';
import { BIN_DAYS } from './recycleBin.js';
import { blockedByLinks, linkGroups } from './ownRecords.js';

/**
 * What deleting a record touches (fix batch 2, findings G3, G4, K4, K5), so every delete
 * dialog can say it plainly, and the server can ask for a confirmation when the delete
 * changes other records.
 */
export interface LinkedGroup {
  module: string;
  /** "2 quotes", ready to show. */
  label: string;
  count: number;
  /** What happens to them, in plain words. */
  effect: string;
  /** True when the delete changes these records (a link is removed, a request cancelled). */
  changes: boolean;
}

export interface DeleteImpact {
  /** Days the record waits in the recycle bin. */
  binDays: number;
  groups: LinkedGroup[];
  /** Why the delete is refused, if it is. */
  blockedBy?: string;
  /** The delete changes other records: the client sends confirm=DELETE. */
  needsConfirm: boolean;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isClosed = (stage: string) => /^closed\b/i.test(stage);

function onRecord(module: string, id: string) {
  const tasks = store.tasks.all().filter((t) => t.recordModule === module && t.recordId === id).length;
  const activities = store.activities.all().filter((a) => a.recordModule === module && a.recordId === id && !a.system).length;
  const meetings = store.meetings.all().filter((m) => (m.recordModule === module && m.recordId === id) || (module === 'contacts' && (m.contactIds ?? []).includes(id))).length;
  const out: LinkedGroup[] = [];
  if (tasks) out.push({ module: 'tasks', label: plural(tasks, 'task'), count: tasks, effect: 'stay, and show the record as deleted until it is restored', changes: false });
  if (activities) out.push({ module: 'activities', label: plural(activities, 'logged activity', 'logged activities'), count: activities, effect: 'stay in the activity feed', changes: false });
  if (meetings) out.push({ module: 'meetings', label: plural(meetings, 'meeting'), count: meetings, effect: 'stay on the calendar', changes: false });
  return out;
}

export function deleteImpact(module: string, id: string): DeleteImpact {
  const groups: LinkedGroup[] = [];
  let blockedBy: string | undefined;
  if (module === 'deals') {
    const quotes = store.quotes.all().filter((q) => q.dealId === id);
    const live = quotes.filter((q) => q.status === 'Sent' || q.status === 'Accepted');
    if (quotes.length) {
      groups.push({
        module: 'quotes', label: plural(quotes.length, 'quote') + (live.length ? ` (${live.length} with the customer or accepted)` : ''), count: quotes.length,
        effect: 'stay, without the link to this deal; the link comes back if the deal is restored', changes: true,
      });
    }
    const pending = store.approvals.all().filter((a) => a.module === 'deals' && a.recordId === id && a.status === 'pending').length;
    if (pending) groups.push({ module: 'approvals', label: plural(pending, 'approval request'), count: pending, effect: 'are cancelled (restoring the deal does not bring them back)', changes: true });
  } else if (module === 'campaigns') {
    const leads = store.leads.all().filter((l) => l.campaignId === id).length;
    const deals = store.deals.all().filter((d) => d.campaignId === id).length;
    if (leads) groups.push({ module: 'leads', label: plural(leads, 'lead'), count: leads, effect: 'stay, without the link to this campaign; the link comes back if it is restored', changes: true });
    if (deals) groups.push({ module: 'deals', label: plural(deals, 'deal'), count: deals, effect: 'stay, without the link to this campaign; the link comes back if it is restored', changes: true });
  } else if (module === 'contacts') {
    const tickets = store.tickets.all().filter((t) => t.contactId === id).length;
    if (tickets) groups.push({ module: 'tickets', label: plural(tickets, 'ticket'), count: tickets, effect: 'stay, and show the contact again once restored', changes: false });
    const contact = store.contacts.get(id);
    if (contact) {
      const notes = store.notes.all().filter((n) => n.recordModule === 'contacts' && n.recordId === id).length;
      const files = store.documents.all().filter((d) => d.recordModule === 'contacts' && d.recordId === id && !d.deletedAt).length;
      if (notes || files) {
        groups.push({ module: 'contacts', label: [notes ? plural(notes, 'note') : '', files ? plural(files, 'file') : ''].filter(Boolean).join(' and '), count: notes + files, effect: 'go to the recycle bin with the contact', changes: false });
      }
    }
  } else if (module === 'accounts') {
    const deals = store.deals.all().filter((d) => d.accountId === id);
    const open = deals.filter((d) => !isClosed(d.stage)).length;
    if (open) blockedBy = `This account has ${plural(open, 'open deal')}. Close them or move them to another account first.`;
    const contacts = store.contacts.all().filter((c) => c.accountId === id).length;
    const quotes = store.quotes.all().filter((q) => q.accountId === id).length;
    if (contacts) groups.push({ module: 'contacts', label: plural(contacts, 'contact'), count: contacts, effect: 'stay, without this account, unless you delete them with it', changes: true });
    if (deals.length) groups.push({ module: 'deals', label: plural(deals.length, 'closed deal'), count: deals.length, effect: 'stay, without this account, unless you delete them with it', changes: true });
    if (quotes) groups.push({ module: 'quotes', label: plural(quotes, 'quote'), count: quotes, effect: 'stay, and show the account again once restored', changes: false });
  } else if (module === 'leads') {
    const lead = store.leads.get(id);
    if (lead?.convertedContactId) groups.push({ module: 'contacts', label: 'the contact, account and deal it became', count: 1, effect: 'stay; only the lead goes', changes: false });
  }
  blockedBy ??= blockedByLinks(module, id);
  groups.push(...linkGroups(module, id), ...onRecord(module, id));
  return { binDays: BIN_DAYS, groups, blockedBy, needsConfirm: groups.some((g) => g.changes) };
}
