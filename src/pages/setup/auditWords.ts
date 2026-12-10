/**
 * Audit actions in plain words (fix batch 4, G6). The server stores short codes such as "recycleBin.restore";
 * people read "Restored from the Recycle Bin". A code not listed here is still made readable from its parts.
 */
const EXACT: Record<string, string> = {
  'login': 'Signed in',
  'logout.all': 'Signed out everywhere',
  'password.change': 'Changed their password',
  'password.reset': 'Reset a password',
  'password.set': 'Set a password',
  'export': 'Exported records',
  'import': 'Imported records',
  'import.undo': 'Undid an import',
  'recycleBin.restore': 'Restored from the Recycle Bin',
  'recycleBin.delete': 'Deleted from the Recycle Bin for good',
  'setup.publish': 'Published Setup changes',
  'setup.autonumber': 'Filled in auto-numbers',
  'bank.profile': 'Changed the bank profile',
  'bank.branding': 'Changed the bank’s branding',
  'bank.register': 'Registered the bank',
  'approval.request': 'Asked for approval',
  'approval.approved': 'Approved a request',
  'approval.rejected': 'Rejected a request',
  'approvals.policy': 'Changed who approves',
  'lead.convert': 'Converted a lead',
  'quote.accept': 'Marked a quote accepted',
  'quote.approval': 'Sent a quote for approval',
  'quote.status': 'Changed a quote’s status',
  'quoteSettings.update': 'Changed quote settings',
  'slaConfig.update': 'Changed ticket deadlines',
  'ticket.assign': 'Assigned a ticket',
  'ticket.comment': 'Replied on a ticket',
  'ticket.escalate': 'Escalated a ticket',
  'ticket.priority': 'Changed a ticket’s priority',
  'ticket.status': 'Changed a ticket’s status',
  'campaign.spend': 'Recorded campaign spend',
  'campaign.status': 'Changed a campaign’s status',
  'dashboard.layout': 'Changed the dashboard',
  'layout.save': 'Saved a page layout',
  'pageLayout.publish': 'Published a page layout',
  'user.invite': 'Invited someone',
  'user.toggle': 'Switched a person on or off',
  'user.handover': 'Handed over someone’s work',
  'user.placement': 'Moved someone to a branch or team',
  'user.save': 'Changed a person',
};

const VERBS: Record<string, string> = { create: 'Created', update: 'Updated', delete: 'Deleted', save: 'Saved', publish: 'Published', restore: 'Restored' };

/** "autoFlowProcess" → "AutoFlow process", "pageLayout" → "page layout". */
function thingWords(code: string): string {
  if (/^autoflow/i.test(code)) return 'AutoFlow process';
  return code.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

export function auditWords(action: string): string {
  if (EXACT[action]) return EXACT[action];
  const [thing, verb] = action.split('.');
  if (verb && VERBS[verb]) return `${VERBS[verb]} a ${thingWords(thing)}`.replace(/ a ([aeio])/i, ' an $1');
  const words = thingWords(action.replace(/\./g, ' '));
  return words.charAt(0).toUpperCase() + words.slice(1);
}
