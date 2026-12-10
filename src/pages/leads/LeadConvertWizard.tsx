import { ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Check, TrendingUp, User } from 'lucide-react';
import { Account, Contact, CustomFieldDef, Deal, DealStage, Lead, Product, User as Person } from '../../types';
import { CustomFieldsSection, CustomFieldValues } from '../../components/CustomFieldsSection';
import { isComputed } from '../../components/customFieldValue';
import { Modal } from '../../components/Modal';
import { SearchableSelect } from '../../components/Select';
import { classNames } from '../../utils';
import { apiFetch } from '../../data/apiFetch';
import { getAllSync, setCached } from '../../data/store';
import { money } from '../quotes/quoteLogic';
import { bankStages } from '../deals/dealBits';
import { StepOneErrors, validateStepOne } from './convertValidation';

export interface WizardState {
  lead: Lead;
  step: number;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  /** Job title for the new contact. */
  contactTitle?: string;
  /** 'none': a person with no business, so no account (finding L6). */
  accountMode: 'new' | 'existing' | 'none';
  accountName: string;
  existingAccountId: string;
  createDeal: boolean;
  dealName: string;
  dealAmount: number;
  dealStage: DealStage;
  /** yyyy-mm-dd; empty = 30 days from now. */
  dealCloseDate?: string;
  /** Defaults to the lead's owner. */
  dealOwnerId?: string;
  /** Defaults to the lead's interested product. */
  dealProductId?: string | null;
  /** Values for the bank's required custom fields on what the conversion makes (re-test 2026-12-10). */
  customFields?: Partial<Record<ConvertModule, CustomFieldValues>>;
  /** Set once the conversion is saved: the wizard then shows what was made. */
  done?: boolean;
  /** The records the server made, for the links on the closing screen. */
  made?: { contactId: string; accountId: string | null; dealId: string | null };
}

export const CONVERT_STEPS = ['Contact', 'Account', 'Deal', 'Review'];

export type ConvertModule = 'contacts' | 'accounts' | 'deals';
const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/** The bank's required custom fields for a record the conversion makes (worked-out fields fill themselves). */
export const requiredKeys = (module: ConvertModule): string[] =>
  getAllSync<CustomFieldDef>('customFieldDefs').filter((d) => d.module === module && d.required && !isComputed(d)).map((d) => d.key);

/** Which records a step makes, given the choices so far. */
export function modulesOfStep(wizard: WizardState, step: number): ConvertModule[] {
  if (step === 1) return ['contacts'];
  if (step === 2) return wizard.accountMode === 'new' ? ['accounts'] : [];
  if (step === 3) return wizard.createDeal ? ['deals'] : [];
  return [];
}

/** Required fields left empty on a step: key → message. */
export function missingOnStep(wizard: WizardState, step: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const module of modulesOfStep(wizard, step)) {
    const values = wizard.customFields?.[module] ?? {};
    for (const d of getAllSync<CustomFieldDef>('customFieldDefs')) {
      if (d.module === module && d.required && !isComputed(d) && blank(values[d.key])) out[`${module}.${d.key}`] = `${d.label} is required.`;
    }
  }
  return out;
}

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** The wizard as it opens for a lead: everything the lead knows is carried over (finding L7). */
export function newWizard(lead: Lead): WizardState {
  return {
    lead, step: 1, contactName: lead.name, contactEmail: lead.email, contactPhone: lead.phone, contactTitle: '',
    accountMode: lead.company ? 'new' : 'none', accountName: lead.company, existingAccountId: '',
    createDeal: false, dealName: `${lead.company || lead.name} New Business`, dealAmount: lead.value, dealStage: 'Qualification',
    dealCloseDate: inDays(30), dealOwnerId: lead.ownerId, dealProductId: lead.productId ?? null,
  };
}

/** What the conversion makes (or made), for the Review step and the closing screen. */
export function conversionSummary(wizard: WizardState, accounts: Pick<Account, 'id' | 'name'>[]) {
  const existing = accounts.find((a) => a.id === wizard.existingAccountId)?.name;
  const useExisting = wizard.accountMode === 'existing' && Boolean(wizard.existingAccountId);
  return {
    contact: wizard.contactName,
    account: wizard.accountMode === 'none' ? null : useExisting ? existing ?? 'Existing account' : wizard.accountName || wizard.lead.company,
    accountIsNew: wizard.accountMode === 'new',
    deal: wizard.createDeal ? { name: wizard.dealName, amount: wizard.dealAmount } : null,
  };
}

function cacheOne<T extends { id: string }>(key: string, row: T | null | undefined) {
  if (!row) return;
  const rows = getAllSync<T>(key).filter((r) => r.id !== row.id);
  setCached(key, [row, ...rows]);
}

/**
 * Converts on the server (one request makes the contact, account and deal and marks the lead),
 * then puts what it made into the screen's data, so links and names work at once (finding C2).
 */
export async function convertLead(wizard: WizardState): Promise<{ lead: Lead; contact: Contact; account: Account | null; deal: Deal | null }> {
  const made = await apiFetch<{ lead: Lead; contact: Contact; account: Account | null; deal?: Deal | null }>(`/leads/${wizard.lead.id}/convert`, {
    method: 'POST',
    body: JSON.stringify({
      accountMode: wizard.accountMode,
      existingAccountId: wizard.accountMode === 'existing' ? wizard.existingAccountId : undefined,
      accountName: wizard.accountName,
      contactName: wizard.contactName, contactEmail: wizard.contactEmail, contactPhone: wizard.contactPhone,
      contactTitle: wizard.contactTitle ?? '',
      contactCustomFields: wizard.customFields?.contacts,
      accountCustomFields: wizard.accountMode === 'new' ? wizard.customFields?.accounts : undefined,
      dealCustomFields: wizard.createDeal ? wizard.customFields?.deals : undefined,
      createDeal: wizard.createDeal,
      ...(wizard.createDeal ? {
        dealName: wizard.dealName, dealAmount: wizard.dealAmount, dealStage: wizard.dealStage,
        dealCloseDate: wizard.dealCloseDate ? new Date(`${wizard.dealCloseDate}T00:00:00`).toISOString() : undefined,
        dealOwnerId: wizard.dealOwnerId || undefined, dealProductId: wizard.dealProductId ?? null,
      } : {}),
    }),
  });
  cacheOne('leads', made.lead);
  cacheOne('contacts', made.contact);
  cacheOne('accounts', made.account);
  cacheOne('deals', made.deal);
  return { lead: made.lead, contact: made.contact, account: made.account ?? null, deal: made.deal ?? null };
}

interface Props {
  wizard: WizardState;
  setWizard: (w: WizardState | null) => void;
  accounts: Account[];
  onFinish: () => void;
  isFinishing: boolean;
  error?: string;
  /** Buttons for the closing screen, for example "Back to leads". */
  doneActions?: ReactNode;
}

function Summary({ wizard, accounts, made }: { wizard: WizardState; accounts: Account[]; made: boolean }) {
  const summary = conversionSummary(wizard, accounts);
  const link = (to: string | null | undefined, text: string, testId: string) =>
    made && to ? <Link to={to} data-testid={testId}>{text}</Link> : text;
  const ids = wizard.made;
  return (
    <div className="convert-made" data-testid="convert-summary">
      <div style={{ animationDelay: made ? '120ms' : '0ms' }}>
        <span><User size={14} /> Contact{wizard.contactTitle ? ` · ${wizard.contactTitle}` : ''}</span>
        <b>{link(ids && `/contacts/${ids.contactId}`, summary.contact, 'convert-link-contact')}</b>
      </div>
      <div style={{ animationDelay: made ? '240ms' : '80ms' }}>
        <span><Building2 size={14} /> Account{summary.account === null ? '' : ` · ${summary.accountIsNew ? 'new' : 'existing'}`}</span>
        <b>{summary.account === null ? 'No account: a person, not a business' : link(ids?.accountId && `/accounts/${ids.accountId}`, summary.account, 'convert-link-account')}</b>
      </div>
      {summary.deal && (
        <div style={{ animationDelay: made ? '360ms' : '160ms' }}>
          <span><TrendingUp size={14} /> Deal · {wizard.dealStage}{wizard.dealCloseDate ? ` · closes ${new Date(`${wizard.dealCloseDate}T00:00:00`).toLocaleDateString()}` : ''}</span>
          <b>{link(ids?.dealId && `/deals/${ids.dealId}`, `${summary.deal.name} · ${money(summary.deal.amount)}`, 'convert-link-deal')}</b>
        </div>
      )}
    </div>
  );
}

export function LeadConvertWizard({ wizard, setWizard, accounts, onFinish, isFinishing, error, doneActions }: Props) {
  const [stepOneErrors, setStepOneErrors] = useState<StepOneErrors>({});
  const last = CONVERT_STEPS.length;
  const users = getAllSync<Person>('users').filter((u) => u.active !== false && u.role !== 'viewer');
  const products = getAllSync<Product>('products');
  const stages = bankStages().filter((s) => s.kind === 'open');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const next = () => {
    const missing = missingOnStep(wizard, wizard.step);
    setFieldErrors(missing);
    if (Object.keys(missing).length === 0) setWizard({ ...wizard, step: wizard.step + 1 });
  };
  const continueFromStepOne = () => {
    const errors = validateStepOne(wizard.contactName, wizard.contactEmail);
    setStepOneErrors(errors);
    if (Object.keys(errors).length === 0) next();
  };
  // The bank's required fields for the record this step makes, with their errors.
  const askFor = (module: ConvertModule, what: string) => {
    const keys = requiredKeys(module);
    if (keys.length === 0) return null;
    const errors = Object.fromEntries(Object.entries(fieldErrors).filter(([k]) => k.startsWith(`${module}.`)).map(([k, v]) => [k.slice(module.length + 1), v]));
    return (
      <div className="convert-required" data-testid={`convert-required-${module}`}>
        <p className="muted convert-hint">Your bank needs these on every new {what}.</p>
        <div className="form-grid">
          <CustomFieldsSection bare module={module} target="form" mode="edit" includeIds={keys} errors={errors}
            values={wizard.customFields?.[module] ?? {}}
            onChange={(key, value) => setWizard({ ...wizard, customFields: { ...wizard.customFields, [module]: { ...(wizard.customFields?.[module] ?? {}), [key]: value } } })} />
        </div>
      </div>
    );
  };

  if (wizard.done) {
    return (
      <Modal title="Lead converted" onClose={() => setWizard(null)} wide>
        <div className="convert-wizard" data-testid="convert-done">
          <div className="convert-done-head">
            <span className="lead-okmark"><Check size={26} /></span>
            <h3>{wizard.lead.name} is now a customer record</h3>
            <p className="muted">The lead is kept, marked Converted, and links to what it became.</p>
          </div>
          <Summary wizard={wizard} accounts={accounts} made />
          <div className="modal-footer wizard-footer">{doneActions ?? <button className="btn btn-primary" onClick={() => setWizard(null)}>Close</button>}</div>
        </div>
      </Modal>
    );
  }

  const option = (mode: WizardState['accountMode'], title: string, hint: string) => (
    <label className={classNames('convert-option', wizard.accountMode === mode && 'chosen')}>
      <input type="radio" name="account-mode" checked={wizard.accountMode === mode} onChange={() => setWizard({ ...wizard, accountMode: mode })} />
      <b>{title}</b>
      <small>{hint}</small>
    </label>
  );

  return (
    <Modal title={`Convert lead — Step ${wizard.step} of ${last}`} onClose={() => setWizard(null)} wide>
      <div className="convert-wizard">
      {error && <div className="banner banner-error" role="alert">{error}</div>}
      <div className="wizard-steps convert-steps">
        {CONVERT_STEPS.map((label, i) => (
          <span key={label} className={classNames('wizard-step', wizard.step === i + 1 && 'active', wizard.step > i + 1 && 'done')} aria-current={wizard.step === i + 1 ? 'step' : undefined}>
            {label}
          </span>
        ))}
      </div>

      <div className="convert-body" key={wizard.step}>
      {wizard.step === 1 && (
        <>
          <p className="muted convert-hint">A contact is made from the lead. Check the details.</p>
          <div className="field">
            <label className="field-label" htmlFor="convert-contact-name">Contact name</label>
            <input id="convert-contact-name" className="input" value={wizard.contactName} aria-invalid={Boolean(stepOneErrors.contactName)} aria-describedby={stepOneErrors.contactName ? 'convert-contact-name-error' : undefined} onChange={(e) => setWizard({ ...wizard, contactName: e.target.value })} />
            {stepOneErrors.contactName && <div id="convert-contact-name-error" className="field-error" role="alert">{stepOneErrors.contactName}</div>}
          </div>
          <div className="field">
            <label className="field-label" htmlFor="convert-contact-email">Email</label>
            <input id="convert-contact-email" className="input" type="email" value={wizard.contactEmail} aria-invalid={Boolean(stepOneErrors.contactEmail)} aria-describedby={stepOneErrors.contactEmail ? 'convert-contact-email-error' : undefined} onChange={(e) => setWizard({ ...wizard, contactEmail: e.target.value })} />
            {stepOneErrors.contactEmail && <div id="convert-contact-email-error" className="field-error" role="alert">{stepOneErrors.contactEmail}</div>}
          </div>
          <div className="field">
            <label className="field-label" htmlFor="convert-contact-phone">Phone</label>
            <input id="convert-contact-phone" className="input" value={wizard.contactPhone} onChange={(e) => setWizard({ ...wizard, contactPhone: e.target.value })} />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="convert-contact-title">Job title</label>
            <input id="convert-contact-title" className="input" value={wizard.contactTitle ?? ''} placeholder="Optional" onChange={(e) => setWizard({ ...wizard, contactTitle: e.target.value })} />
          </div>
          {askFor('contacts', 'contact')}
        </>
      )}

      {wizard.step === 2 && (
        <>
          <div className="convert-choice convert-choice-3" role="radiogroup" aria-label="Account">
            {option('new', 'Create new account', wizard.accountName || wizard.lead.company || 'Named after the lead’s company')}
            {option('existing', 'Link existing account', 'Pick one you already have')}
            {option('none', 'No account', 'A person, not a business')}
          </div>
          {wizard.accountMode === 'new' && (
            <div className="field">
              <label className="field-label" htmlFor="convert-account-name">Account name</label>
              <input id="convert-account-name" className="input" value={wizard.accountName} onChange={(e) => setWizard({ ...wizard, accountName: e.target.value })} />
            </div>
          )}
          {wizard.accountMode === 'existing' && (
            <div className="field">
              <span className="field-label">Existing account</span>
              <SearchableSelect
                value={wizard.existingAccountId}
                options={accounts.map((a) => ({ value: a.id, label: a.name }))}
                onChange={(v) => setWizard({ ...wizard, existingAccountId: v })}
                placeholder="Search accounts…"
              />
            </div>
          )}
          {wizard.accountMode === 'none' && <p className="muted convert-hint">The contact is saved on its own. You can link an account later.</p>}
          {wizard.accountMode === 'new' && askFor('accounts', 'account')}
        </>
      )}

      {wizard.step === 3 && (
        <>
          <label className={classNames('convert-option convert-deal', wizard.createDeal && 'chosen')}>
            <input
              type="checkbox"
              checked={wizard.createDeal}
              onChange={(e) => setWizard({ ...wizard, createDeal: e.target.checked })}
            />
            <b>Also create a deal for this conversion</b>
            <small>Track it as business in progress. The lead’s product, campaign and owner go with it.</small>
          </label>
          {wizard.createDeal && (
            <div className="form-grid convert-deal-grid">
              <div className="field">
                <label className="field-label" htmlFor="convert-deal-name">Deal name</label>
                <input id="convert-deal-name" className="input" value={wizard.dealName} onChange={(e) => setWizard({ ...wizard, dealName: e.target.value })} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="convert-deal-amount">Amount</label>
                <input
                  id="convert-deal-amount"
                  className="input"
                  type="number"
                  min={0}
                  value={wizard.dealAmount}
                  onChange={(e) => setWizard({ ...wizard, dealAmount: Number(e.target.value) })}
                />
              </div>
              <div className="field">
                <span className="field-label">Stage</span>
                <SearchableSelect
                  testId="convert-deal-stage"
                  value={wizard.dealStage}
                  options={stages.map((s) => ({ value: s.name, label: s.name }))}
                  onChange={(v) => setWizard({ ...wizard, dealStage: v })}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="convert-deal-close">Close date</label>
                <input id="convert-deal-close" className="input" type="date" value={wizard.dealCloseDate ?? ''} onChange={(e) => setWizard({ ...wizard, dealCloseDate: e.target.value })} />
              </div>
              <div className="field">
                <span className="field-label">Owner</span>
                <SearchableSelect
                  testId="convert-deal-owner"
                  value={wizard.dealOwnerId ?? wizard.lead.ownerId}
                  options={users.map((u) => ({ value: u.id, label: u.name }))}
                  onChange={(v) => setWizard({ ...wizard, dealOwnerId: v })}
                />
              </div>
              <div className="field">
                <span className="field-label">Product</span>
                <SearchableSelect
                  testId="convert-deal-product"
                  value={wizard.dealProductId ?? ''}
                  options={[{ value: '', label: 'No product' }, ...products.map((p) => ({ value: p.id, label: p.name }))]}
                  onChange={(v) => setWizard({ ...wizard, dealProductId: v || null })}
                />
              </div>
            </div>
          )}
          {wizard.createDeal && askFor('deals', 'deal')}
        </>
      )}

      {wizard.step === last && (
        <>
          <p className="muted convert-hint">This is what will be made. Nothing is saved until you finish.</p>
          <Summary wizard={wizard} accounts={accounts} made={false} />
        </>
      )}
      </div>

      <div className="modal-footer wizard-footer">
        {wizard.step > 1 && (
          <button className="btn" onClick={() => setWizard({ ...wizard, step: wizard.step - 1 })}>
            ‹ Back
          </button>
        )}
        {wizard.step < last ? (
          <button
            className="btn btn-primary"
            disabled={wizard.step === 2 && wizard.accountMode === 'existing' && !wizard.existingAccountId}
            onClick={wizard.step === 1 ? continueFromStepOne : next}
          >
            Next ›
          </button>
        ) : (
          <button className="btn btn-primary" data-testid="wizard-finish" disabled={isFinishing} onClick={onFinish}>
            {isFinishing ? 'Converting…' : 'Finish conversion'}
          </button>
        )}
      </div>
      </div>
    </Modal>
  );
}
