import { type ModuleIn, modulesIn } from './modules.js';
import type { ModuleDef } from './ownModule.js';
// Mirrored copy of ../../src/types.ts — keep in sync manually when the client's
// domain types change. Duplicated (not shared via a package) to keep this a
// standalone, independently deployable service.

export type Role = 'admin' | 'rep' | 'viewer';

export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string;
  /** A bcrypt hash, or '!' when no password has been set (invited, or a sample user). */
  password: string;
  role: Role;
  active: boolean;
  /** Set when an admin chose this person's password: they must replace it before doing anything else. */
  mustChangePassword?: boolean;
  /** Goes up on "sign out everywhere" and on every password change; older tokens stop working. */
  tokenVersion?: number;
  /** A pending "set your password" link: the hash of its secret, and when it stops working. */
  invite?: { tokenHash: string; expiresAt: string };
  /** Setup role (RoleDef id); missing = the system role matching `role`. */
  roleId?: string;
  branchId?: string | null;
  teamId?: string | null;
}

export type LeadStatus = 'New' | 'Contacted' | 'Qualified' | 'Unqualified' | 'Converted';
export const LEAD_STATUSES: LeadStatus[] = ['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted'];
export const LEAD_SOURCES = ['Web', 'Referral', 'Cold Call', 'Event', 'Partner'];

export interface Lead {
  id: string;
  name: string;
  company: string;
  email: string;
  phone: string;
  status: LeadStatus;
  source: string;
  ownerId: string;
  value: number;
  productId?: string | null;
  campaignId?: string | null;
  createdAt: string;
  /** The AutoFlow process it was made through. */
  autoFlowId?: string | null;
  layoutName?: string | null;
  customFields?: Record<string, string | number | boolean | null>;
  /** Set by the convert route: what the lead became. */
  convertedContactId?: string | null;
  convertedAccountId?: string | null;
  convertedDealId?: string | null;
  convertedAt?: string | null;
}

/** The standard product families; a bank edits its own list in Setup → Status codes ("Products — Family"). */
export const PRODUCT_CATEGORIES = ['Accounts', 'Cards', 'Payments', 'Lending', 'Trade', 'Wealth'];
/** The standard reasons a customer turns a quote down; a bank edits its own list in Setup → Status codes. */
export const QUOTE_REJECT_REASONS = ['Price too high', 'Chose another bank', 'No longer needed', 'Terms not acceptable', 'Approval took too long', 'Customer went silent', 'Other'];

/** How a price is charged. A quote's first-year value counts monthly prices 12 times. */
export type ChargeType = 'One-time' | 'Monthly' | 'Yearly';
export const CHARGE_TYPES: ChargeType[] = ['One-time', 'Monthly', 'Yearly'];

/** One price a product had from `at` on, and who set it. */
export interface PricePoint {
  price: number;
  at: string;
  by: string;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  /** The product family, one of the bank's "Product family" list. */
  category: string;
  price: number;
  description: string;
  active: boolean;
  createdAt: string;
  /** Missing on products made before 3.0: they count as one-time. */
  unit?: ChargeType;
  /** Every price the product has had, oldest first. The server adds a point when the price changes. */
  priceHistory?: PricePoint[];
  layoutName?: string | null;
  customFields?: Record<string, string | number | boolean | null>;
}

export interface Contact {
  id: string;
  name: string;
  email: string;
  phone: string;
  accountId: string | null;
  title: string;
  tags: string[];
  avatar: string | null;
  createdAt: string;
  layoutName?: string | null;
  customFields?: Record<string, string | number | boolean | null>;
}

export interface Account {
  id: string;
  name: string;
  industry: string;
  employees: number;
  revenue: number;
  website: string;
  phone: string;
  ownerId: string;
  createdAt: string;
  layoutName?: string | null;
  customFields?: Record<string, string | number | boolean | null>;
}

/** The built-in stages. A bank renames them or adds its own in Setup (status codes), so any stage name is allowed. */
export type DealStage = 'Qualification' | 'Proposal' | 'Negotiation' | 'Closed Won' | 'Closed Lost' | (string & {});
export const DEAL_STAGES: DealStage[] = ['Qualification', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost'];

export interface DealStageEvent {
  stage: string;
  at: string;
  by: string;
  /** The lost reason, when the deal entered a lost stage. */
  note?: string;
}

export interface Deal {
  id: string;
  name: string;
  accountId: string | null;
  amount: number;
  stage: DealStage;
  closeDate: string;
  probability: number;
  ownerId: string;
  campaignId?: string | null;
  /** The product the deal is about (from the lead's interested product on convert). */
  productId?: string | null;
  /** Name of the page layout the deal was created with. */
  layoutName?: string | null;
  /** What happens next, and who does it. */
  nextStep?: string;
  /** Why the deal was lost; set only while it is in a lost stage. */
  lostReason?: string;
  /** Every stage the deal entered, oldest first. Written by the server, never by the browser. */
  stageHistory?: DealStageEvent[];
  createdAt: string;
  customFields?: Record<string, string | number | boolean | null>;
}

export type CampaignStatus = 'Planned' | 'Active' | 'Completed' | 'Cancelled';
export const CAMPAIGN_STATUSES: CampaignStatus[] = ['Planned', 'Active', 'Completed', 'Cancelled'];
export const CAMPAIGN_CHANNELS = [
  'Email',
  'Social Media',
  'Webinar',
  'Content Marketing',
  'Paid Search',
  'Trade Show',
  'Partner Referral',
];

export interface Campaign {
  id: string;
  name: string;
  channel: string;
  budget: number;
  startDate: string;
  endDate: string;
  status: CampaignStatus;
  createdAt: string;
  layoutName?: string | null;
  customFields?: Record<string, string | number | boolean | null>;
  ownerId?: string | null;
  /** Who the campaign is for, in the planner's words. */
  audience?: string;
  /** Leads the plan wants; with the budget it sets the planned cost per lead. */
  targetLeads?: number | null;
  /** Total of the spend log. Written by the server. */
  spent?: number;
  spendLog?: CampaignSpend[];
  cancelReason?: string | null;
  /** Written by the server, newest last. */
  history?: CampaignEvent[];
}

/** One payment logged against a campaign, such as an agency invoice. */
export interface CampaignSpend {
  amount: number;
  at: string;
  by: string;
  note?: string;
}

/** One line of a campaign's history, written by the server. */
export interface CampaignEvent {
  /** Set on a spend line, so the page can show it in the bank's currency. */
  amount?: number;
  at: string;
  by: string;
  text: string;
}

export type TaskPriority = 'Low' | 'Medium' | 'High';
export const TASK_PRIORITIES: TaskPriority[] = ['Low', 'Medium', 'High'];

/** The kinds of record a task, meeting or activity can be about. */
export type LinkedModule = ModuleIn<'about'>;

export interface TaskItem {
  id: string;
  title: string;
  dueDate: string;
  priority: TaskPriority;
  completed: boolean;
  order: number;
  /** Who does it. Tasks saved before 3.0 have none and show for everyone. */
  ownerId?: string | null;
  /** "HH:MM" when the task is due at a set time of day. */
  dueTime?: string | null;
  recordModule?: LinkedModule | null;
  recordId?: string | null;
}

/** A meeting, call or visit on the calendar. */
export interface Meeting {
  id: string;
  title: string;
  /** One of the bank's activity types (Setup, status codes), for example Meeting, Call or Visit. */
  type: string;
  /** Start as an ISO date-time. */
  start: string;
  durationMin: number;
  ownerId: string;
  /** Colleagues taking part (user ids), the owner included. */
  attendeeIds: string[];
  /** Customers taking part (contact ids). */
  contactIds: string[];
  recordModule?: LinkedModule | null;
  recordId?: string | null;
  location: string;
  reminder: string;
  notes: string;
  createdAt: string;
}

export type TicketStatus = 'New' | 'Open' | 'In Progress' | 'Waiting on customer' | 'Resolved' | 'Closed';
export const TICKET_STATUSES: TicketStatus[] = ['New', 'Open', 'In Progress', 'Waiting on customer', 'Resolved', 'Closed'];
/** Statuses that end the SLA clock. */
export const TICKET_DONE: TicketStatus[] = ['Resolved', 'Closed'];
export type TicketPriority = 'Low' | 'Medium' | 'High' | 'Urgent';
export const TICKET_PRIORITIES: TicketPriority[] = ['Low', 'Medium', 'High', 'Urgent'];

/** Allowed status transitions for the ticket workflow. */
export const TICKET_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  New: ['Open', 'In Progress', 'Closed'],
  Open: ['In Progress', 'Waiting on customer', 'Resolved', 'Closed'],
  'In Progress': ['Waiting on customer', 'Resolved', 'Open'],
  'Waiting on customer': ['In Progress', 'Resolved', 'Closed'],
  Resolved: ['Closed', 'In Progress'],
  Closed: ['Open'],
};

/** reply: sent to the customer. note: only the team sees it. system: written by the CRM (status, priority, escalation). */
export type TicketCommentKind = 'reply' | 'note' | 'system';

export interface TicketComment {
  id: string;
  author: string;
  text: string;
  createdAt: string;
  /** Missing on comments written before 3.0; those count as replies. */
  kind?: TicketCommentKind;
  authorId?: string | null;
  /** People named with @ in an internal note (design/v3/mentions.html). */
  mentions?: string[];
}

export interface Ticket {
  id: string;
  /** TK-0015: given in order when the ticket is made (fix batch 4, T4). Older tickets read it from their id. */
  ticketNo?: number | null;
  subject: string;
  description: string;
  requester: string;
  priority: TicketPriority;
  status: TicketStatus;
  /** When the ticket must be resolved. Written by the server from the SLA policy; moves on when a pause ends. */
  slaDue: string;
  createdAt: string;
  comments: TicketComment[];
  customFields?: Record<string, string | number | boolean | null>;
  // 3.0 fields, all optional so older tickets keep working.
  contactId?: string | null;
  accountId?: string | null;
  ownerId?: string | null;
  channel?: string;
  category?: string;
  layoutName?: string | null;
  /** When the first reply to the customer is due, and when it went out. */
  firstReplyDue?: string | null;
  firstReplyAt?: string | null;
  /** Set while the ticket sits in a status that pauses the SLA clock. */
  pausedAt?: string | null;
  /** Minutes the clock has been paused in total, before the current pause. */
  pausedMinutes?: number;
  resolvedAt?: string | null;
  /** 0 = not escalated, 1 to 3 = escalation level. */
  escalation?: number;
  /** When the "time is nearly used" warning went out, so it goes out once. */
  warnedAt?: string | null;
}

export type QuoteStatus = 'Draft' | 'Sent' | 'Accepted' | 'Rejected' | 'Expired';
export const QUOTE_STATUSES: QuoteStatus[] = ['Draft', 'Sent', 'Accepted', 'Rejected', 'Expired'];

/** Allowed status transitions for the quote workflow. */
export const QUOTE_TRANSITIONS: Record<QuoteStatus, QuoteStatus[]> = {
  Draft: ['Sent'],
  Sent: ['Accepted', 'Rejected', 'Expired'],
  Rejected: ['Draft'],
  Expired: ['Draft'],
  Accepted: [],
};

export interface QuoteLineItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  /** Copied from the product when the line is added, so a quote never changes when the product does. */
  sku?: string;
  unit?: ChargeType;
}

/** null: no approval asked. Discounts above the bank's limit need 'approved' before the quote can be sent. */
export type QuoteApproval = 'waiting' | 'approved' | null;

/** One line of a quote's history, written by the server. */
export interface QuoteEvent {
  at: string;
  by: string;
  text: string;
}

export interface Quote {
  id: string;
  quoteNumber: string;
  accountId: string;
  dealId?: string | null;
  lineItems: QuoteLineItem[];
  status: QuoteStatus;
  validUntil: string;
  createdAt: string;
  customFields?: Record<string, string | number | boolean | null>;
  ownerId?: string | null;
  approval?: QuoteApproval;
  approvedBy?: string | null;
  sentAt?: string | null;
  decidedAt?: string | null;
  rejectReason?: string | null;
  history?: QuoteEvent[];
}

/** A bank's quote rules (Setup → Quote settings). One row; the defaults apply until an admin saves it. */
export interface QuoteSettings {
  id: string;
  taxName: string;
  taxPercent: number;
  validityDays: number;
  /** Discounts above this percentage need approval before the quote is sent. */
  discountLimit: number;
  /** Who approves; when empty, any admin can. */
  approverId: string | null;
}

export interface Activity {
  id: string;
  /** A sentence that reads on its own ("Priya Nair called Kavya Anand"), written when the activity is saved. */
  text: string;
  /** Older activities carry an emoji here instead of a type; new ones repeat the type. */
  icon: string;
  when: string;
  /** One of the bank's activity types, or "Deal update" / "Task done" for ones the CRM records itself. */
  type?: string;
  userId?: string;
  userName?: string;
  recordModule?: LinkedModule | null;
  recordId?: string | null;
  recordName?: string;
  outcome?: string;
  durationMin?: number | null;
  notes?: string;
  /** Recorded by the CRM itself (a stage change, a finished task), not logged by a person. */
  system?: boolean;
}

export interface AuditEntry {
  id: string;
  user: string;
  action: string;
  detail: string;
  when: string;
}

export interface AppNotification {
  id: string;
  text: string;
  read: boolean;
  when: string;
  /** The one person who sees it. Items without one (made before 2026-12-10) are shown to nobody. */
  userId?: string | null;
  /** Where clicking it goes, e.g. /deals/deal-3. */
  link?: string | null;
  /** What it is about (design/v3/mentions.html, decision 5). 'other' for items made before 2026-12. */
  kind?: NotifKind;
  /** Who caused it, for the picture in the bell. */
  actorId?: string | null;
  actorName?: string | null;
  recordModule?: string | null;
  recordId?: string | null;
  /** The note (or ticket internal note) a mention is in. */
  noteId?: string | null;
}

export type NotifKind = 'mention' | 'approval' | 'decided' | 'assign' | 'handover' | 'stage' | 'date' | 'sla' | 'note' | 'other';

/** A note on a record, with the people it mentions (Phase 4, design/v3/mentions.html). */
export interface NoteItem {
  id: string;
  recordModule: string;
  recordId: string;
  /** The words as written; a mention shows as @Name. */
  text: string;
  authorId?: string | null;
  authorName: string;
  /** Ids of the people mentioned. */
  mentions: string[];
  editedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
}

/** One person's notification choices (decision 5). id is the user's id; a kind not listed keeps its starting value. */
export interface NotifPrefs {
  id: string;
  kinds: Partial<Record<NotifKind, boolean>>;
}

/** One field that changed: values as they were stored (custom fields as customFields.<key>). */
export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

/** One save of a record that changed fields, written by the server. */
export interface FieldHistoryEntry {
  id: string;
  module: string;
  recordId: string;
  changes: FieldChange[];
  byId?: string | null;
  byName: string;
  at: string;
}

/** One move of an own module's record: into a stage, by whom, and why when it was closed. */
export interface OwnStageEvent { stage: string; at: string; by: string; reason?: string }
/** A record of a module the bank made (ownModule.ts). Values of its fields are in customFields. */
export interface OwnRecord {
  id: string;
  /** The module's key, x_lockers. */
  module: string;
  name: string;
  stage?: string | null;
  /** When it came into its stage. */
  stageAt?: string | null;
  /** Null: in the team's queue, or the module has no owners. */
  ownerId?: string | null;
  branchId?: string | null;
  layoutName?: string | null;
  recordTypeId?: string;
  nextStep?: string;
  stageHistory: OwnStageEvent[];
  createdById?: string | null;
  createdAt: string;
  updatedAt?: string;
  customFields?: Record<string, string | number | boolean | string[] | null>;
}
export interface ModuleCounter { id: string; last: number }

/** Modules that support admin-defined custom fields and designable layouts. */
export const CUSTOM_FIELD_MODULES = modulesIn('fields');
export type CustomFieldModule = ModuleIn<'fields'>;

/** 'dropdown' is the picklist kind (name kept from 2.x). Formula and roll-up values are worked out when shown, never stored. */
export type CustomFieldType =
  | 'text' | 'number' | 'date' | 'dropdown' | 'checkbox'
  | 'currency' | 'multi' | 'lookup' | 'formula' | 'rollup' | 'auto' | 'file';
export const CUSTOM_FIELD_TYPES: CustomFieldType[] = [
  'text', 'number', 'date', 'dropdown', 'checkbox', 'currency', 'multi', 'lookup', 'formula', 'rollup', 'auto', 'file',
];
/** Kinds whose value people never type: the server works them out. */
export const COMPUTED_FIELD_TYPES: CustomFieldType[] = ['formula', 'rollup', 'auto'];

/** What one role may do with one field: Edit, Read, Masked (e.g. XXXXXX471M) or Hidden. */
export type FieldAccess = 'edit' | 'read' | 'masked' | 'hidden';

/** Checks on what a text, number or money field takes (fix batch 3, F10). */
export interface FieldValueRules {
  /** A regular expression the whole value must match, e.g. PAN ^[A-Z]{5}[0-9]{4}[A-Z]$ */
  pattern?: string;
  /** How the pattern is named in messages, e.g. "a PAN like ABCDE1234F". */
  patternLabel?: string;
  minLength?: number;
  maxLength?: number;
  /** Most digits after the point (0 for whole numbers). */
  decimals?: number;
  min?: number;
  max?: number;
}
/** What a lookup may point to: a module's records, or people (fix batch 3, F9). */
export type LookupTarget = CustomFieldModule | 'users';

export interface RollupDef {
  /** The child module whose records point at this one (e.g. quotes under a deal). */
  module: CustomFieldModule;
  op: 'count' | 'sum' | 'min' | 'max' | 'avg';
  /** The child field summed etc. (not needed for count). */
  field?: string;
  /** Only the child records whose field holds one of these values, e.g. open deals only (fix batch 3, F8). */
  where?: { field: string; values: string[] } | null;
}

export interface CustomFieldDef {
  id: string;
  module: CustomFieldModule;
  key: string;
  label: string;
  type: CustomFieldType;
  options?: string[];
  required: boolean;
  createdAt: string;
  /** A shared picklist (StatusCodeSet id) instead of own options. */
  listId?: string;
  /** Lookup: the module it points at, or people. */
  target?: LookupTarget;
  /** Text, number and money fields: what they take. */
  rules?: FieldValueRules;
  /** Formula text in the shared formula language (server/src/formula.ts). */
  formula?: string;
  rollup?: RollupDef;
  /** Auto-number pattern, e.g. {RT}-{YYYY}-{0000}. */
  autoFormat?: string;
  help?: string;
  /** Record type ids this field is on; missing = every record type. */
  recordTypes?: string[];
  /** Per role id; missing role = edit (or read for computed kinds). */
  access?: Record<string, FieldAccess>;
}

/** e.g. Home Loan, Car Loan, Gold Loan inside Deals. */
export interface RecordType {
  id: string;
  module: CustomFieldModule;
  name: string;
  /** Short code used in auto-numbers ({RT}), e.g. HL. */
  code: string;
  description: string;
  active: boolean;
  order: number;
}

/** Regions hold branches, branches hold teams. A person's branch defines what "Branch" scope means. */
export type OrgUnitKind = 'region' | 'branch' | 'team';
export interface OrgUnit {
  id: string;
  kind: OrgUnitKind;
  name: string;
  /** Region for a branch, branch for a team, null for a region. */
  parentId: string | null;
  code?: string;
  city?: string;
  /** Branch manager, region head or team lead. */
  managerId?: string | null;
}

export type SetupRuleKind = 'assignment' | 'duplicate' | 'validation' | 'stage' | 'approval';
export type RuleEvent = 'create' | 'save' | 'stage-enter' | 'stage-leave' | 'delete';
export type RuleOp = 'is' | 'is not' | 'contains' | 'is over' | 'is under' | 'is empty' | 'is not empty' | 'is one of' | 'is before';

export interface RuleCondition {
  field: string;
  op: RuleOp;
  value?: string;
}

/** WHEN <event> IF <all conditions> THEN <action>. */
export interface SetupRule {
  id: string;
  kind: SetupRuleKind;
  module: CustomFieldModule;
  name: string;
  /** Why the rule exists (shown on the Rules page). */
  description?: string;
  active: boolean;
  /** Layouts (by name) the rule applies to; empty = every layout of the module. */
  layouts?: string[];
  when: { event: RuleEvent; stage?: string };
  /** A formula may replace or add to the conditions (all must hold). */
  conditions: RuleCondition[];
  formula?: string;
  then: {
    /** Assignment: round robin / least busy over a team or a list of people. */
    assign?: { method: 'round-robin' | 'least-busy' | 'person'; teamId?: string | null; userIds?: string[] };
    /** Duplicate check: fields that must match, and what to do. */
    duplicate?: { fields: string[]; match: 'exact' | 'similar'; action: 'warn' | 'block' };
    /** Validation and stage rules: the message shown when blocked; who may still do it. */
    block?: { message: string; exceptRoleIds?: string[] };
    /** Approval: approvers in order; escalate after so many hours with no answer. */
    approval?: { approverRoleIds: string[]; escalateRoleId?: string | null; escalateAfterHours?: number };
  };
  order: number;
}

/**
 * Bank-wide switches that take effect at once (not through the Setup draft). One record, id 'policies'.
 * approvalsOn: false skips every approval rule, e.g. while a lot is being changed at once.
 */
export interface BankPolicies {
  id: 'policies';
  approvalsOn: boolean;
  changedBy?: string;
  changedAt?: string;
}

/** A change waiting for a second person (maker-checker), raised by an approval rule. */
export interface ApprovalRequest {
  id: string;
  ruleId: string;
  ruleName: string;
  module: CustomFieldModule;
  recordId: string;
  label: string;
  /** What waits: moving to a stage/status, or deleting the record. */
  action: 'stage' | 'delete';
  field?: string;
  from?: string;
  to?: string;
  requestedBy: string;
  requestedById: string;
  requestedAt: string;
  approverRoleIds: string[];
  escalateRoleId?: string | null;
  escalateAfterHours?: number;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decidedBy?: string;
  decidedAt?: string;
  note?: string;
}

/** A deleted record kept for 30 days, with the records deleted along with it. */
export interface BinEntry {
  id: string;
  module: CustomFieldModule | 'tasks' | 'meetings';
  label: string;
  record: { id: string } & Record<string, unknown>;
  related: { module: string; record: { id: string } & Record<string, unknown> }[];
  /** Links the delete cleared (e.g. leads' campaignId); put back on restore if still empty. */
  relink?: { module: string; id: string; field: string; /** The record it pointed at, when that went along with this one. */ to?: string }[];
  deletedBy: string;
  deletedAt: string;
}

export type LayoutTarget = 'form' | 'detail';

export interface LayoutDef {
  id: string;
  module: CustomFieldModule;
  target: LayoutTarget;
  fieldIds: string[];
}

export interface LayoutTab {
  id: string;
  label: string;
  fieldKeys: string[];
}

/** "Customise Page Layout" ToolBox feature — see client src/types.ts for full rationale. */
export interface RecordCard {
  id: string;
  zone: 'main' | 'side';
}

/** A field placed on a New/Edit section, with its settings on this layout. */
export interface LayoutField {
  key: string;
  required?: boolean;
  readOnly?: boolean;
  help?: string;
  /** Show only when another field on the page has one of these values. */
  showWhen?: { field: string; values: string[] } | null;
}

export interface LayoutSection {
  id: string;
  title: string;
  columns: 1 | 2 | 3;
  fields: LayoutField[];
}

/** A card on a record page: 12-column grid, width in columns, height in rows. */
export interface LayoutCard {
  id: string;
  kind: string;
  w: number;
  h: number;
  /** Details cards list the fields they show. */
  fields?: string[];
}

export interface LayoutPageTab {
  id: string;
  name: string;
  /** Role ids that see this tab; empty = everyone. */
  roles: string[];
  sections?: LayoutSection[];
  cards?: LayoutCard[];
}

/** 'form' = New/Edit (one page for both), 'record' = Detail, History and pages the admin adds. */
export interface LayoutPage {
  id: string;
  name: string;
  kind: 'form' | 'record';
  tabs: LayoutPageTab[];
}

export interface LayoutCategory {
  id: string;
  module: CustomFieldModule;
  name: string;
  description: string;
  color: string;
  order: number;
}

/** One published version of one layout. Up to 20 kept per layout. */
export interface LayoutVersion {
  id: string;
  layoutId: string;
  number: number;
  note: string;
  author: string;
  createdAt: string;
  pages: LayoutPage[];
}

export interface PageLayout {
  id: string;
  module: CustomFieldModule;
  name: string;
  isDefault: boolean;
  /** 2.x form tabs; kept in step with the published New/Edit page for screens not yet moved to pages. */
  tabs: LayoutTab[];
  /** The cards on the record page and the column each sits in. Missing = the module's standard cards. */
  cards?: RecordCard[];
  description?: string;
  categoryId?: string | null;
  /** Products / record types this layout is for (record type ids). */
  products?: string[];
  /** Who may choose it on New: role ids and branch ids; empty = everyone. */
  roles?: string[];
  branches?: string[];
  active?: boolean;
  /** Position in "Choose a layout". */
  order?: number;
  /** Draft pages (admins only) and the published pages (null until first publish). */
  draft?: LayoutPage[];
  pages?: LayoutPage[] | null;
  version?: number;
  updatedBy?: string;
  updatedAt?: string;
}

export type RoleOperation = 'view' | 'create' | 'edit' | 'delete';

export type AutoFlowNodeType = 'start' | 'end' | 'state' | 'wait' | 'decision' | 'gateway';

export interface AutoFlowCondition {
  field: string;
  operator: 'equals' | 'contains';
  value: string;
}

export interface AutoFlowNodeData {
  label: string;
  fieldKeys?: string[];
  action?: 'dedupe' | 'assign' | null;
  assignTo?: string | null;
  waitMinutes?: number;
  condition?: AutoFlowCondition;
}

export interface AutoFlowNode {
  id: string;
  type: AutoFlowNodeType;
  position: { x: number; y: number };
  laneId: string;
  milestoneId: string;
  data: AutoFlowNodeData;
}

export interface AutoFlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  branchLabel?: string;
  condition?: AutoFlowCondition;
}

export interface AutoFlowLane {
  id: string;
  label: string;
  order: number;
}

export interface AutoFlowMilestone {
  id: string;
  label: string;
  order: number;
}

/** "AutoFlow" process/flow designer, tied to exactly one Product — see client src/types.ts for full rationale. */
export interface AutoFlowProcess {
  id: string;
  name: string;
  productId: string;
  allowedRoles: Role[];
  targetModule: CustomFieldModule;
  status: 'draft' | 'published';
  lanes: AutoFlowLane[];
  milestones: AutoFlowMilestone[];
  nodes: AutoFlowNode[];
  edges: AutoFlowEdge[];
  createdAt: string;
  updatedAt: string;
}

export interface RolePermission {
  module: CustomFieldModule;
  operations: RoleOperation[];
}

/** Informational Roles-directory entry — distinct from `Role`, the 3-value permission union. See client src/types.ts for full rationale. */
export type ScopeLevel = 'none' | 'own' | 'branch' | 'all';
export type ScopeAction = 'view' | 'create' | 'edit' | 'delete' | 'export';
export type ModuleScopes = Record<ScopeAction, ScopeLevel>;

export interface RoleDef {
  id: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions?: RolePermission[];
  /** The sign-in tier people with this role get (Setup access etc.). */
  baseRole?: Role;
  /** None / Own / Branch / All per module and action. Missing module = from baseRole. */
  scopes?: Record<string, ModuleScopes>;
}

// ---- Setup → ToolBox: 6 curated admin/config features ----

export type AssignmentRuleModule = 'leads' | 'contacts' | 'deals';
export type RuleOperator = 'equals' | 'contains';

export interface AssignmentRule {
  id: string;
  module: AssignmentRuleModule;
  name: string;
  active: boolean;
  conditions: { field: string; operator: RuleOperator; value: string }[];
  assignTo: string;
  priority: number;
}

export type DedupeRuleModule = 'leads' | 'contacts';
export type DedupeMatchType = 'exact' | 'fuzzy';

export interface DedupeRule {
  id: string;
  module: DedupeRuleModule;
  name: string;
  active: boolean;
  matchFields: string[];
  matchType: DedupeMatchType;
}

export type StatusCodeModule = ModuleIn<'lists'>;

export interface StatusCodeSet {
  id: string;
  module: StatusCodeModule;
  field: string;
  name: string;
  options: string[];
  isSystem: boolean;
  /** Colour per value (missing = grey). */
  colors?: Record<string, string>;
  /** Stages: which values mean won or lost; ticket statuses: which close the ticket. */
  meanings?: Record<string, 'won' | 'lost' | 'closed'>;
  /** Values the CRM's own steps rely on: they stay in the list under the same name. */
  locked?: string[];
  /** Draft only: values renamed since the last publish (live name -> new name) and whether records move. */
  renames?: Record<string, { to: string; move: boolean }>;
  /** Value -> record type ids it is offered on; missing value = every record type. */
  recordTypes?: Record<string, string[]>;
  /** Dependent picklist: the parent list and, per parent value, the values allowed here. */
  dependsOn?: { setId: string; map: Record<string, string[]> } | null;
}

export type SlaClock = '24x7' | 'working';

/** Everything Setup publishes as one version. */
export interface SetupSnapshot {
  /** The bank's own modules, and built-in ones it renamed, moved or hid. Missing in versions from before Phase 4's module builder. */
  modules?: ModuleDef[];
  statusCodeSets: StatusCodeSet[];
  customFieldDefs: CustomFieldDef[];
  recordTypes: RecordType[];
  roleDefs: RoleDef[];
  orgUnits: OrgUnit[];
  setupRules: SetupRule[];
}

export interface SetupDraft {
  id: 'draft';
  revision: string;
  baseDigest: string;
  settings: SetupSnapshot;
  /** Who last saved the draft, and when. */
  by?: string;
  at?: string;
}

export interface SetupVersion {
  id: string;
  number: number;
  createdAt: string;
  author: string;
  note: string;
  /** What this version changed compared with the one before. */
  changes?: { change: 'add' | 'change' | 'remove'; area: string; name: string }[];
  /** Versions from before 12a hold only statusCodeSets. */
  settings: SetupSnapshot;
}

/** One priority's promise. `hours` is the time to resolve (named before 3.0 added the first reply). */
export interface SlaConfig {
  id: string;
  priority: TicketPriority;
  hours: number;
  firstReplyHours?: number;
  clock?: SlaClock;
}

/** The bank's SLA rules: escalation, working hours and which statuses pause the clock. One record, id 'sla-rules'. */
export interface SlaRules {
  id: string;
  warnPercent: number;
  notifyOnWarn: boolean;
  escalateOnBreach: boolean;
  level1UserId: string | null;
  level2: boolean;
  level2AfterMinutes: number;
  level2UserId: string | null;
  autoAssign: boolean;
  autoAssignMinutes: number;
  pauseStatuses: TicketStatus[];
  /** 0 = Sunday. */
  workingDays: number[];
  workFrom: string;
  workTo: string;
  timeZone: string;
}

/** One card on a dashboard: how many of the 12 columns it spans and how many 34px rows it is tall (null: as tall as its content). */
export interface DashboardCard {
  id: string;
  span: number;
  rows: number | null;
  hidden: boolean;
}

/** A saved dashboard arrangement: one per person (id user-<userId>), plus the bank's default (id bank). */
export interface DashboardLayout {
  id: string;
  userId: string | null;
  cards: DashboardCard[];
  updatedAt: string;
}

/* ---------- Card Builder (Phase 4, design/v3/card-builder.html) ---------- */

export const CARD_TYPES = ['list', 'figures', 'alert', 'fields', 'checklist', 'actions', 'timeline', 'chart'] as const;
export type CardType = (typeof CARD_TYPES)[number];
/** Kinds that need one record on the page, so they are for record pages only. */
export const RECORD_ONLY_CARD_TYPES: CardType[] = ['fields', 'checklist', 'timeline'];
export const CARD_OPS = ['is', 'not', 'in', 'notin', 'empty', 'filled', 'gt', 'lt', 'next', 'last', 'past', 'future', 'yes', 'no'] as const;
export type CardOp = (typeof CARD_OPS)[number];

/** A condition on one field. Field keys: a record's own key, or cf.<key> for a field made in Setup. */
export interface CardCond { field: string; op: CardOp; value: string }

export interface CardMetric { label: string; source: string; conds: CardCond[]; measure: 'count' | 'sum' | 'avg' | 'max' | 'min' | 'latest'; field: string }
export interface CardAction { label: string; kind: 'new' | 'log' | 'link'; module: string; prefill: string; url: string }

/**
 * What a card is: everything an admin sets in the builder. A source names the records a card reads:
 * on a record page `self`, `<collection>.<link>` (rows whose <link> is the record) or
 * `<collection>.<link>@<own>` (rows whose <link> is the record's <own> lookup, two steps away);
 * on the Dashboard just `<collection>`, counted in the person's view.
 */
export interface CardBody {
  name: string;
  description: string;
  place: 'record' | 'dashboard';
  module: CustomFieldModule | null;
  type: CardType;
  icon: string;
  color: string;
  source: string;
  filters: CardCond[];
  columns: string[];
  sort: { field: string; dir: 'asc' | 'desc' } | null;
  limit: number;
  viewAll: boolean;
  empty: string;
  metrics: CardMetric[];
  alert: { scope: string; conds: CardCond[]; message: string; tone: 'info' | 'ok' | 'warn' | 'danger'; button: string };
  fields: { keys: string[]; columns: number; hideEmpty: boolean };
  items: (CardCond & { label: string })[];
  progress: boolean;
  timeline: { sources: string[]; limit: number; who: boolean };
  chart: { group: string; measure: 'count' | 'sum'; field: string; kind: 'bar' | 'donut' };
  actions: CardAction[];
  /** Setup role ids; branches is 'all' or org unit ids. */
  who: { roles: string[]; branches: 'all' | string[] };
  when: CardCond | null;
  hideEmpty: boolean;
  size: number;
  phone: 'show' | 'collapse' | 'hide';
}

export interface CardVersion { version: number; at: string; by: string; note: string; body: CardBody }

/** A card made in Setup › Cards. Draft until published; the last 20 published versions are kept. */
export interface CardDef {
  id: string;
  draft: CardBody;
  published: CardBody | null;
  version: number;
  versions: CardVersion[];
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

/** A person's recent searches, newest first (id user-<userId>). */
export interface SearchHistory {
  id: string;
  userId: string;
  terms: string[];
  updatedAt: string;
}

/* ---------- Data Studio (module 13): datasets built here, analysed by the bank's pipeline repo ---------- */

/** One filter of a saved dataset: field key, test, value. */
export interface DsFilter {
  field: string;
  op: 'is' | 'is not' | 'contains' | 'is empty' | 'is not empty' | 'over' | 'under' | 'after' | 'before';
  value: string;
}

/** A saved dataset recipe: a module, its fields and filters. Each run takes the records of that moment. */
export interface DsDataset {
  id: string;
  name: string;
  module: string;
  fields: string[];
  filters: DsFilter[];
  ownerId: string;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
}

/** A chart copied from a report onto a person's Dashboard. */
export interface DsChart {
  title: string;
  type: 'bar' | 'column' | 'line' | 'area' | 'pie' | 'donut' | 'scatter' | 'histogram' | 'box';
  labels: string[];
  values: (number | null)[];
  series?: { name: string; values: (number | null)[] }[];
  stacked?: boolean;
  format?: 'number' | 'money' | 'percent';
  x_format?: 'number' | 'money' | 'percent';
  y_format?: 'number' | 'money' | 'percent';
  x_label?: string;
  y_label?: string;
  subtitle?: string;
  note?: string;
  width?: 'full';
  points?: { x: number; y: number; label?: string; group?: string }[];
  bins?: number[];
  boxes?: { label: string; min: number; q1: number; median: number; q3: number; max: number; outliers: number[] }[];
  /** Pins made before chart types: the figures are money. */
  money?: boolean;
}

export interface DsPin {
  id: string;
  userId: string;
  runId: string;
  datasetName: string;
  chart: DsChart;
  pinnedAt: string;
}

/** One run of the pipeline: what was sent, how far it got, and the report it sent back. */
export interface DsRun {
  id: string;
  name: string;
  module: string;
  datasetId: string | null;
  startedById: string;
  startedBy: string;
  /** A saved cleaned file analysed again: nothing left the CRM. */
  again: boolean;
  /** Keep the cleaned file in the repo for 90 days. */
  keep: boolean;
  rows: number;
  cols: number;
  /** Currency fields in the dataset (labels), so the report can show them as money. */
  moneyColumns: string[];
  sourceArtifactId?: number;
  sourceRunId?: number;
  status: 'queued' | 'running' | 'complete' | 'failed';
  error?: string;
  /** Where it stopped: 'send', 'fetch' or 'analyse'. */
  failedAt?: 'send' | 'fetch' | 'analyse';
  report?: Record<string, unknown>;
  artifactId?: number;
  createdAt: string;
  dispatchedAt?: string;
  fetchedAt?: string;
  completedAt?: string;
}

// ---- Saved views (Phase 4): named list views per module, kept in bank settings ----

export interface SavedViewCond { f: string; op: string; v: string | string[] }
export interface SavedViewBody {
  mod: string;
  name: string;
  desc: string;
  /** Layout names; empty = every layout. Records made with another layout are left out. */
  layouts: string[];
  /** page = the module's own look, table = the columns picked here, board = columns by a picklist. */
  show: 'page' | 'table' | 'board';
  group: string;
  logic: 'all' | 'any' | 'custom';
  custom: string;
  conds: SavedViewCond[];
  cols: string[];
  sort: { f: string; dir: 'asc' | 'desc' };
  then: { f: string; dir: 'asc' | 'desc' };
  totals: string[];
  share: { mode: 'me' | 'some' | 'all'; roles: string[]; branches: string[]; isDefault: boolean };
}
export interface SavedView extends SavedViewBody {
  id: string;
  ownerId: string;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
}

// ---- Reports (Phase 4, design/v3/reports.html): settings only, kept in bank settings ----

export interface ReportCond { f: string; op: 'in' | 'nin' | 'me' | 'has' | 'gte' | 'lte' | 'period' | 'empty' | 'filled'; v: string | string[] }
export interface ReportFigure { op: 'count' | 'clink' | 'sum' | 'avg' | 'min' | 'max' | 'rate'; f: string; v: string }
export interface ReportBody {
  name: string;
  desc: string;
  mod: string;
  /** The one linked module, as a key of LINKS (reportModel.ts); '' = none. */
  link: string;
  also: boolean;
  conds: ReportCond[];
  dateF: string;
  period: 'all' | 'month' | 'quarter' | 'fy' | 'lastfy' | 'd90';
  cmp: boolean;
  row: string;
  rowBy: 'month' | 'quarter' | 'fy';
  col: string;
  colBy: 'month' | 'quarter' | 'fy';
  ms: ReportFigure[];
  sort: 'order' | 'big';
  top: number;
  show: 'bar' | 'column' | 'line' | 'donut' | 'table';
  share: { mode: 'me' | 'some' | 'all'; roles: string[]; branches: string[] };
}
export interface SavedReport extends ReportBody {
  id: string;
  ownerId: string;
  ownerName: string;
  /** Comes with the CRM: can be copied, not changed. */
  ready?: boolean;
  createdAt: string;
  updatedAt: string;
}

// ---------- documents (Phase 4, design/v3/documents.html) ----------

/** A line in a file's history: added, renamed, replaced, opened (restricted files) ... */
export interface DocHistory {
  at: string;
  by: string;
  text: string;
}
/** What a file on a record is. Its bytes live in document_contents. */
export interface DocumentItem {
  id: string;
  recordModule: string;
  recordId: string;
  name: string;
  size: number;
  mime: string;
  categoryId: string;
  addedById?: string | null;
  addedByName: string;
  /** An older attachment that kept only its name and size: nothing to open (decision 8). */
  nameOnly: boolean;
  /** In Recently deleted until 30 days after this. */
  deletedAt?: string | null;
  deletedByName?: string | null;
  history: DocHistory[];
  createdAt: string;
  updatedAt: string;
}
export interface DocCategory {
  id: string;
  name: string;
  /** Modules whose records offer this category. */
  modules: string[];
  /** Only the roles below (and admins, and whoever added the file) can open these files. */
  restricted: boolean;
  roleIds: string[];
}
/** The bank's document settings (one document, id bank). */
export interface DocSettings {
  id: string;
  /** Largest file in MB the bank's admins allow (never above the platform's 10). */
  maxFileMb: number;
  shrinkPhotos: boolean;
  /** File kinds allowed: pdf, jpg, png, webp, docx, xlsx, csv, txt. */
  types: string[];
  categories: DocCategory[];
}

/** One person's choices (id user-<userId>), or the bank's (id bank: standard views hidden from roles). */
export interface ViewPrefs {
  id: string;
  /** Module → the view it opens on. */
  defaults: Record<string, string>;
  /** View id → when this person last opened it. */
  used: Record<string, string>;
  /** Standard view id → role ids it is hidden from (bank doc only). */
  stdHidden: Record<string, string[]>;
}
