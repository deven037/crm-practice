import { z } from 'zod';

const customFieldsSchema = z.record(z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string().max(200)).max(100)])).optional();

export const leadSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1, 'Name is required.'),
  company: z.string().default(''),
  email: z.string().email('Enter a valid email.'),
  phone: z.string().default(''),
  // Any value of the bank's lead status list (checked by recordGuard against Setup › Picklists).
  status: z.string().trim().min(1).max(60).default('New'),
  source: z.string().default('Web'),
  ownerId: z.string().min(1, 'Owner is required.'),
  value: z.number().nonnegative().default(0),
  productId: z.string().nullable().optional(),
  campaignId: z.string().nullable().optional(),
  layoutName: z.string().nullable().optional(),
  /** The AutoFlow process the lead was made through (fix batch 3, U8). */
  autoFlowId: z.string().max(120).nullable().optional(),
  customFields: customFieldsSchema,
});

/**
 * Convert a lead. The contact, account (or none, for a person with no business) and deal take over
 * what the lead knew: owner, campaign, interested product. The deal's stage, close date and owner
 * can be changed on the way.
 */
export const leadConvertSchema = z.object({
  accountMode: z.enum(['new', 'existing', 'none']),
  existingAccountId: z.string().optional(),
  accountName: z.string().optional(),
  contactName: z.string().min(1, 'Contact name is required.'),
  contactEmail: z.string().email('Enter a valid contact email.'),
  contactPhone: z.string().optional().default(''),
  contactTitle: z.string().trim().max(120).optional().default(''),
  createDeal: z.boolean().optional().default(false),
  dealName: z.string().optional(),
  dealAmount: z.number().optional(),
  dealStage: z.string().trim().min(1).max(60).optional(),
  dealCloseDate: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Enter a valid close date.').optional(),
  dealOwnerId: z.string().optional(),
  dealProductId: z.string().nullable().optional(),
  // Custom field values for what the conversion makes, checked like a normal create (re-test 2026-12-10).
  contactCustomFields: customFieldsSchema,
  accountCustomFields: customFieldsSchema,
  dealCustomFields: customFieldsSchema,
});
