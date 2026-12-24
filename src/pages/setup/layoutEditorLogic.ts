/**
 * Customise page layout, the page editor (design/v3/page-layout.html): the page model and every change
 * the editor makes to it, as pure functions (each returns new pages; the input is never changed).
 * Shapes match the server's LayoutPage (server/src/types.ts) and its checks (server/src/layoutModel.ts).
 */
import { ALWAYS_NEEDED, isOwnKey } from '../../modules';
import { ownModules } from '../../ownModule';
import { getAllSync } from '../../data/store';
import type { CustomFieldDef, CustomFieldModule, FieldAccess } from '../../types';
import { newSetupId, STAGE_FIELD } from './setupLogic';
import { isCardKind, liveCard, liveCards, TYPES } from '../cards/cardLogic';
import { bankLocale, bankMoney } from '../../bankFormat';

export interface LField { key: string; required?: boolean; readOnly?: boolean; help?: string; showWhen?: { field: string; values: string[] } | null }
export interface LSection { id: string; title: string; columns: 1 | 2 | 3; fields: LField[] }
export interface LCard { id: string; kind: string; w: number; h: number; fields?: string[] }
export interface LTab { id: string; name: string; roles: string[]; sections?: LSection[]; cards?: LCard[] }
export interface LPage { id: string; name: string; kind: 'form' | 'record'; tabs: LTab[] }

/** Pages every layout keeps (the server refuses a layout without them). */
export const FIXED_PAGES = ['New/Edit', 'Detail'];
export const CARD_W = { min: 3, max: 12 };
export const CARD_H = { min: 2, max: 12 };

/** Fields a record cannot be saved without, beyond those marked required in Setup. */
export const ALWAYS_REQUIRED = ALWAYS_NEEDED;
/** Kinds the CRM works out itself: never typed in, so read-only everywhere. */
const COMPUTED = ['formula', 'rollup', 'auto'];
const SYSTEM_READ_ONLY = ['createdAt', 'quoteNumber'];

export interface FieldInfo {
  key: string; label: string; type: string; core: boolean;
  /** Every record needs it (Setup or the CRM itself). */
  required: boolean;
  /** Worked out by the CRM. */
  readOnly: boolean;
  access: Record<string, FieldAccess>;
}

/** The module's fields as the editor needs them, from GET /setup/fields/:module. */
export function fieldInfos(
  module: CustomFieldModule,
  rows: { key: string; label: string; type: string; core: boolean; def: { required?: boolean; access?: Record<string, FieldAccess> } | null }[]
): FieldInfo[] {
  return rows.map((r) => ({
    key: r.key, label: r.label, type: r.type, core: r.core,
    required: ALWAYS_REQUIRED[module].includes(r.key) || !!r.def?.required,
    readOnly: COMPUTED.includes(r.type) || SYSTEM_READ_ONLY.includes(r.key),
    access: r.def?.access ?? {},
  }));
}

/* ---------- the card library (the same idea in every module) ---------- */

export interface CardKind { kind: string; name: string; icon: string; text: string; fields?: boolean; many?: boolean; /** Made in Setup › Cards. */ bank?: boolean }
const RELATED: Partial<Record<CustomFieldModule, [string, string][]>> = {
  leads: [['activity', 'Activity'], ['tasks', 'Tasks']],
  contacts: [['deals', 'Deals'], ['tickets', 'Tickets'], ['activity', 'Activity']],
  accounts: [['contacts', 'People'], ['deals', 'Deals'], ['quotes', 'Quotes'], ['tickets', 'Open tickets']],
  deals: [['contacts', 'People'], ['quotes', 'Quotes'], ['activity', 'Activity'], ['tasks', 'Tasks']],
  tickets: [['messages', 'Conversation'], ['activity', 'Activity']],
  products: [['quotes', 'On quotes'], ['leads', 'Leads']],
  campaigns: [['leads', 'Leads'], ['deals', 'Deals'], ['spend', 'Spend log']],
  quotes: [['lines', 'Lines'], ['approval', 'Approval']],
};

/** What a record of this module can list: its usual lists, tasks and activity for the bank's own modules, and its own modules that link here. */
function relatedOf(module: CustomFieldModule): [string, string][] {
  const linked = ownModules().filter((m) => getAllSync<CustomFieldDef>('customFieldDefs').some((d) => d.module === (m.id as CustomFieldModule) && d.type === 'lookup' && d.target === module));
  return [...(RELATED[module] ?? (isOwnKey(module) ? [['tasks', 'Tasks'], ['activity', 'Activity']] as [string, string][] : [])), ...linked.map((m): [string, string] => [m.id, m.name])];
}

export function cardLibrary(module: CustomFieldModule): CardKind[] {
  return [
    { kind: 'details', name: 'Details', icon: 'list', text: 'Fields you pick, as label and value', fields: true, many: true },
    { kind: 'figures', name: 'Figures', icon: 'chart', text: 'The record’s amounts and numbers, large' },
    ...(STAGE_FIELD[module] ? [{ kind: 'stage', name: 'Stage path', icon: 'path', text: 'Where the record is in its stages' }] : []),
    { kind: 'next', name: 'Next step', icon: 'arrow', text: 'What happens next and who does it' },
    ...relatedOf(module).map(([k, n]) => ({ kind: `related:${k}`, name: n, icon: 'link', text: `The record’s ${n.toLowerCase()}` })),
    { kind: 'notes', name: 'Notes', icon: 'note', text: 'Notes people write on the record' },
    { kind: 'files', name: 'Documents', icon: 'file', text: 'Files attached to the record' },
    { kind: 'history', name: 'History', icon: 'history', text: 'Every change, newest first' },
    // Cards the bank made in Setup › Cards for this module, once published.
    ...liveCards().filter((c) => c.place === 'record' && c.module === module).map((c) => ({ kind: c.kind, name: c.name, icon: c.icon, text: c.description || TYPES[c.type].text, bank: true })),
  ];
}
export const cardName = (module: CustomFieldModule, kind: string) =>
  cardLibrary(module).find((c) => c.kind === kind)?.name ?? (isCardKind(kind) ? 'Deleted card' : kind.replace(/^related:/, ''));

/* ---------- reading the model ---------- */

export const clonePages = (p: LPage[]): LPage[] => JSON.parse(JSON.stringify(p)) as LPage[];
const pageById = (pages: LPage[], id: string) => pages.find((p) => p.id === id);

/** Field keys on a page: in form sections, or listed by its cards. */
export function placedKeys(page: LPage | undefined): Set<string> {
  if (!page) return new Set();
  return new Set(page.tabs.flatMap((t) => [...(t.sections ?? []).flatMap((s) => s.fields.map((f) => f.key)), ...(t.cards ?? []).flatMap((c) => c.fields ?? [])]));
}

export function findField(page: LPage | undefined, key: string): { tab: LTab; section: LSection; field: LField } | null {
  for (const tab of page?.tabs ?? []) for (const section of tab.sections ?? []) {
    const field = section.fields.find((f) => f.key === key);
    if (field) return { tab, section, field };
  }
  return null;
}

export function findCard(page: LPage | undefined, id: string): { tab: LTab; card: LCard } | null {
  for (const tab of page?.tabs ?? []) {
    const card = (tab.cards ?? []).find((c) => c.id === id);
    if (card) return { tab, card };
  }
  return null;
}

/** Whether a tab shows for a role (empty roles = everyone; no role = "Everyone" preview). */
export const tabSeenBy = (tab: LTab, roleId: string | null) => !roleId || !tab.roles.length || tab.roles.includes(roleId);

/** A record's value for a field (core field, or a custom field kept in customFields). */
export function rawValue(record: Record<string, unknown> | undefined, key: string): unknown {
  if (!record) return undefined;
  if (key in record) return record[key];
  return (record.customFields as Record<string, unknown> | undefined)?.[key];
}

/** Whether a "show only when" condition holds for the sample record. */
export function conditionMet(field: LField, record: Record<string, unknown> | undefined): boolean {
  if (!field.showWhen) return true;
  const v = rawValue(record, field.showWhen.field);
  const have = Array.isArray(v) ? v.map(String) : v === undefined || v === null || v === '' ? [] : [String(v)];
  // No value picked (fix batch 4, Y5): the field shows once the other one has any value.
  if (!field.showWhen.values.length) return have.length > 0;
  return have.some((x) => field.showWhen!.values.includes(x));
}

/** The values a "show only when" can pick for a field: the bank's picklist where there is one, else what records hold. */
export function valueOptions(key: string, records: Record<string, unknown>[], picklist: string[] = []): string[] {
  const seen = new Set<string>(picklist);
  for (const r of records) {
    const v = rawValue(r, key);
    for (const x of Array.isArray(v) ? v : [v]) if (x !== undefined && x !== null && x !== '' && typeof x !== 'object') seen.add(String(x));
    if (seen.size >= 40) break;
  }
  return [...seen];
}

/* ---------- changes (each returns new pages) ---------- */

type Edit = (pages: LPage[]) => void;
function change(pages: LPage[], edit: Edit): LPage[] {
  const next = clonePages(pages);
  edit(next);
  return next;
}

/** Puts a field into a form section, before another field or at the end; it leaves wherever it was on that page. */
export function placeField(pages: LPage[], pageId: string, key: string, sectionId: string, beforeKey: string | null = null): LPage[] {
  return change(pages, (ps) => {
    const page = pageById(ps, pageId);
    if (!page) return;
    let moving: LField = { key };
    for (const t of page.tabs) for (const s of t.sections ?? []) {
      const i = s.fields.findIndex((f) => f.key === key);
      if (i >= 0) [moving] = s.fields.splice(i, 1);
    }
    const sec = page.tabs.flatMap((t) => t.sections ?? []).find((s) => s.id === sectionId);
    if (!sec) return;
    const at = beforeKey ? sec.fields.findIndex((f) => f.key === beforeKey) : -1;
    sec.fields.splice(at < 0 ? sec.fields.length : at, 0, moving);
  });
}

/** Puts a field on a Details card (the one given, else the tab's first, else a new one); it leaves other cards on that page. */
export function placeFieldOnCard(pages: LPage[], pageId: string, tabId: string, key: string, cardId: string | null = null): { pages: LPage[]; cardId: string } {
  let target = '';
  const next = change(pages, (ps) => {
    const page = pageById(ps, pageId);
    const tab = page?.tabs.find((t) => t.id === tabId);
    if (!page || !tab) return;
    for (const t of page.tabs) for (const c of t.cards ?? []) if (c.fields) c.fields = c.fields.filter((k) => k !== key);
    tab.cards ??= [];
    let card = tab.cards.find((c) => c.id === cardId && c.kind === 'details') ?? tab.cards.find((c) => c.kind === 'details');
    if (!card) {
      card = { id: newSetupId('card'), kind: 'details', w: 12, h: 3, fields: [] };
      tab.cards.push(card);
    }
    card.fields = [...(card.fields ?? []), key];
    target = card.id;
  });
  return { pages: next, cardId: target };
}

/** Takes a field off a page (form sections and cards). */
export function removeField(pages: LPage[], pageId: string, key: string): LPage[] {
  return change(pages, (ps) => {
    for (const t of pageById(ps, pageId)?.tabs ?? []) {
      for (const s of t.sections ?? []) s.fields = s.fields.filter((f) => f.key !== key);
      for (const c of t.cards ?? []) if (c.fields) c.fields = c.fields.filter((k) => k !== key);
    }
  });
}

/** Changes how a field behaves on this layout's form (required here, read-only here, help, show only when). */
export function setFieldSetting(pages: LPage[], pageId: string, key: string, patch: Partial<Omit<LField, 'key'>>): LPage[] {
  return change(pages, (ps) => {
    const hit = findField(pageById(ps, pageId), key);
    if (!hit) return;
    Object.assign(hit.field, patch);
    for (const k of Object.keys(patch) as (keyof LField)[]) {
      const v = hit.field[k];
      if (v === false || v === '' || v === null || v === undefined) delete hit.field[k];
    }
  });
}

export function addCard(pages: LPage[], pageId: string, tabId: string, kind: string, beforeId: string | null = null): { pages: LPage[]; cardId: string } {
  const card: LCard = { id: newSetupId('card'), kind, w: isCardKind(kind) ? liveCard(kind)?.size ?? 6 : kind === 'details' || kind === 'stage' || kind === 'history' ? 12 : 6, h: kind === 'stage' ? 2 : 3, ...(kind === 'details' ? { fields: [] } : {}) };
  const next = change(pages, (ps) => {
    const tab = pageById(ps, pageId)?.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    tab.cards ??= [];
    const at = beforeId ? tab.cards.findIndex((c) => c.id === beforeId) : -1;
    tab.cards.splice(at < 0 ? tab.cards.length : at, 0, card);
  });
  return { pages: next, cardId: card.id };
}

/** Moves a card to a tab of the same page, before another card or at the end. */
export function moveCard(pages: LPage[], pageId: string, cardId: string, toTabId: string, beforeId: string | null = null): LPage[] {
  if (cardId === beforeId) return pages;
  return change(pages, (ps) => {
    const page = pageById(ps, pageId);
    if (!page) return;
    let moving: LCard | undefined;
    for (const t of page.tabs) {
      const i = (t.cards ?? []).findIndex((c) => c.id === cardId);
      if (i >= 0) [moving] = t.cards!.splice(i, 1);
    }
    const tab = page.tabs.find((t) => t.id === toTabId);
    if (!moving || !tab) return;
    tab.cards ??= [];
    const at = beforeId ? tab.cards.findIndex((c) => c.id === beforeId) : -1;
    tab.cards.splice(at < 0 ? tab.cards.length : at, 0, moving);
  });
}

export const clampW = (w: number) => Math.max(CARD_W.min, Math.min(CARD_W.max, Math.round(w)));
export const clampH = (h: number) => Math.max(CARD_H.min, Math.min(CARD_H.max, Math.round(h)));

export function resizeCard(pages: LPage[], pageId: string, cardId: string, w: number, h: number): LPage[] {
  return change(pages, (ps) => {
    const hit = findCard(pageById(ps, pageId), cardId);
    if (hit) { hit.card.w = clampW(w); hit.card.h = clampH(h); }
  });
}

export function removeCard(pages: LPage[], pageId: string, cardId: string): LPage[] {
  return change(pages, (ps) => { for (const t of pageById(ps, pageId)?.tabs ?? []) if (t.cards) t.cards = t.cards.filter((c) => c.id !== cardId); });
}

export function addTab(pages: LPage[], pageId: string, name: string): { pages: LPage[]; tabId: string } {
  const id = newSetupId('ptab');
  const next = change(pages, (ps) => {
    const page = pageById(ps, pageId);
    if (!page) return;
    page.tabs.push(page.kind === 'form'
      ? { id, name, roles: [], sections: [{ id: newSetupId('sec'), title: 'Details', columns: 2, fields: [] }] }
      : { id, name, roles: [], cards: [] });
  });
  return { pages: next, tabId: id };
}

export function setTab(pages: LPage[], pageId: string, tabId: string, patch: Partial<Pick<LTab, 'name' | 'roles'>>): LPage[] {
  return change(pages, (ps) => { const t = pageById(ps, pageId)?.tabs.find((x) => x.id === tabId); if (t) Object.assign(t, patch); });
}

/** A page keeps at least one tab. */
export function removeTab(pages: LPage[], pageId: string, tabId: string): LPage[] {
  return change(pages, (ps) => { const p = pageById(ps, pageId); if (p && p.tabs.length > 1) p.tabs = p.tabs.filter((t) => t.id !== tabId); });
}

export function moveTab(pages: LPage[], pageId: string, tabId: string, toIndex: number): LPage[] {
  return change(pages, (ps) => {
    const p = pageById(ps, pageId);
    if (!p) return;
    const i = p.tabs.findIndex((t) => t.id === tabId);
    if (i < 0) return;
    const [t] = p.tabs.splice(i, 1);
    p.tabs.splice(Math.max(0, Math.min(p.tabs.length, toIndex)), 0, t);
  });
}

/** Fields and cards a tab holds (to warn before deleting it). */
export const tabCount = (t: LTab) => (t.sections ?? []).reduce((n, s) => n + s.fields.length, 0) + (t.cards ?? []).length;

export function addSection(pages: LPage[], pageId: string, tabId: string): { pages: LPage[]; sectionId: string } {
  const id = newSetupId('sec');
  const next = change(pages, (ps) => {
    const t = pageById(ps, pageId)?.tabs.find((x) => x.id === tabId);
    if (t) (t.sections ??= []).push({ id, title: 'New section', columns: 2, fields: [] });
  });
  return { pages: next, sectionId: id };
}

export function setSection(pages: LPage[], pageId: string, sectionId: string, patch: Partial<Pick<LSection, 'title' | 'columns'>>): LPage[] {
  return change(pages, (ps) => {
    const s = pageById(ps, pageId)?.tabs.flatMap((t) => t.sections ?? []).find((x) => x.id === sectionId);
    if (s) Object.assign(s, patch);
  });
}

/** Its fields go back to the list (they are off the page). */
export function removeSection(pages: LPage[], pageId: string, sectionId: string): LPage[] {
  return change(pages, (ps) => { for (const t of pageById(ps, pageId)?.tabs ?? []) if (t.sections) t.sections = t.sections.filter((s) => s.id !== sectionId); });
}

/** A new page is a record page with one empty tab. Names are unique (case ignored); returns null when taken. */
export function addPage(pages: LPage[], name: string): { pages: LPage[]; pageId: string } | null {
  const n = name.trim();
  if (!n || pages.some((p) => p.name.toLowerCase() === n.toLowerCase())) return null;
  const id = newSetupId('page');
  return { pages: [...clonePages(pages), { id, name: n.slice(0, 60), kind: 'record', tabs: [{ id: newSetupId('ptab'), name: 'Main', roles: [], cards: [] }] }], pageId: id };
}

export function removePage(pages: LPage[], pageId: string): LPage[] {
  const p = pageById(pages, pageId);
  if (!p || p.kind === 'form' || FIXED_PAGES.includes(p.name)) return pages;
  return clonePages(pages).filter((x) => x.id !== pageId);
}

/* ---------- compare with published ---------- */

export interface Comparison {
  /** Short lines for the publish dialog. */
  changes: string[];
  newFields: Map<string, Set<string>>;
  cards: Map<string, 'new' | 'changed'>;
  takenOff: Map<string, string[]>;
}

const cardSig = (c: LCard) => JSON.stringify([c.w, c.h, c.fields ?? []]);
const fieldSig = (f: LField) => JSON.stringify([f.required ?? false, f.readOnly ?? false, f.help ?? '', f.showWhen ?? null]);

/** What the draft changes compared with what is live (null = nothing published yet: everything is new). */
export function compare(draft: LPage[], published: LPage[] | null | undefined, label: (k: string) => string, cardLabel: (k: string) => string): Comparison {
  const out: Comparison = { changes: [], newFields: new Map(), cards: new Map(), takenOff: new Map() };
  const pub = published ?? [];
  for (const p of draft) {
    const old = pub.find((x) => x.id === p.id);
    if (!old) { out.changes.push(`New page ${p.name}`); }
    const now = placedKeys(p), was = placedKeys(old);
    out.newFields.set(p.id, new Set([...now].filter((k) => !was.has(k))));
    const gone = [...was].filter((k) => !now.has(k));
    out.takenOff.set(p.id, gone.map(label));
    if (old) {
      for (const k of now) if (!was.has(k)) out.changes.push(`${label(k)} added to ${p.name}`);
      for (const k of gone) out.changes.push(`${label(k)} taken off ${p.name}`);
      const oldTabs = new Map(old.tabs.map((t) => [t.id, t]));
      for (const t of p.tabs) {
        const o = oldTabs.get(t.id);
        if (!o) out.changes.push(`New tab ${t.name} on ${p.name}`);
        else {
          if (o.name !== t.name) out.changes.push(`Tab ${o.name} renamed ${t.name}`);
          if (JSON.stringify(o.roles) !== JSON.stringify(t.roles)) out.changes.push(`Who sees ${t.name} changed`);
        }
      }
      for (const t of old.tabs) if (!p.tabs.some((x) => x.id === t.id)) out.changes.push(`Tab ${t.name} deleted from ${p.name}`);
      const kept = p.tabs.filter((t) => oldTabs.has(t.id)).map((t) => t.id);
      if (kept.join() !== old.tabs.filter((t) => kept.includes(t.id)).map((t) => t.id).join()) out.changes.push(`Tabs reordered on ${p.name}`);
      const oldFields = new Map(old.tabs.flatMap((t) => (t.sections ?? []).flatMap((s) => s.fields.map((f) => [f.key, f] as const))));
      for (const t of p.tabs) for (const s of t.sections ?? []) for (const f of s.fields) {
        const o = oldFields.get(f.key);
        if (o && fieldSig(o) !== fieldSig(f)) out.changes.push(`${label(f.key)} settings changed`);
      }
      const oldSecs = new Map(old.tabs.flatMap((t) => (t.sections ?? []).map((s) => [s.id, s] as const)));
      for (const t of p.tabs) for (const s of t.sections ?? []) {
        const o = oldSecs.get(s.id);
        if (!o) out.changes.push(`New section ${s.title || 'untitled'} on ${p.name}`);
        else if (o.title !== s.title || o.columns !== s.columns) out.changes.push(`Section ${s.title || 'untitled'} changed`);
      }
    }
    const oldCards = new Map((old?.tabs ?? []).flatMap((t) => (t.cards ?? []).map((c) => [c.id, c] as const)));
    for (const t of p.tabs) for (const c of t.cards ?? []) {
      const o = oldCards.get(c.id);
      if (!o) { out.cards.set(c.id, 'new'); if (old) out.changes.push(`${cardLabel(c.kind)} card added to ${p.name}`); }
      else if (cardSig(o) !== cardSig(c)) { out.cards.set(c.id, 'changed'); out.changes.push(`${cardLabel(c.kind)} card on ${p.name} changed`); }
    }
    if (old) for (const [id, c] of oldCards) if (!p.tabs.some((t) => (t.cards ?? []).some((x) => x.id === id))) out.changes.push(`${cardLabel(c.kind)} card taken off ${p.name}`);
  }
  for (const p of pub) if (!draft.some((x) => x.id === p.id)) out.changes.push(`Page ${p.name} deleted`);
  return out;
}

/* ---------- sample values ---------- */


/** A field's value on the sample record, as text. Lookups are named by the resolver. */
export function sampleText(record: Record<string, unknown> | undefined, field: Pick<FieldInfo, 'key' | 'type'>, name: (key: string, id: string) => string | null): string {
  const v = rawValue(record, field.key);
  if (v === undefined || v === null || v === '') return '';
  if (Array.isArray(v)) return v.map(String).join(', ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (field.type === 'currency' && typeof v === 'number') return bankMoney(v);
  if (field.type === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString(bankLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
  }
  if (field.type === 'lookup' && typeof v === 'string') return name(field.key, v) ?? v;
  return String(v);
}

/** Masks a value the way a masked field shows to a role that may not read it. */
export const masked = (v: string) => (v ? `${'•'.repeat(Math.max(4, Math.min(10, v.length - 2)))}${v.slice(-2)}` : '');
