import { Link } from 'react-router-dom';
import { ArrowRight, Sparkles } from 'lucide-react';
import { Account, Contact, Deal, Lead } from '../../types';
import { getAllSync } from '../../data/store';
import { formatDate } from '../../utils';

/**
 * Links between a converted lead and what it became, both ways (finding L9).
 * On the lead: "Became" with the contact, account and deal. On those: "From lead".
 */
export function BecameBar({ lead }: { lead: Lead }) {
  if (lead.status !== 'Converted' || !(lead.convertedContactId || lead.convertedDealId || lead.convertedAccountId)) return null;
  const contact = getAllSync<Contact>('contacts').find((c) => c.id === lead.convertedContactId);
  const account = getAllSync<Account>('accounts').find((a) => a.id === lead.convertedAccountId);
  const deal = getAllSync<Deal>('deals').find((d) => d.id === lead.convertedDealId);
  const gone = (what: string) => <span className="muted">{what} (deleted)</span>;
  return (
    <div className="card convert-links" data-testid="lead-became">
      <span className="convert-links-eyebrow"><Sparkles size={14} /> Converted{lead.convertedAt ? ` ${formatDate(lead.convertedAt)}` : ''}. It became</span>
      <span className="convert-links-list">
        {lead.convertedContactId && (contact ? <Link to={`/contacts/${contact.id}`} data-testid="became-contact">Contact · {contact.name}</Link> : gone('Contact'))}
        {lead.convertedAccountId && (account ? <Link to={`/accounts/${account.id}`} data-testid="became-account">Account · {account.name}</Link> : gone('Account'))}
        {lead.convertedDealId && (deal ? <Link to={`/deals/${deal.id}`} data-testid="became-deal">Deal · {deal.name}</Link> : gone('Deal'))}
      </span>
      <span className="muted convert-links-note">The lead is kept as it was when converted and cannot be changed.</span>
    </div>
  );
}

const FIELD = { contacts: 'convertedContactId', accounts: 'convertedAccountId', deals: 'convertedDealId' } as const;

/** On a contact, account or deal made by converting a lead: a link back to that lead. */
export function FromLeadLink({ module, id }: { module: keyof typeof FIELD; id: string }) {
  const lead = getAllSync<Lead>('leads').find((l) => l[FIELD[module]] === id);
  if (!lead) return null;
  return (
    <Link className="from-lead" to={`/leads/${lead.id}`} data-testid="from-lead">
      From lead {lead.name} <ArrowRight size={13} />
    </Link>
  );
}
