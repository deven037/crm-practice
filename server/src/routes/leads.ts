import { toBin } from '../recycleBin.js';
import { Router } from 'express';
import { store, newId } from '../db.js';
import { crudRouter } from './crud.js';
import { leadSchema, leadConvertSchema } from '../schemas/lead.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { notFound, conflict } from '../errors.js';
import { checkCustomFields, checkPicklistValue } from '../fieldChecks.js';
import { Account, Contact, Deal, Lead } from '../types.js';
import { autoNumbers } from '../middleware/recordGuard.js';
import { notify, recordLink } from '../notify.js';
import { recordSystemActivity } from './activities.js';
import { withStageHistory } from './deals.js';

function buildLead(body: any): Lead {
  return {
    id: body.id ?? newId('lead'),
    name: body.name,
    company: body.company ?? '',
    email: body.email,
    phone: body.phone ?? '',
    status: body.status ?? 'New',
    source: body.source ?? 'Web',
    ownerId: body.ownerId,
    value: body.value ?? 0,
    productId: body.productId ?? null,
    campaignId: body.campaignId ?? null,
    layoutName: body.layoutName ?? null,
    autoFlowId: body.autoFlowId && store.autoFlowProcesses.get(String(body.autoFlowId)) ? String(body.autoFlowId) : null,
    createdAt: new Date().toISOString(),
    customFields: body.customFields,
  };
}

export const leadsRouter: Router = crudRouter<Lead>({
  collection: store.leads,
  entityLabel: 'Lead',
  auditAction: 'lead',
  createSchema: leadSchema,
  buildCreate: (body) => buildLead(body),
  buildUpdate: (body, id) => {
    const existing = store.leads.get(id);
    // Layout is set once at creation and never editable afterward, mirrors Product's sku lock.
    return { ...buildLead(body), id, layoutName: existing?.layoutName ?? null, autoFlowId: existing?.autoFlowId ?? null, createdAt: existing?.createdAt ?? new Date().toISOString() };
  },
});

leadsRouter.delete('/:id', requireAuth, requireRole('admin', 'rep'), (req, res) => {
  const lead = store.leads.get(req.params.id);
  if (!lead) throw notFound('Lead');
  toBin('leads', lead, lead.name, req.user!.name);
  store.leads.remove(req.params.id);
  store.logAudit(req.user!.name, 'lead.delete', `Deleted lead ${lead.name}`);
  res.status(204).end();
});

leadsRouter.post(
  '/:id/convert',
  requireAuth,
  requireRole('admin', 'rep'),
  validateBody(leadConvertSchema),
  (req, res) => {
    const lead = store.leads.get(req.params.id);
    if (!lead) throw notFound('Lead');
    if (lead.status === 'Converted') throw conflict('already_converted', 'Lead is already converted.');

    const body = req.body as {
      accountMode: 'new' | 'existing' | 'none';
      existingAccountId?: string;
      accountName?: string;
      contactName: string;
      contactEmail: string;
      contactPhone: string;
      contactTitle: string;
      createDeal: boolean;
      dealName?: string;
      dealAmount?: number;
      dealStage?: Deal['stage'];
      dealCloseDate?: string;
      dealOwnerId?: string;
      dealProductId?: string | null;
      contactCustomFields?: Record<string, unknown>;
      accountCustomFields?: Record<string, unknown>;
      dealCustomFields?: Record<string, unknown>;
    };
    if (body.dealStage) checkPicklistValue('deals', 'stage', body.dealStage);
    const owner = body.dealOwnerId ?? lead.ownerId;
    if (body.createDeal && !store.users.get(owner)) throw notFound('Deal owner');
    const productId = body.dealProductId === undefined ? lead.productId ?? null : body.dealProductId;
    if (body.createDeal && productId && !store.products.get(productId)) throw notFound('Product');
    const now = new Date().toISOString();
    // The bank's custom fields hold here as on any New form: required ones filled, values that fit.
    // Checked before anything is made, so a refusal leaves no half-converted lead (re-test 2026-12-10).
    const contactCf = checkCustomFields('contacts', body.contactCustomFields, undefined, 'create');
    const accountCf = body.accountMode === 'new' ? checkCustomFields('accounts', body.accountCustomFields, undefined, 'create') : undefined;
    const dealCf = body.createDeal ? checkCustomFields('deals', body.dealCustomFields, undefined, 'create') : undefined;

    // A person with no business (a retail customer) needs no account.
    let account: Account | null = null;
    if (body.accountMode === 'existing') {
      if (!body.existingAccountId) throw conflict('account_needed', 'Pick the account to link.');
      const existing = store.accounts.get(body.existingAccountId);
      if (!existing) throw notFound('Account');
      account = existing;
    } else if (body.accountMode === 'new') {
      // Only what is known: industry, size and revenue stay empty for someone to fill in.
      const made = {
        id: newId('account'),
        name: body.accountName || lead.company || body.contactName,
        industry: '',
        employees: 0,
        revenue: 0,
        website: '',
        phone: body.contactPhone,
        ownerId: lead.ownerId,
        createdAt: now,
        customFields: accountCf,
      } as Account & Record<string, unknown>;
      autoNumbers('accounts', made);
      account = store.accounts.create(made);
    }

    const contact = {
      id: newId('contact'),
      name: body.contactName,
      email: body.contactEmail,
      phone: body.contactPhone,
      accountId: account?.id ?? null,
      title: body.contactTitle ?? '',
      tags: [],
      avatar: null,
      createdAt: now,
      customFields: contactCf,
    } as Contact & Record<string, unknown>;
    autoNumbers('contacts', contact);
    store.contacts.create(contact);

    let deal: Deal | undefined;
    if (body.createDeal) {
      const made = withStageHistory({
        id: newId('deal'),
        name: body.dealName || `${lead.name} Deal`,
        accountId: account?.id ?? null,
        amount: body.dealAmount ?? lead.value ?? 0,
        stage: body.dealStage ?? 'Qualification',
        closeDate: body.dealCloseDate ? new Date(body.dealCloseDate).toISOString() : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        probability: 20,
        ownerId: owner,
        campaignId: lead.campaignId ?? null,
        productId,
        nextStep: '',
        lostReason: '',
        createdAt: now,
        customFields: dealCf as Deal["customFields"],
      }, undefined, req) as Deal & Record<string, unknown>;
      autoNumbers('deals', made);
      deal = store.deals.create(made);
      if (owner !== req.user!.id) notify([owner], `${req.user!.name} converted ${lead.name} and gave you the deal ${deal.name}`, { link: recordLink('deals', deal.id), kind: 'assign', actorId: req.user!.id, actorName: req.user!.name, recordModule: 'deals', recordId: deal.id });
    }

    const updatedLead = store.leads.update(lead.id, {
      status: 'Converted',
      convertedContactId: contact.id,
      convertedAccountId: account?.id ?? null,
      convertedDealId: deal?.id ?? null,
      convertedAt: now,
    })!;
    const made = [`contact ${contact.name}`, account ? `account ${account.name}` : '', deal ? `deal ${deal.name}` : ''].filter(Boolean).join(', ');
    recordSystemActivity(req, 'Lead update', `${req.user!.name} converted the lead ${lead.name}: ${made}`, 'contacts', contact.id);
    store.logAudit(req.user!.name, 'lead.convert', `Converted lead ${lead.name} (${made})`);

    res.json({ lead: updatedLead, account, contact, deal });
  }
);
