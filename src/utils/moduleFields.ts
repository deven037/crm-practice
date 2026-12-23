import { isIn } from '../modules';
import { ownCoreFields, ownModule } from '../ownModule';
import { getAllSync } from '../data/store';
import {
  CAMPAIGN_CHANNELS,
  CAMPAIGN_STATUSES,
  CustomFieldDef,
  CustomFieldModule,
  DEAL_STAGES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  PageLayout,
  PRODUCT_CATEGORIES,
} from '../types';
import { getStatusOptions } from './rules';

export type FieldKind = 'text' | 'number' | 'boolean' | 'select';

export interface ModuleFieldDef {
  /** System fields use their literal record key (e.g. 'status'); custom fields use their CustomFieldDef id. */
  key: string;
  label: string;
  kind: FieldKind;
  options?: string[];
  /** True for CustomFieldDef-backed entries — the layout designer and condition picker both need to know this to read/write the right place on a record (`record[key]` vs `record.customFields[key]`). */
  isCustom?: boolean;
}

/** Every module's built-in (non-custom) fields — the source of truth for both the rule-condition field picker and the Layout Designer's "system fields" palette. */
function systemFieldsFor(module: CustomFieldModule): ModuleFieldDef[] {
  switch (module) {
    case 'leads':
      return [
        { key: 'name', label: 'Name', kind: 'text' },
        { key: 'company', label: 'Company', kind: 'text' },
        { key: 'email', label: 'Email', kind: 'text' },
        { key: 'phone', label: 'Phone', kind: 'text' },
        { key: 'status', label: 'Status', kind: 'select', options: getStatusOptions('leads', 'status', LEAD_STATUSES) },
        { key: 'source', label: 'Source', kind: 'select', options: LEAD_SOURCES },
        { key: 'value', label: 'Value', kind: 'number' },
        { key: 'ownerId', label: 'Owner', kind: 'text' },
      ];
    case 'contacts':
      return [
        { key: 'name', label: 'Name', kind: 'text' },
        { key: 'email', label: 'Email', kind: 'text' },
        { key: 'phone', label: 'Phone', kind: 'text' },
        { key: 'title', label: 'Job title', kind: 'text' },
        { key: 'accountId', label: 'Account', kind: 'text' },
      ];
    case 'accounts':
      return [
        { key: 'name', label: 'Name', kind: 'text' },
        { key: 'industry', label: 'Industry', kind: 'text' },
        { key: 'employees', label: 'Employees', kind: 'number' },
        { key: 'revenue', label: 'Revenue', kind: 'number' },
        { key: 'website', label: 'Website', kind: 'text' },
        { key: 'phone', label: 'Phone', kind: 'text' },
        { key: 'ownerId', label: 'Owner', kind: 'text' },
      ];
    case 'deals':
      return [
        { key: 'name', label: 'Name', kind: 'text' },
        { key: 'accountId', label: 'Account', kind: 'text' },
        { key: 'amount', label: 'Amount', kind: 'number' },
        { key: 'stage', label: 'Stage', kind: 'select', options: getStatusOptions('deals', 'stage', DEAL_STAGES) },
        { key: 'probability', label: 'Win probability', kind: 'number' },
        { key: 'closeDate', label: 'Expected close', kind: 'text' },
        { key: 'ownerId', label: 'Owner', kind: 'text' },
        { key: 'campaignId', label: 'Campaign', kind: 'text' },
        { key: 'nextStep', label: 'Next step', kind: 'text' },
      ];
    case 'products':
      return [
        { key: 'name', label: 'Name', kind: 'text' },
        { key: 'sku', label: 'SKU', kind: 'text' },
        { key: 'category', label: 'Category', kind: 'select', options: PRODUCT_CATEGORIES },
        { key: 'price', label: 'Price', kind: 'number' },
        { key: 'description', label: 'Description', kind: 'text' },
        { key: 'active', label: 'Active', kind: 'boolean' },
      ];
    case 'tickets':
      return [
        { key: 'subject', label: 'Subject', kind: 'text' },
        { key: 'requester', label: 'Requester', kind: 'text' },
        { key: 'contactId', label: 'Contact', kind: 'text' },
        { key: 'accountId', label: 'Account', kind: 'text' },
        { key: 'channel', label: 'Channel', kind: 'select', options: getStatusOptions('tickets', 'channel', []) },
        { key: 'category', label: 'Category', kind: 'select', options: getStatusOptions('tickets', 'category', []) },
        { key: 'priority', label: 'Priority', kind: 'select', options: ['Low', 'Medium', 'High', 'Urgent'] },
        { key: 'ownerId', label: 'Owner', kind: 'text' },
        { key: 'description', label: 'Description', kind: 'text' },
      ];
    case 'campaigns':
      return [
        { key: 'name', label: 'Name', kind: 'text' },
        { key: 'channel', label: 'Channel', kind: 'select', options: getStatusOptions('campaigns', 'channel', CAMPAIGN_CHANNELS) },
        { key: 'budget', label: 'Budget', kind: 'number' },
        { key: 'status', label: 'Status', kind: 'select', options: getStatusOptions('campaigns', 'status', CAMPAIGN_STATUSES) },
        { key: 'startDate', label: 'Start date', kind: 'text' },
        { key: 'endDate', label: 'End date', kind: 'text' },
      ];
    case 'quotes':
      return [
        { key: 'quoteNumber', label: 'Quote #', kind: 'text' },
        { key: 'accountId', label: 'Account', kind: 'text' },
        { key: 'validUntil', label: 'Valid until', kind: 'text' },
      ];
    default: {
      // A module the bank made: its name, stage, owner and next step.
      const m = ownModule(module);
      return m ? ownCoreFields(m).filter((f) => f.key !== 'createdAt').map((f) => ({ key: f.key, label: f.label, ...(f.key === 'stage' ? { kind: 'select' as const, options: m.stages.map((s) => s.name) } : { kind: 'text' as const }) })) : [];
    }
  }
}

export function getSystemFields(module: CustomFieldModule): ModuleFieldDef[] {
  return systemFieldsFor(module);
}

export function getCustomFieldsAsModuleFields(module: CustomFieldModule): ModuleFieldDef[] {
  return getAllSync<CustomFieldDef>('customFieldDefs')
    .filter((d) => d.module === module)
    .map((d) => ({
      key: d.id,
      label: d.label,
      kind: d.type === 'dropdown' ? 'select' : d.type === 'checkbox' ? 'boolean' : d.type === 'number' ? 'number' : 'text',
      options: d.options,
      isCustom: true,
    }));
}

/** System fields followed by this module's custom fields — every field a record of this module actually has. */
export function getAllModuleFields(module: CustomFieldModule): ModuleFieldDef[] {
  return [...getSystemFields(module), ...getCustomFieldsAsModuleFields(module)];
}

/**
 * getAllModuleFields() plus a "Layout" option (maps to the record's own `layoutName`) — for
 * condition pickers only (Assignment Rule conditions, AutoFlow Decision/Gateway conditions).
 * Deliberately NOT folded into getAllModuleFields: Dedupe Rule's match-fields picker reuses that
 * registry too, and matching two records because they share the same Layout would just over-match
 * (most records share the default layout); AutoFlow's State-node field-picker reuses it as well,
 * and Layout isn't a fillable/visible form field there.
 */
export function getConditionFields(module: CustomFieldModule): ModuleFieldDef[] {
  const fields = getAllModuleFields(module);
  if (!isIn('layoutRule', module)) return fields;
  const layoutNames = getAllSync<PageLayout>('pageLayouts')
    .filter((l) => l.module === module)
    .map((l) => l.name);
  return [...fields, { key: 'layoutName', label: 'Layout', kind: 'select', options: layoutNames }];
}
