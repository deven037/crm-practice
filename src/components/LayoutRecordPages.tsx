/**
 * Record pages drawn from a layout (Customise page layout, module 12c): the layout's published record
 * pages (Detail, History and any the admin added) as page buttons, their tabs, and on each tab the cards
 * the admin placed on a 12-column grid. A record page keeps its own header; it passes its rich sections
 * as `slots` by card kind (for example its stage path as 'stage'), and every other card is drawn here.
 * A layout with no published pages (2.x) shows the page's own body (`children`) as before.
 * With published pages the page's own body stays as the first page, Overview: it holds the record's
 * actions (stage, Won/Lost, Accept/Reject, replies) that no card can replace, so a layout adds pages
 * and never hides them.
 */
import { moduleOf, oneTitle } from '../modules';
import { CSSProperties, ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAllSync } from '../data/store';
import type { CustomFieldDef, CustomFieldModule, PageLayout, StatusCodeSet, User } from '../types';
import { cardName, LCard, LPage, rawValue } from '../pages/setup/layoutEditorLogic';
import { STAGE_FIELD, stagesOf } from '../pages/setup/setupLogic';
import { getAllModuleFields } from '../utils/moduleFields';
import { classNames, formatCurrency, formatDate } from '../utils';
import { bankStages } from '../pages/deals/dealBits';
import { customText, lookupLink } from './customFieldValue';
import { FieldHistory } from './FieldHistory';
import { useAuth } from '../auth/AuthContext';
import { ownModule, ownModules, ownPath } from '../ownModule';
import { LinkedOwn } from '../pages/own/LinkedOwn';
import { CardView } from '../pages/cards/CardView';
import { evaluate, isCardKind, liveCard } from '../pages/cards/cardLogic';
import { DocumentsCard } from '../pages/documents/DocumentsCard';
import { NotesCard } from '../pages/notes/NotesCard';
import { isNoteModule } from '../pages/notes/noteLogic';
import { isDocModule } from '../pages/documents/docLogic';

type Rec = Record<string, unknown> & { id: string };
/** The page's own body, shown as the first page when a layout adds record pages. */
const OWN_PAGE = '__own';
/** Slot renderers get the card so they can size or title themselves; return null to fall back to the drawn card. */
export type RecordSlots = Partial<Record<string, (card: LCard) => ReactNode>>;

const roleIdOf = (user: Pick<User, 'role' | 'roleId'> | null | undefined) => (user ? user.roleId ?? `role-${user.role}` : null);

/** The published record pages of a layout, with only the tabs this person's role may see (empty for a 2.x layout). */
export function recordPages(layout: PageLayout | undefined, user: Pick<User, 'role' | 'roleId'> | null | undefined): LPage[] {
  const pages = (layout as (PageLayout & { pages?: LPage[] | null }) | undefined)?.pages ?? [];
  const role = roleIdOf(user);
  return pages
    .filter((p) => p.kind === 'record')
    .map((p) => ({ ...p, tabs: p.tabs.filter((t) => !t.roles.length || !role || t.roles.includes(role)) }))
    .filter((p) => p.tabs.length);
}

/** The layout a record was made with: by name, else the module's default. */
export function layoutOf(module: CustomFieldModule, layoutName: string | null | undefined): PageLayout | undefined {
  const all = getAllSync<PageLayout>('pageLayouts').filter((l) => l.module === module);
  return all.find((l) => l.name === layoutName) ?? all.find((l) => l.isDefault) ?? all[0];
}

const MONEY_KEYS = ['amount', 'value', 'budget', 'price', 'spent', 'revenue'];
const LOOKUPS: Record<string, [string, string]> = {
  ownerId: ['users', 'name'], accountId: ['accounts', 'name'], contactId: ['contacts', 'name'], campaignId: ['campaigns', 'name'],
  dealId: ['deals', 'name'], productId: ['products', 'name'],
};

export interface FieldShape { key: string; label: string; type: string; customKey?: string; def?: CustomFieldDef }

const guessType = (key: string, kind?: string) =>
  MONEY_KEYS.includes(key) ? 'currency' : /date$|At$|Due$|Until$|^(start|end)$/i.test(key) ? 'date' : LOOKUPS[key] ? 'lookup' : kind === 'number' ? 'number' : kind === 'boolean' ? 'checkbox' : 'text';

/** A field the module list does not name (a core field the server knows): label made from its key. */
export function shapeFor(key: string): FieldShape {
  const words = key.replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return { key, label: words.charAt(0).toUpperCase() + words.slice(1), type: guessType(key) };
}

/** Every field of the module with what a record page needs to show it. */
export function fieldShapes(module: CustomFieldModule): FieldShape[] {
  const defs = getAllSync<CustomFieldDef>('customFieldDefs').filter((d) => d.module === module);
  const custom = new Set(defs.map((d) => d.id));
  const core = getAllModuleFields(module).filter((f) => !custom.has(f.key)).map((f) => ({ key: f.key, label: f.label, type: guessType(f.key, f.kind) }));
  return [...core, ...defs.map((d) => ({ key: d.id, label: d.label, type: String(d.type), customKey: d.key, def: d }))];
}

/** A field's value on a record, as text ('' when empty). */
export function valueText(record: Rec, f: FieldShape): string {
  const v = f.customKey ? (record.customFields as Record<string, unknown> | undefined)?.[f.customKey] : rawValue(record, f.key);
  if (f.def) return customText(f.def, v);
  if (v === undefined || v === null || v === '') return '';
  if (Array.isArray(v)) return v.map(String).join(', ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if ((f.type === 'currency') && typeof v === 'number') return formatCurrency(v);
  if (f.type === 'date' && typeof v === 'string') return formatDate(v);
  if (f.type === 'lookup' && typeof v === 'string' && LOOKUPS[f.key]) {
    const [coll] = LOOKUPS[f.key];
    return getAllSync<Rec>(coll).find((r) => r.id === v)?.name as string | undefined ?? v;
  }
  // A stored timestamp is never shown raw (fix batch 4, Q3: Valid until read 2027-01-08T14:16:59.531Z).
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return formatDate(v);
  return String(v);
}

interface Line { text: string; at?: string; by?: string; to?: string; sub?: string }

/** Records related to this one, for a related:<kind> card. */
export function relatedLines(module: CustomFieldModule, kind: string, record: Rec): Line[] {
  const all = (c: string) => getAllSync<Rec>(c);
  const id = record.id;
  const by = (c: string, field: string, value: unknown) => (value ? all(c).filter((r) => r[field] === value) : []);
  const named = (rows: Rec[], base: string, label = 'name', sub?: (r: Rec) => string) =>
    rows.map((r) => ({ text: String(r[label] ?? r.id), to: `${base}/${r.id}`, sub: sub?.(r) }));
  const linked = (c: string) => all(c).filter((r) => r.recordModule === module && r.recordId === id);
  switch (kind) {
    case 'contacts': return named(module === 'deals' ? by('contacts', 'accountId', record.accountId) : by('contacts', 'accountId', id), '/contacts', 'name', (r) => String(r.title ?? ''));
    case 'deals': return named(
      module === 'contacts' ? by('deals', 'accountId', record.accountId) : module === 'campaigns' ? by('deals', 'campaignId', id) : by('deals', 'accountId', id),
      '/deals', 'name', (r) => `${r.stage} · ${formatCurrency(Number(r.amount) || 0)}`);
    case 'quotes': return named(
      module === 'deals' ? by('quotes', 'dealId', id) : module === 'products' ? all('quotes').filter((q) => ((q.lineItems as Rec[] | undefined) ?? []).some((l) => l.productId === id)) : by('quotes', 'accountId', id),
      '/quotes', 'quoteNumber', (r) => String(r.status ?? ''));
    case 'tickets': return named(
      (module === 'contacts' ? by('tickets', 'contactId', id) : by('tickets', 'accountId', id)).filter((t) => module !== 'accounts' || !['Resolved', 'Closed'].includes(String(t.status))),
      '/tickets', 'subject', (r) => `${r.status} · ${r.priority}`);
    case 'leads': return named(module === 'products' ? by('leads', 'productId', id) : by('leads', 'campaignId', id), '/leads', 'name', (r) => String(r.status ?? ''));
    case 'tasks': return linked('tasks').map((t) => ({ text: String(t.title), sub: `${t.completed ? 'Done' : 'Due'} ${formatDate(String(t.dueDate))}` }));
    case 'activity': return linked('activities').map((a) => ({ text: String(a.text), at: String(a.when ?? ''), by: String(a.userName ?? '') }));
    case 'messages': return ((record.comments as Rec[] | undefined) ?? []).map((c) => ({ text: String(c.text ?? c.body ?? ''), at: String(c.at ?? c.createdAt ?? ''), by: String(c.author ?? c.by ?? '') }));
    case 'spend': return ((record.spendLog as Rec[] | undefined) ?? []).map((s) => ({ text: `${formatCurrency(Number(s.amount) || 0)}${s.note ? ` · ${s.note}` : ''}`, at: String(s.at), by: String(s.by ?? '') }));
    case 'lines': return ((record.lineItems as Rec[] | undefined) ?? []).map((l) => ({ text: String(l.name ?? l.description ?? l.productId ?? 'Line'), sub: `${l.quantity ?? 1} × ${formatCurrency(Number(l.unitPrice ?? l.price) || 0)}` }));
    case 'approval': {
      const a = record.approval as Rec | undefined;
      return a ? [{ text: String(a.status ?? 'Approval'), sub: String(a.reason ?? a.note ?? '') }] : [];
    }
    default: {
      // One of the bank's own modules that links here.
      const keys = getAllSync<CustomFieldDef>('customFieldDefs').filter((d) => String(d.module) === kind && d.type === 'lookup' && d.target === module).map((d) => d.key);
      return ownModule(kind) ? named(all(kind).filter((r) => keys.some((k) => (r.customFields as Rec | undefined)?.[k] === id)), ownPath(kind), 'name', (r) => String(r.stage ?? '')) : [];
    }
  }
}

/** What happened to the record, newest first: the history it keeps, else when it was made. */
export function historyOf(module: CustomFieldModule, record: Rec): Line[] {
  const stages = record.stageHistory as { stage: string; at: string; by?: string; note?: string; reason?: string }[] | undefined;
  if (stages?.length) return stages.map((e, i) => ({ text: i === 0 ? `Created in ${e.stage}` : `Moved to ${e.stage}${e.note || e.reason ? `: ${e.note || e.reason}` : ''}`, at: e.at, by: e.by })).reverse();
  const events = record.history as { text: string; at: string; by?: string }[] | undefined;
  if (events?.length) return [...events].reverse();
  const prices = record.priceHistory as { price: number; at: string; by?: string }[] | undefined;
  if (prices?.length) return prices.map((p) => ({ text: `Price ${formatCurrency(p.price)}`, at: p.at, by: p.by })).reverse();
  return record.createdAt ? [{ text: `${oneTitle(module)} created`, at: String(record.createdAt) }] : [];
}

function stageList(module: CustomFieldModule): string[] {
  if (module === 'deals') return bankStages().map((s) => s.name);
  return stagesOf(module, getAllSync<StatusCodeSet>('statusCodeSets'));
}

export function LayoutRecordPages({
  module, record, layout, user, slots = {}, children, testId, off = false, linked = true,
}: {
  module: CustomFieldModule;
  record: Rec;
  layout: PageLayout | undefined;
  user: Pick<User, 'role' | 'roleId'> | null | undefined;
  slots?: RecordSlots;
  /** The page's own body, shown when the layout has no published record pages. */
  children?: ReactNode;
  testId?: string;
  /** Lists of the bank's own modules that link here, after the page's own body. */
  linked?: boolean;
  /** Show the page's own body instead (for example while the record is being edited in place). */
  off?: boolean;
}) {
  const designed = recordPages(layout, user);
  const [pageId, setPageId] = useState('');
  const [tabId, setTabId] = useState('');
  const { user: me } = useAuth();
  const more = linked && !off && ownModules().length ? <LinkedOwn module={module} record={record} /> : null;
  if (!designed.length || off) return more ? <>{children}{more}</> : <>{children}</>;
  const hasOwn = children !== undefined && children !== null && children !== false;
  const pages: LPage[] = hasOwn ? [{ id: OWN_PAGE, name: 'Overview', kind: 'record', tabs: [{ id: OWN_PAGE, name: 'Overview', roles: [] }] }, ...designed] : designed;
  const page = pages.find((p) => p.id === pageId) ?? pages[0];
  const tab = page.tabs.find((t) => t.id === tabId) ?? page.tabs[0];
  const shapes = fieldShapes(module);
  // A layout names a custom field by its key, older ones by its id.
  const shape = (k: string) => shapes.find((f) => f.key === k) ?? shapes.find((f) => f.customKey === k) ?? shapeFor(k);

  const lines = (rows: Line[], empty: string) => rows.length ? (
    <ul className="lrp-lines">
      {rows.slice(0, 50).map((l, i) => (
        <li key={i}>
          <i aria-hidden="true" />
          <span className="lrp-l-t">{l.to ? <Link to={l.to} className="link">{l.text}</Link> : l.text}{l.sub ? <small>{l.sub}</small> : null}</span>
          {(l.at || l.by) && <span className="lrp-l-m">{[l.by, l.at ? formatDate(l.at) : ''].filter(Boolean).join(' · ')}</span>}
        </li>
      ))}
    </ul>
  ) : <p className="muted lrp-empty">{empty}</p>;

  const body = (c: LCard): ReactNode => {
    if (c.kind === 'details') {
      const keys = c.fields ?? [];
      return keys.length ? (
        <dl className="lrp-kv">
          {keys.map((k) => { const f = shape(k); const text = valueText(record, f); const base = moduleOf(LOOKUPS[k]?.[0])?.path;
            const v = f.customKey ? (record.customFields as Record<string, unknown> | undefined)?.[f.customKey] : rawValue(record, k);
            const to = f.def?.type === 'lookup' ? lookupLink(f.def, v) : base && typeof v === 'string' ? `${base}/${v}` : null;
            return <div key={k} data-testid={`record-field-${k}`}><dt>{f.label}</dt><dd>{text && to ? <Link className="link" to={to}>{text}</Link> : text || '—'}</dd></div>; })}
        </dl>
      ) : <p className="muted lrp-empty">No fields on this card.</p>;
    }
    if (c.kind === 'figures') {
      const nums = shapes.filter((f) => f.type === 'currency' || f.type === 'number' || f.type === 'formula' || f.type === 'rollup').filter((f) => valueText(record, f) !== '').slice(0, 4);
      return nums.length ? <div className="lrp-figs">{nums.map((f) => <div key={f.key}><span>{f.label}</span><b>{valueText(record, f)}</b></div>)}</div> : <p className="muted lrp-empty">No figures yet.</p>;
    }
    if (c.kind === 'stage') {
      const st = stageList(module);
      const cur = String(rawValue(record, STAGE_FIELD[module] ?? '') ?? '');
      const at = st.indexOf(cur);
      return st.length ? <ol className="lrp-path" aria-label="Stages">{st.map((x, i) => <li key={x} className={classNames(i < at && 'done', i === at && 'on')} aria-current={i === at ? 'step' : undefined}>{x}</li>)}</ol> : <p className="muted lrp-empty">{cur || 'No stages set up.'}</p>;
    }
    if (c.kind === 'next') {
      const text = String(rawValue(record, 'nextStep') ?? '');
      return <p className="lrp-next">{text || <span className="muted">No next step yet.</span>}</p>;
    }
    if (c.kind === 'history') return <FieldHistory module={module} record={record} older={historyOf(module, record)} />;
    if (c.kind.startsWith('related:')) return lines(relatedLines(module, c.kind.slice(8), record), 'Nothing here yet.');
    return null;
  };

  const cell = (c: LCard) => {
    const own = slots[c.kind]?.(c);
    const style = { ['--w' as string]: c.w, ['--h' as string]: c.h } as CSSProperties;
    if (isCardKind(c.kind)) {
      // A card made in Setup › Cards: worked out for this record and this person; it steps aside when it has nothing to show.
      const bc = liveCard(c.kind);
      const ctx = { record, module, me };
      const phone = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 760px)').matches;
      const r = bc ? evaluate(bc, ctx, { phone }) : null;
      if (!bc || !r || r.hidden !== undefined) return null;
      return <div key={c.id} className="lrp-cell lrp-own" style={style} data-card={c.kind}><CardView card={bc} ctx={ctx} phone={phone} result={r} testId={`record-card-${bc.id}`} /></div>;
    }
    if (own) return <div key={c.id} className="lrp-cell lrp-own" style={style} data-card={c.kind}>{own}</div>;
    // The Documents card: the record's real files (design/v3/documents.html).
    // The Notes card: the record's notes with @mentions (design/v3/mentions.html).
    if (c.kind === 'notes' && isNoteModule(module)) return <div key={c.id} className="lrp-cell lrp-own" style={style} data-card="notes"><NotesCard module={module} recordId={String(record.id)} recordName={String(record.name ?? record.quoteNumber ?? '')} /></div>;
    if (c.kind === 'files' && isDocModule(module)) return <div key={c.id} className="lrp-cell lrp-own" style={style} data-card="files"><DocumentsCard module={module} recordId={String(record.id)} /></div>;
    return (
      <section key={c.id} className="card lrp-cell lrp-card" style={style} data-card={c.kind} data-testid={`record-card-${c.kind}`} aria-label={cardName(module, c.kind)}>
        <h2 className="lrp-h">{cardName(module, c.kind)}</h2>
        {body(c)}
      </section>
    );
  };

  return (
    <div className="lrp" data-testid={testId ?? 'layout-record-pages'}>
      {(pages.length > 1 || page.tabs.length > 1) && (
        <div className="lrp-bar">
          {pages.length > 1 && (
            <div className="lrp-pages" role="tablist" aria-label="Pages">
              {pages.map((p) => (
                <button key={p.id} type="button" role="tab" aria-selected={p.id === page.id} className={classNames('lrp-pg', p.id === page.id && 'on')} data-testid={`record-page-${p.name}`} onClick={() => { setPageId(p.id); setTabId(''); }}>{p.name}</button>
              ))}
            </div>
          )}
          {page.tabs.length > 1 && (
            <div className="lrp-tabs" role="tablist" aria-label={`${page.name} tabs`}>
              {page.tabs.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={t.id === tab.id} className={classNames('lrp-tab', t.id === tab.id && 'on')} data-testid={`record-tab-${t.name}`} onClick={() => setTabId(t.id)}>{t.name}</button>
              ))}
            </div>
          )}
        </div>
      )}
      {page.id === OWN_PAGE ? <div className="lrp-own-page" data-testid="record-own-page">{children}{more}</div>
        : (tab.cards ?? []).length ? <div className="lrp-grid">{(tab.cards ?? []).map(cell)}</div> : <p className="muted lrp-empty">Nothing is on this tab yet.</p>}
    </div>
  );
}
