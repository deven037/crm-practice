/**
 * Customise page layout, the page editor (design/v3/page-layout.html, module 12c part 2).
 * Opened from a layout card. Pages are tabs across the top (New/Edit, Detail, History and any the admin adds);
 * New/Edit holds sections of fields, the other pages hold cards on a 12-column grid. Every change is saved to
 * the layout's draft at once; Publish makes it what people see. Fields are made in Setup only.
 * The page model and its changes live in layoutEditorLogic.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, Check, ExternalLink, Eye, EyeOff, FileText, GripVertical, History as HistoryIcon, LayoutGrid, Lock, Monitor,
  Pencil, Plus, Redo2, Search, Smartphone, TriangleAlert, Undo2, X,
} from 'lucide-react';
import { apiFetch } from '../../data/apiFetch';
import { getAllSync } from '../../data/store';
import { useToast } from '../../components/Toast';
import type { CustomFieldModule, RoleDef, StatusCodeSet } from '../../types';
import { CUSTOM_FIELD_MODULES } from '../../types';
import { getFields } from './setupApi';
import { CommitInput, Dialog, Switch } from './setupBits';
import { kindOf, moduleName, plural, STAGE_FIELD, stagesOf, when } from './setupLogic';
import * as M from './layoutEditorLogic';
import { LayoutRules } from './LayoutRules';
import { CardView } from '../cards/CardView';
import { isCardKind, liveCard } from '../cards/cardLogic';
import type { FieldInfo, LCard, LField, LPage, LTab } from './layoutEditorLogic';

interface Layout {
  id: string; module: CustomFieldModule; name: string; isDefault: boolean; description?: string; categoryId?: string | null;
  products?: string[]; roles?: string[]; branches?: string[]; draft?: LPage[]; pages?: LPage[] | null; version?: number;
}
interface Category { id: string; name: string; color: string }
interface Problem { level: 'error' | 'warning'; page: string; message: string }
interface VersionMeta { id: string; number: number; note: string; author: string; createdAt: string }
type Sel = { k: 'field' | 'card' | 'tab' | 'sec'; id: string } | null;
type DragKind = 'newfld' | 'fld' | 'newcard' | 'card' | 'tab' | 'rzx' | 'rzy' | 'rzxy';
interface Drag { k: DragKind; key?: string; cardId?: string; kind?: string; tabId?: string; label: string; x: number; y: number; moved: boolean; w0: number; h0: number; col: number; undone: boolean }
type Hint = { t: 'fld' | 'sec' | 'card' | 'cardin' | 'grid' | 'pal'; id: string } | null;

const isModule = (m?: string): m is CustomFieldModule => !!m && (CUSTOM_FIELD_MODULES as readonly string[]).includes(m);
const json = (method: string, body?: unknown) => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const singular = (m: CustomFieldModule) => moduleName(m).toLowerCase().replace(/s$/, '');
const LOOKUP: Record<string, string> = { ownerId: 'users', accountId: 'accounts', dealId: 'deals', campaignId: 'campaigns', contactId: 'contacts' };
const nameOf = (key: string, id: string) => getAllSync<{ id: string; name?: string }>(LOOKUP[key] ?? '').find((r) => r.id === id)?.name ?? null;
const titleOf = (r?: Record<string, unknown>) => String(r?.name ?? r?.subject ?? r?.quoteNumber ?? 'Sample record');
const SAVE_DELAY = 600;
const UNDO_KEEP = 60;

export function LayoutEditor() {
  const { module: m, id = '' } = useParams();
  const module: CustomFieldModule = isModule(m) ? m : 'deals';
  const { push } = useToast();

  const [layout, setLayout] = useState<Layout | null>(null);
  const [others, setOthers] = useState<string[]>([]);
  const [category, setCategory] = useState<Category | null>(null);
  const [fields, setFields] = useState<FieldInfo[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [pages, setPages] = useState<LPage[]>([]);
  const [undo, setUndo] = useState<string[]>([]);
  const [redo, setRedo] = useState<string[]>([]);
  const pagesRef = useRef<LPage[]>([]);
  const [pageId, setPageId] = useState('');
  const [tabOf, setTabOf] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<Sel>(null);
  const [pal, setPal] = useState<'fields' | 'cards'>('fields');
  const [palQ, setPalQ] = useState('');
  const [sampleId, setSampleId] = useState('');
  const [asRole, setAsRole] = useState('');
  const [phone, setPhone] = useState(false);
  const [cmpOn, setCmpOn] = useState(false);
  const [checks, setChecks] = useState<Problem[]>([]);
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveErr, setSaveErr] = useState('');
  const [adding, setAdding] = useState<'tab' | 'page' | null>(null);
  const [addText, setAddText] = useState('');
  const [dlg, setDlg] = useState<null | 'publish' | 'versions' | { rmTab: string } | { rmPage: string }>(null);
  const [drag, setDrag] = useState<{ label: string; x: number; y: number; k: DragKind; key?: string; cardId?: string } | null>(null);
  const [hint, setHint] = useState<Hint>(null);
  const [pub, setPub] = useState<{ note: string; busy: boolean; problems: Problem[] }>({ note: '', busy: false, problems: [] });
  const [versions, setVersions] = useState<VersionMeta[] | null>(null);

  pagesRef.current = pages;
  const timer = useRef<number | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const hintRef = useRef<Hint>(null);
  const suppressClick = useRef(false);

  /* ---------- load, save, checks ---------- */

  const refreshChecks = useCallback(() => {
    apiFetch<Problem[]>(`/pageLayouts/${id}/checks`).then(setChecks).catch(() => undefined);
  }, [id]);

  useEffect(() => {
    let live = true;
    Promise.all([apiFetch<{ categories: Category[]; layouts: Layout[] }>(`/pageLayouts/studio/${module}`), getFields(module)])
      .then(([studio, rows]) => {
        if (!live) return;
        const l = studio.layouts.find((x) => x.id === id);
        if (!l || !l.draft) { setErr('This layout does not exist any more.'); return; }
        setLayout(l);
        setOthers(studio.layouts.filter((x) => x.id !== id).map((x) => x.name.toLowerCase()));
        setCategory(studio.categories.find((c) => c.id === l.categoryId) ?? null);
        setFields(M.fieldInfos(module, rows));
        setPages(l.draft);
        setPageId(l.draft.find((p) => p.kind === 'form')?.id ?? l.draft[0].id);
        refreshChecks();
      })
      .catch((e) => live && setErr(e instanceof Error ? e.message : 'The layout could not be opened.'));
    return () => { live = false; };
  }, [module, id, refreshChecks]);

  const save = useCallback(async () => {
    timer.current = null;
    setSaving('saving');
    try {
      await apiFetch(`/pageLayouts/${id}/draft`, json('PUT', { pages: pagesRef.current }));
      setSaving('saved'); setSaveErr('');
      refreshChecks();
    } catch (e) {
      setSaving('error'); setSaveErr(e instanceof Error ? e.message : 'Not saved.');
    }
  }, [id, refreshChecks]);
  const queueSave = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), SAVE_DELAY);
  }, [save]);
  const flush = useCallback(async () => {
    if (timer.current) { window.clearTimeout(timer.current); await save(); }
  }, [save]);
  // Leaving the editor keeps the last change.
  useEffect(() => () => { if (timer.current) { window.clearTimeout(timer.current); void apiFetch(`/pageLayouts/${id}/draft`, json('PUT', { pages: pagesRef.current })).catch(() => undefined); } }, [id]);

  /** Every change goes through here: one undo step, then the draft is saved. */
  // The stacks live in refs (so quick repeated Ctrl Z never reads a stale list); state mirrors them for the buttons.
  const undoRef = useRef<string[]>([]);
  const redoRef = useRef<string[]>([]);
  const sync = useCallback(() => { setUndo([...undoRef.current]); setRedo([...redoRef.current]); }, []);
  const pushUndo = useCallback(() => {
    undoRef.current = [...undoRef.current.slice(-(UNDO_KEEP - 1)), JSON.stringify(pagesRef.current)];
    redoRef.current = [];
    sync();
  }, [sync]);
  const commit = useCallback((next: LPage[], withUndo = true) => {
    if (withUndo) pushUndo();
    pagesRef.current = next;
    setPages(next);
    queueSave();
  }, [queueSave, pushUndo]);
  const clearHistory = useCallback(() => { undoRef.current = []; redoRef.current = []; sync(); }, [sync]);

  const step = useCallback((back: boolean) => {
    const from = back ? undoRef : redoRef, to = back ? redoRef : undoRef;
    const last = from.current[from.current.length - 1];
    if (!last) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, JSON.stringify(pagesRef.current)];
    sync();
    commit(JSON.parse(last) as LPage[], false);
    setSel(null);
  }, [commit, sync]);

  /* ---------- what is on screen ---------- */

  const page = pages.find((p) => p.id === pageId) ?? pages[0];
  const tab: LTab | undefined = page ? page.tabs.find((t) => t.id === tabOf[page.id]) ?? page.tabs[0] : undefined;
  const isForm = page?.kind === 'form';
  const fmap = useMemo(() => new Map(fields.map((f) => [f.key, f])), [fields]);
  const label = useCallback((k: string) => fmap.get(k)?.label ?? k, [fmap]);
  const cardLabel = useCallback((k: string) => M.cardName(module, k), [module]);
  const roles = getAllSync<RoleDef>('roleDefs');
  const roleName = (rid: string) => roles.find((r) => r.id === rid)?.name ?? rid;
  const records = getAllSync<Record<string, unknown>>(module).slice(0, 6);
  const sample = records.find((r) => r.id === sampleId) ?? records[0];
  const sets = getAllSync<StatusCodeSet>('statusCodeSets');
  const comparison = useMemo(() => M.compare(pages, layout?.pages, label, cardLabel), [pages, layout?.pages, label, cardLabel]);
  const changed = !layout?.pages || comparison.changes.length > 0;
  const errors = checks.filter((c) => c.level === 'error');
  const live = useRef({ page, tab, isForm, sel });
  live.current = { page, tab, isForm, sel };

  /** Fields every record needs cannot leave New/Edit. */
  const lockedOn = (p: LPage | undefined, key: string) => p?.kind === 'form' && !!fmap.get(key)?.required;
  /** Takes a field or card off the page: the × on it, Delete, or a drag back to the list. */
  const takeOff = (what: Sel) => {
    const p = live.current.page;
    if (!what || !p) return;
    if (what.k === 'field') {
      if (lockedOn(p, what.id)) { push('error', `${label(what.id)} is required: New/Edit must have it.`); return; }
      commit(M.removeField(pagesRef.current, p.id, what.id));
    } else if (what.k === 'card') commit(M.removeCard(pagesRef.current, p.id, what.id));
    else return;
    setSel(null);
  };
  const takeOffRef = useRef(takeOff);
  takeOffRef.current = takeOff;

  const go = (p: LPage) => { setPageId(p.id); setSel(null); setPal(p.kind === 'form' ? 'fields' : 'cards'); setAdding(null); };
  const showTab = (tid: string) => page && setTabOf((s) => ({ ...s, [page.id]: tid }));

  /* ---------- adding by click (and keyboard) ---------- */

  const addField = (key: string) => {
    if (!page || !tab || suppressClick.current) return;
    if (isForm) {
      let next = pages;
      let secId = tab.sections?.[tab.sections.length - 1]?.id;
      if (!secId) { const r = M.addSection(next, page.id, tab.id); next = r.pages; secId = r.sectionId; }
      commit(M.placeField(next, page.id, key, secId));
      setSel({ k: 'field', id: key });
    } else {
      const r = M.placeFieldOnCard(pages, page.id, tab.id, key, sel?.k === 'card' ? sel.id : null);
      commit(r.pages);
      setSel({ k: 'card', id: r.cardId });
    }
  };
  const addCardKind = (kind: string) => {
    if (!page || !tab || suppressClick.current) return;
    const r = M.addCard(pages, page.id, tab.id, kind);
    commit(r.pages);
    setSel({ k: 'card', id: r.cardId });
  };

  /* ---------- dragging (window listeners, so a redraw never drops the drag) ---------- */

  const setHintBoth = (h: Hint) => { hintRef.current = h; setHint((old) => (old?.t === h?.t && old?.id === h?.id ? old : h)); };

  const onPointerDown = (e: React.PointerEvent) => {
    const h = (e.target as HTMLElement).closest<HTMLElement>('[data-drag]');
    if (!h || e.button !== 0 || !page) return;
    e.preventDefault();
    const k = h.dataset.drag as DragKind;
    const d: Drag = { k, key: h.dataset.key, cardId: h.dataset.card, kind: h.dataset.kind, tabId: h.dataset.tab, label: h.dataset.label ?? '', x: e.clientX, y: e.clientY, moved: false, w0: 0, h0: 0, col: 1, undone: false };
    if (k.startsWith('rz')) {
      const hit = M.findCard(page, d.cardId ?? '');
      const grid = document.querySelector<HTMLElement>('.lye [data-cgrid]');
      if (!hit || !grid) return;
      d.w0 = hit.card.w; d.h0 = hit.card.h; d.col = (grid.getBoundingClientRect().width - 11 * 10) / 12 + 10;
      setSel({ k: 'card', id: hit.card.id });
    }
    dragRef.current = d;
    hintRef.current = null;
    document.body.classList.add('lye-dragging');
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      d.moved = true;
      const { page: pg, tab: tb, isForm: form } = live.current;
      if (!pg || !tb) return;
      if (d.k === 'rzx' || d.k === 'rzy' || d.k === 'rzxy') {
        const hit = M.findCard(pg, d.cardId ?? '');
        if (!hit) return;
        const w = d.k === 'rzy' ? hit.card.w : M.clampW(d.w0 + dx / d.col);
        const h = d.k === 'rzx' ? hit.card.h : M.clampH(d.h0 + dy / 40);
        if (w === hit.card.w && h === hit.card.h) return;
        if (!d.undone) { pushUndo(); d.undone = true; }
        commit(M.resizeCard(pagesRef.current, pg.id, hit.card.id, w, h), false);
        return;
      }
      if (d.k !== 'tab') setDrag({ label: d.label, x: e.clientX, y: e.clientY, k: d.k, key: d.key, cardId: d.cardId });
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const overTab = el?.closest<HTMLElement>('[data-itab]');
      if (d.k === 'tab') {
        if (!overTab || overTab.dataset.itab === d.tabId) return;
        const to = pg.tabs.findIndex((t) => t.id === overTab.dataset.itab);
        if (!d.undone) { pushUndo(); d.undone = true; }
        commit(M.moveTab(pagesRef.current, pg.id, d.tabId ?? '', to), false);
        return;
      }
      // Dragging over another tab opens it, so things can move between tabs.
      if (overTab && overTab.dataset.itab !== tb.id) { setTabOf((s) => ({ ...s, [pg.id]: overTab.dataset.itab! })); setHintBoth(null); return; }
      // Dropping a placed field or card back on the list takes it off the page.
      if ((d.k === 'fld' || d.k === 'card') && el?.closest('[data-pal]')) return setHintBoth({ t: 'pal', id: '' });
      if (d.k === 'newfld' || d.k === 'fld') {
        if (form) {
          const fl = el?.closest<HTMLElement>('[data-fld]');
          if (fl && fl.dataset.fld !== d.key) return setHintBoth({ t: 'fld', id: fl.dataset.fld! });
          const sec = el?.closest<HTMLElement>('[data-secbox]');
          return setHintBoth(sec ? { t: 'sec', id: sec.dataset.secbox! } : null);
        }
        const rc = el?.closest<HTMLElement>('[data-cardbox]');
        if (rc) return setHintBoth({ t: 'cardin', id: rc.dataset.cardbox! });
        return setHintBoth(el?.closest('[data-cbody]') ? { t: 'grid', id: '' } : null);
      }
      const rc = el?.closest<HTMLElement>('[data-cardbox]');
      if (rc && rc.dataset.cardbox !== d.cardId) return setHintBoth({ t: 'card', id: rc.dataset.cardbox! });
      setHintBoth(el?.closest('[data-cbody]') ? { t: 'grid', id: '' } : null);
    };
    const up = () => {
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = null;
      document.body.classList.remove('lye-dragging');
      setDrag(null);
      const h = hintRef.current;
      hintRef.current = null;
      setHint(null);
      if (!d.moved) return;
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 0);
      const { page: pg, tab: tb, isForm: form } = live.current;
      if (!pg || !tb || !h || d.k === 'tab' || d.k.startsWith('rz')) return;
      const cur = pagesRef.current;
      if (h.t === 'pal') {
        if (d.k === 'fld' && d.key) takeOffRef.current({ k: 'field', id: d.key });
        else if (d.k === 'card' && d.cardId) takeOffRef.current({ k: 'card', id: d.cardId });
        return;
      }
      if ((d.k === 'newfld' || d.k === 'fld') && d.key) {
        if (form) {
          const secId = h.t === 'sec' ? h.id : h.t === 'fld' ? M.findField(pg, h.id)?.section.id : undefined;
          if (!secId) return;
          commit(M.placeField(cur, pg.id, d.key, secId, h.t === 'fld' ? h.id : null));
          setSel({ k: 'field', id: d.key });
        } else {
          const r = M.placeFieldOnCard(cur, pg.id, tb.id, d.key, h.t === 'cardin' ? h.id : null);
          commit(r.pages);
          setSel({ k: 'card', id: r.cardId });
        }
        return;
      }
      if (d.k === 'card' && d.cardId) {
        commit(M.moveCard(cur, pg.id, d.cardId, tb.id, h.t === 'card' ? h.id : null));
        setSel({ k: 'card', id: d.cardId });
      } else if (d.k === 'newcard' && d.kind) {
        const r = M.addCard(cur, pg.id, tb.id, d.kind, h.t === 'card' ? h.id : null);
        commit(r.pages);
        setSel({ k: 'card', id: r.cardId });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  }, [commit, pushUndo]);

  /* ---------- keys: undo / redo ---------- */

  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable || document.querySelector('[role=dialog]')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const s = live.current.sel;
        if (s?.k === 'field' || s?.k === 'card') { e.preventDefault(); takeOffRef.current(s); }
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); stepRef.current(!e.shiftKey); }
      else if (k === 'y') { e.preventDefault(); stepRef.current(false); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  /* ---------- screens ---------- */

  const crumb = (
    <div className="su-crumb">
      <Link to={`/${module}`} className="link"><ArrowLeft size={14} aria-hidden="true" /> {moduleName(module)}</Link>
      <span className="muted"> / ToolBox / </span><Link to={`/setup/layouts/${module}`} className="link">Customise page layout</Link>
      {layout && <span className="muted"> / {layout.name}</span>}
    </div>
  );
  if (err) return <div className="su3">{crumb}<div className="su-card empty" role="alert"><b>Layout unavailable</b>{err} <Link to={`/setup/layouts/${module}`}>Back to layouts</Link></div></div>;
  if (!layout || !page || !tab) return <div className="su3">{crumb}<div className="su-card empty" aria-busy="true"><b>Opening the layout…</b></div></div>;

  const placed = M.placedKeys(page);
  const rename = async (name: string) => {
    try {
      const next = await apiFetch<Layout>(`/pageLayouts/${layout.id}/details`, json('PUT', {
        name, description: layout.description ?? '', categoryId: layout.categoryId ?? '', products: layout.products ?? [], roles: layout.roles ?? [], branches: layout.branches ?? [], isDefault: layout.isDefault,
      }));
      setLayout({ ...layout, name: next.name });
      push('success', `Renamed ${next.name}.`);
    } catch (e) { push('error', e instanceof Error ? e.message : 'Could not rename it.'); }
  };
  const onPublish = async () => {
    await flush();
    const now = await apiFetch<Problem[]>(`/pageLayouts/${layout.id}/checks`).catch(() => checks);
    setChecks(now);
    const block = now.filter((c) => c.level === 'error');
    if (block.length) { push('error', `Fix first: ${block[0].message}`); return; }
    setDlg('publish');
  };

  return (
    <div className="su3" data-testid="layout-designer-editor-page">
      {crumb}
      <div className="lye" data-testid="layout-editor" onPointerDown={onPointerDown}>
        <div className="ed-top">
          <CommitInput className="nmwrap" value={layout.name} label="Layout name" testId="layout-editor-name" onCommit={(v) => void rename(v)}
            check={(v) => (!v.trim() ? 'A layout needs a name.' : others.includes(v.trim().toLowerCase()) ? `Another ${moduleName(module)} layout has that name.` : null)} />
          {category && <span className="catchip" style={{ ['--c' as string]: category.color }}><i />{category.name}</span>}
          <Link className="btn btn-ghost" to={`/setup/layouts/${module}?view=form&id=${layout.id}`}><Pencil size={14} aria-hidden="true" />Edit details</Link>
          {changed
            ? <span className="state st-draft" data-testid="layout-editor-state">{layout.pages ? `DRAFT · ${plural(comparison.changes.length, 'change')}` : 'NOT PUBLISHED YET'}</span>
            : <span className="state st-live" data-testid="layout-editor-state">PUBLISHED · v{layout.version}</span>}
          <span className={`saving${saving === 'error' ? ' bad' : ''}`} role="status">{saving === 'saving' ? 'Saving…' : saving === 'saved' ? 'Draft saved' : saving === 'error' ? `Not saved: ${saveErr}` : ''}</span>
          <span className="sp" />
          <button type="button" className="btn btn-ghost sq" aria-label="Undo" title="Undo (Ctrl Z)" disabled={!undo.length} onClick={() => step(true)} data-testid="layout-undo"><Undo2 size={16} /></button>
          <button type="button" className="btn btn-ghost sq" aria-label="Redo" title="Redo (Ctrl Y)" disabled={!redo.length} onClick={() => step(false)} data-testid="layout-redo"><Redo2 size={16} /></button>
          <button type="button" className="btn" onClick={() => { setVersions(null); setDlg('versions'); apiFetch<VersionMeta[]>(`/pageLayouts/${layout.id}/versions`).then((v) => setVersions([...v].sort((a, b) => b.number - a.number))).catch(() => setVersions([])); }} data-testid="layout-versions"><HistoryIcon size={15} aria-hidden="true" />Versions</button>
          <button type="button" className={`btn${cmpOn ? ' on' : ''}`} aria-pressed={cmpOn} disabled={!layout.pages} title={layout.pages ? undefined : 'Nothing is published yet'} onClick={() => setCmpOn(!cmpOn)} data-testid="layout-compare"><Eye size={15} aria-hidden="true" />Compare with published</button>
          <button type="button" className="btn btn-primary" disabled={!changed} title={changed ? undefined : 'Nothing has changed since the last publish'} onClick={() => void onPublish()} data-testid="layout-publish">Publish v{(layout.version ?? 0) + 1}</button>
        </div>

        <div className="ptabs" role="tablist" aria-label="Pages">
          {pages.map((p) => (
            <span key={p.id} className="ptab" role="tab" tabIndex={0} aria-selected={p.id === page.id} onClick={() => go(p)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), go(p))} data-testid={`layout-page-${p.name}`}>
              {p.kind === 'form' ? <FileText size={15} aria-hidden="true" /> : p.name === 'History' ? <HistoryIcon size={15} aria-hidden="true" /> : <LayoutGrid size={15} aria-hidden="true" />}
              {p.name}<span className="k">{plural(p.tabs.length, 'tab')}</span>
              {p.id === page.id && p.kind !== 'form' && !M.FIXED_PAGES.includes(p.name) && (
                <button type="button" className="tabx" aria-label={`Delete page ${p.name}`} title="Delete page" onClick={(e) => { e.stopPropagation(); const n = p.tabs.reduce((s, t) => s + M.tabCount(t), 0); if (n) setDlg({ rmPage: p.id }); else { commit(M.removePage(pages, p.id)); go(pages.find((x) => x.name === 'Detail')!); } }}><X size={12} /></button>
              )}
            </span>
          ))}
          {adding === 'page'
            ? <span className="ptab"><input autoFocus aria-label="New page name" placeholder="Page name" value={addText} maxLength={60} onChange={(e) => setAddText(e.target.value)} onBlur={() => setAdding(null)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setAdding(null);
                if (e.key !== 'Enter') return;
                const r = M.addPage(pages, addText);
                if (!r) { const same = pages.find((x) => x.name.toLowerCase() === addText.trim().toLowerCase()); push('error', same ? `This layout already has a "${same.name}" page.` : 'Give the page a name.'); return; }
                commit(r.pages); setPageId(r.pageId); setPal('cards'); setSel(null); setAdding(null);
              }} data-testid="layout-new-page" /></span>
            : <button type="button" className="ptab add" onClick={() => { setAdding('page'); setAddText(''); }} data-testid="layout-add-page"><Plus size={14} aria-hidden="true" />Page</button>}
        </div>

        <div className="tools2">
          <span>Sample</span>
          <select aria-label="Sample record" value={sample ? String(sample.id) : ''} onChange={(e) => setSampleId(e.target.value)} disabled={!records.length}>
            {records.length ? records.map((r) => <option key={String(r.id)} value={String(r.id)}>{titleOf(r)}</option>) : <option value="">No {moduleName(module).toLowerCase()} yet</option>}
          </select>
          <span>Preview as</span>
          <select aria-label="Preview as" value={asRole} onChange={(e) => setAsRole(e.target.value)} data-testid="layout-preview-as">
            <option value="">Everyone</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <div className="seg end">
            <button type="button" aria-pressed={!phone} aria-label="Desktop" onClick={() => setPhone(false)}><Monitor size={14} /></button>
            <button type="button" aria-pressed={phone} aria-label="Phone" onClick={() => setPhone(true)} data-testid="layout-phone"><Smartphone size={14} /></button>
          </div>
        </div>

        <div className="ed">
          {palette()}
          <div style={{ minWidth: 0 }}>
            {canvas()}
            {cmpOn && !!comparison.takenOff.get(page.id)?.length && <div className="takenoff"><X size={13} aria-hidden="true" /> Taken off since v{layout.version}: {comparison.takenOff.get(page.id)!.join(', ')}</div>}
            <div className="checks" aria-label="Checks" data-testid="layout-checks">
              <div className="sec" style={{ margin: 0 }}><b>Checks</b> {checks.length ? `${checks.length} to look at${errors.length ? ` · ${errors.length} must be fixed before publishing` : ''}` : 'all clear'}</div>
              {checks.length
                ? checks.map((c, i) => (
                  <div key={i} className={`ck ${c.level}`}>
                    <span className="s">{c.level === 'error' ? <Lock size={12} /> : <TriangleAlert size={12} />}</span>
                    <span>{c.page} · {c.message}</span>
                    <button type="button" className="link" style={{ fontSize: 12 }} onClick={() => { const p = pages.find((x) => x.name === c.page); if (p) go(p); }}>Show</button>
                  </div>))
                : <div className="ck ok"><span className="s"><Check size={12} /></span><span>Every required field is on New/Edit and no tab is empty.</span><span /></div>}
            </div>
            <LayoutRules layoutId={layout.id} layoutName={layout.name} module={module} />
          </div>
          {inspector()}
        </div>
      </div>
      {drag && createPortal(<div className="su3 su3-layer"><div className="lye-ghost" style={{ left: drag.x, top: drag.y }}>{drag.k.includes('card') ? <LayoutGrid size={14} /> : <GripVertical size={14} />}{drag.label}</div></div>, document.body)}
      {dlg === 'publish' && publishDialog()}
      {dlg === 'versions' && versionsDialog()}
      {dlg && typeof dlg === 'object' && 'rmTab' in dlg && removeTabDialog(dlg.rmTab)}
      {dlg && typeof dlg === 'object' && 'rmPage' in dlg && removePageDialog(dlg.rmPage)}
    </div>
  );

  /* ---------- the left column: fields and the card library ---------- */

  function palette() {
    const q = palQ.trim().toLowerCase();
    const showFields = isForm || pal === 'fields';
    const usedCards = new Set(page!.tabs.flatMap((t) => (t.cards ?? []).map((c) => c.kind)));
    return (
      <aside className={`su-card pal${hint?.t === 'pal' ? ' over' : ''}`} aria-label="Fields and cards" data-pal="1">
        {(drag?.k === 'fld' || drag?.k === 'card') && <div className="pal-drop" role="status">Drop here to take it off the page</div>}
        {!isForm && (
          <div className="seg">
            <button type="button" aria-pressed={pal === 'fields'} onClick={() => setPal('fields')}>Fields</button>
            <button type="button" aria-pressed={pal === 'cards'} onClick={() => setPal('cards')} data-testid="layout-pal-cards">Cards</button>
          </div>
        )}
        {showFields ? (<>
          <label className="pal-find"><Search size={14} aria-hidden="true" /><input value={palQ} onChange={(e) => setPalQ(e.target.value)} placeholder="Find a field" aria-label="Find a field" /></label>
          <div className="glab">{moduleName(module)} fields · {fields.length}</div>
          <div className="list">
            {fields.filter((f) => !q || f.label.toLowerCase().includes(q)).map((f) => {
              const used = placed.has(f.key);
              const k = kindOf(f.type);
              return (
                <button key={f.key} type="button" className={`pi${used ? ' used' : ''}`} {...(used ? {} : { 'data-drag': 'newfld', 'data-key': f.key, 'data-label': f.label })}
                  aria-label={`${f.label}${used ? ', on this page' : isForm ? ', add to the form' : ', add to a Details card'}`} aria-disabled={used} onClick={() => !used && addField(f.key)} data-testid={`layout-pal-field-${f.key}`}>
                  <span className="ty" style={{ ['--c' as string]: k.color }}>{k.glyph}</span><span className="nm2">{f.label}</span>{f.required && <span className="req" style={{ color: 'var(--danger-text)' }}>*</span>}<span className="mono">{used ? 'on page' : ''}</span>
                </button>
              );
            })}
          </div>
          <span className="hint">Drag a field onto the page, or click it to add it{isForm ? ' to the last section' : ' to a Details card'}. To take one off, pick it and press its ×, press Delete, or drag it back here.</span>
          <Link className="link" style={{ fontSize: 12.5 }} to={`/setup/fields/${module}`} target="_blank" rel="noreferrer"><ExternalLink size={12} aria-hidden="true" /> Make a new field in Setup</Link>
        </>) : (<>
          <div className="glab">Card library</div>
          <div className="list">
            {M.cardLibrary(module).map((c) => (
              <button key={c.kind} type="button" className="pi" data-drag="newcard" data-kind={c.kind} data-label={c.name} title={c.text} onClick={() => addCardKind(c.kind)} data-testid={`layout-pal-card-${c.kind}`}>
                <LayoutGrid size={14} aria-hidden="true" /><span className="nm2">{c.name}</span><span className="mono">{usedCards.has(c.kind) && !c.many ? 'on page' : ''}</span>
              </button>
            ))}
          </div>
          <span className="hint">Drag a card onto the page, or click it to add it at the end. Drag its edges to size it.</span>
          <Link className="link" style={{ fontSize: 12.5 }} to="/setup/cards" target="_blank" rel="noreferrer" data-testid="layout-cards-link"><ExternalLink size={12} aria-hidden="true" /> Make or change cards in Setup › Cards</Link>
        </>)}
      </aside>
    );
  }

  /* ---------- the page as people will see it ---------- */

  function fieldText(key: string): { text: string; hidden: boolean; masked: boolean } {
    const info = fmap.get(key);
    const access = asRole ? info?.access[asRole] : undefined;
    const t = M.sampleText(sample, { key, type: info?.type ?? 'text' }, nameOf);
    return { text: access === 'masked' ? M.masked(t) : t, hidden: access === 'hidden', masked: access === 'masked' };
  }

  function fieldBox(f: LField) {
    const info = fmap.get(f.key);
    const access = asRole ? info?.access[asRole] : undefined;
    const ro = !!info?.readOnly || !!f.readOnly || access === 'read' || access === 'masked';
    const req = (!!info?.required || !!f.required) && !ro;
    const met = M.conditionMet(f, sample);
    const v = fieldText(f.key);
    const k = kindOf(info?.type ?? 'text');
    const isNew = cmpOn && comparison.newFields.get(page!.id)?.has(f.key);
    const picked = sel?.k === 'field' && sel.id === f.key;
    const cls = ['fld', picked && 'sel', !met && 'cond', v.hidden && 'hidden', hint?.t === 'fld' && hint.id === f.key && 'dropb', drag?.k === 'fld' && drag.key === f.key && 'ghosted'].filter(Boolean).join(' ');
    return (
      <div key={f.key} className={cls} data-fld={f.key} role="button" tabIndex={0} aria-label={`${label(f.key)} field`} onClick={() => setSel({ k: 'field', id: f.key })}
        onKeyDown={(e) => e.key === 'Enter' && setSel({ k: 'field', id: f.key })} data-testid={`layout-field-${f.key}`}>
        {isNew && <span className="cmpb">NEW</span>}
        <div className="fl">
          <span className="grab" data-drag="fld" data-key={f.key} data-label={label(f.key)} aria-label={`Move ${label(f.key)}`}><GripVertical size={12} /></span>
          <span className="lbl">{label(f.key)}</span>{req && <span className="req">*</span>}
          <span className="flags">{f.showWhen && <i className="if">IF</i>}{f.readOnly && <i>RO</i>}{!info && <i className="if">GONE</i>}<i style={{ color: k.color }}>{k.glyph}</i></span>
          {picked && !lockedOn(page, f.key) && <button type="button" className="tabx" aria-label={`Take ${label(f.key)} off the page`} title="Take off the page (Delete)" onClick={(e) => { e.stopPropagation(); takeOff({ k: 'field', id: f.key }); }} data-testid="layout-field-x"><X size={12} /></button>}
        </div>
        <div className={`fi${ro ? ' ro' : ''}`}><span>{v.text || <span className="muted">{ro ? '—' : 'Empty'}</span>}</span>{['dropdown', 'multi', 'lookup'].includes(info?.type ?? '') && <span className="dn">▾</span>}</div>
        {f.help && <div className="help">{f.help}</div>}
        {!met && f.showWhen && <div className="why"><EyeOff size={11} aria-hidden="true" />Shows when {label(f.showWhen.field)} is {f.showWhen.values.join(' or ')}</div>}
        {v.hidden && <div className="why"><EyeOff size={11} aria-hidden="true" />Hidden from {roleName(asRole)}</div>}
      </div>
    );
  }

  function cardBody(c: LCard) {
    const s = sample;
    if (c.kind === 'details') {
      const keys = c.fields ?? [];
      return keys.length
        ? <div className="kvs">{keys.map((k) => { const v = fieldText(k); return v.hidden ? null : <div key={k}><span>{label(k)}</span><b>{v.text || '—'}</b></div>; })}</div>
        : <div className="muted" style={{ fontSize: 12.5 }}>Drag fields here</div>;
    }
    if (c.kind === 'figures') {
      const nums = fields.filter((f) => f.type === 'currency' || f.type === 'number').slice(0, 3);
      return <div className="figs">{nums.map((f) => <div key={f.key}><span>{f.label}</span><b>{fieldText(f.key).text || '—'}</b></div>)}</div>;
    }
    if (c.kind === 'stage') {
      const st = stagesOf(module, sets);
      const at = st.indexOf(String(M.rawValue(s, STAGE_FIELD[module] ?? '') ?? ''));
      return st.length ? <div className="chev">{st.slice(0, 7).map((x, i) => <i key={x} className={i <= at ? 'on' : ''} title={x}>{x}</i>)}</div> : <div className="muted" style={{ fontSize: 12.5 }}>No stages set up</div>;
    }
    if (c.kind === 'next') return <div style={{ fontSize: 13 }}>{String(M.rawValue(s, 'nextStep') || 'No next step yet')}</div>;
    if (c.kind === 'history') {
      const lines: [string, string][] = [['Last changed', String(s?.updatedAt ?? '')], [`${singular(module).replace(/^./, (x) => x.toUpperCase())} created`, String(s?.createdAt ?? '')]];
      return <div className="hl">{lines.map(([t, d]) => <div key={t}><i /><span>{t}</span><span className="mono">{d ? when(d) : ''}</span></div>)}</div>;
    }
    if (isCardKind(c.kind)) {
      const bc = liveCard(c.kind);
      if (!bc) return <div className="muted" style={{ fontSize: 12.5 }}>This card was deleted in Setup › Cards. Take it off the page.</div>;
      return (
        <div className="lye-bank">
          <CardView card={bc} ctx={{ record: s as never, module, me: { id: '', role: 'rep', roleId: asRole || 'role-admin', branchId: null } }} ghost />
          <Link className="link" to={`/setup/cards/${bc.id}`} target="_blank" rel="noreferrer" onPointerDown={(e) => e.stopPropagation()}><ExternalLink size={12} aria-hidden="true" /> Edit in Setup › Cards</Link>
        </div>
      );
    }
    const kind = M.cardLibrary(module).find((x) => x.kind === c.kind);
    return <div className="ph">{kind?.text ?? 'Shows the related records'}<span style={{ width: '80%' }} /><span style={{ width: '60%' }} /></div>;
  }

  function cardBox(c: LCard) {
    const picked = sel?.k === 'card' && sel.id === c.id;
    const state = cmpOn ? comparison.cards.get(c.id) : undefined;
    const name = cardLabel(c.kind);
    const cls = ['rc', picked && 'sel', hint?.t === 'card' && hint.id === c.id && 'dropb', hint?.t === 'cardin' && hint.id === c.id && 'over', drag?.k === 'card' && drag.cardId === c.id && 'ghosted'].filter(Boolean).join(' ');
    return (
      <div key={c.id} className={cls} style={{ ['--w' as string]: c.w, ['--h' as string]: c.h }} data-cardbox={c.id} role="button" tabIndex={0} aria-label={`${name} card, ${c.w} by ${c.h}`}
        onClick={() => setSel({ k: 'card', id: c.id })} onKeyDown={(e) => e.key === 'Enter' && setSel({ k: 'card', id: c.id })} data-testid={`layout-card-${c.id}`}>
        {state === 'new' ? <span className="cmpb">NEW</span> : state === 'changed' ? <span className="cmpb chg">CHANGED</span> : null}
        <div className="rc-h"><span className="grab" data-drag="card" data-card={c.id} data-label={name} aria-label={`Move ${name}`}><GripVertical size={13} /></span>{name}<span className="mono">{c.w}×{c.h}</span>
          {picked && <button type="button" className="tabx" aria-label={`Take ${name} off the page`} title="Take off the page (Delete)" onClick={(e) => { e.stopPropagation(); takeOff({ k: 'card', id: c.id }); }} data-testid="layout-card-x"><X size={12} /></button>}</div>
        {cardBody(c)}
        <span className="rz-x" data-drag="rzx" data-card={c.id} aria-hidden="true" />
        <span className="rz-y" data-drag="rzy" data-card={c.id} aria-hidden="true" />
        <span className="rz-xy" data-drag="rzxy" data-card={c.id} aria-hidden="true" />
      </div>
    );
  }

  function canvas() {
    const p = page!, t = tab!;
    const seen = M.tabSeenBy(t, asRole || null);
    let body: ReactNode;
    if (!seen) body = <div className="emptytab"><b>{roleName(asRole)} does not see this tab</b>Only {t.roles.map(roleName).join(', ')}. Change &quot;Preview as&quot; to see it.</div>;
    else if (isForm) {
      body = <>
        {(t.sections ?? []).map((s) => (
          <section key={s.id} className={`fsec${sel?.k === 'sec' && sel.id === s.id ? ' sel' : ''}${hint?.t === 'sec' && hint.id === s.id ? ' over' : ''}`} data-secbox={s.id} data-testid={`layout-section-${s.id}`}>
            <button type="button" className="fsec-h" onClick={() => setSel({ k: 'sec', id: s.id })}><b>{s.title || 'Untitled section'}</b><span className="mono">{s.columns} col · {s.fields.length}</span></button>
            <div className="fgrid" style={{ ['--cols' as string]: s.columns }}>
              {s.fields.length ? s.fields.map((f) => fieldBox(f)) : <div className="muted" style={{ fontSize: 12.5, padding: '12px 4px' }}>Drag fields here</div>}
            </div>
          </section>
        ))}
        <button type="button" className="newsec" onClick={() => { const r = M.addSection(pages, p.id, t.id); commit(r.pages); setSel({ k: 'sec', id: r.sectionId }); }} data-testid="layout-add-section"><Plus size={14} aria-hidden="true" />Section</button>
      </>;
    } else {
      body = (t.cards ?? []).length
        ? <div className={`cgrid${hint?.t === 'grid' ? ' over' : ''}`} data-cgrid="1">{t.cards!.map((c) => cardBox(c))}</div>
        : <div className={`emptytab${hint?.t === 'grid' ? ' over' : ''}`}><b>Nothing on this tab yet</b>Drag cards or fields here from the left.</div>;
    }
    return (
      <div className={`canvas${phone ? ' phone' : ''}`}>
        <div className="frame">
          <div className="fr-h">
            <span className="le-badge" aria-hidden="true">{moduleName(module)[0]}</span>
            <span><b>{isForm ? `New ${singular(module)}` : titleOf(sample)}</b><small>{isForm ? `${layout!.name} layout · the same page edits a ${singular(module)}` : `${p.name} page`}</small></span>
          </div>
          <div className="itabs" role="tablist" aria-label="Tabs on this page">
            {p.tabs.map((x) => (
              <span key={x.id} className={`itab${sel?.k === 'tab' && sel.id === x.id ? ' sel' : ''}${M.tabSeenBy(x, asRole || null) ? '' : ' hid'}`} role="tab" tabIndex={0} aria-selected={x.id === t.id} data-itab={x.id}
                onClick={() => { showTab(x.id); setSel({ k: 'tab', id: x.id }); }} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), showTab(x.id), setSel({ k: 'tab', id: x.id }))} data-testid={`layout-tab-${x.name}`}>
                <span className="grab" data-drag="tab" data-tab={x.id} aria-label={`Move tab ${x.name}`}><GripVertical size={11} /></span>
                {x.name}
                {x.roles.length > 0 && <span className="lock" title={`Only ${x.roles.map(roleName).join(', ')}`}><Lock size={11} /></span>}
                {x.id === t.id && p.tabs.length > 1 && <button type="button" className="tabx" aria-label={`Delete tab ${x.name}`} title="Delete tab" onClick={(e) => { e.stopPropagation(); if (M.tabCount(x)) setDlg({ rmTab: x.id }); else { commit(M.removeTab(pages, p.id, x.id)); setSel(null); } }}><X size={12} /></button>}
              </span>
            ))}
            {adding === 'tab'
              ? <span className="itab"><input autoFocus aria-label="New tab name" placeholder="Tab name" value={addText} maxLength={60} onChange={(e) => setAddText(e.target.value)} onBlur={() => setAdding(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setAdding(null);
                  if (e.key !== 'Enter') return;
                  if (!addText.trim()) { setAdding(null); return; }
                  const r = M.addTab(pages, p.id, addText.trim());
                  commit(r.pages); showTab(r.tabId); setSel({ k: 'tab', id: r.tabId }); setAdding(null);
                }} data-testid="layout-new-tab" /></span>
              : <span className="itab add" role="button" tabIndex={0} onClick={() => { setAdding('tab'); setAddText(''); }} onKeyDown={(e) => e.key === 'Enter' && (setAdding('tab'), setAddText(''))} data-testid="layout-add-tab"><Plus size={13} aria-hidden="true" />Tab</span>}
          </div>
          <div className="cbody" data-cbody="1">{body}</div>
        </div>
      </div>
    );
  }

  /* ---------- the right column: settings for what is picked ---------- */

  function inspector() {
    const p = page!;
    if (sel?.k === 'field') {
      const info = fmap.get(sel.id);
      const onForm = M.findField(p, sel.id);
      const k = kindOf(info?.type ?? 'text');
      const f = onForm?.field;
      const choices = fields.filter((x) => x.key !== sel.id && ['dropdown', 'multi', 'checkbox'].includes(x.type) && (!isForm || placed.has(x.key)));
      const set = (patch: Partial<Omit<LField, 'key'>>) => commit(M.setFieldSetting(pages, p.id, sel.id, patch));
      const cond = f?.showWhen;
      const picklist = cond ? sets.find((s) => s.module === (module as string) && s.field === cond.field)?.options ?? [] : [];
      const values = cond ? M.valueOptions(cond.field, getAllSync<Record<string, unknown>>(module), fmap.get(cond.field)?.type === 'checkbox' ? ['true', 'false'] : picklist) : [];
      const lockedTakeOff = isForm && !!info?.required;
      return (
        <aside className="su-card insp" aria-label="Field on this layout" data-testid="layout-inspector">
          <div className="insp-h"><span className="pi" style={{ padding: 0, border: 0, background: 'none', width: 'auto' }}><span className="ty" style={{ ['--c' as string]: k.color }}>{k.glyph}</span></span><h3>{label(sel.id)}</h3><span className="mono">on {p.name}</span></div>
          <div className="insp-b">
            {isForm && f ? (<>
              <div className="sw-row"><span>Required here{info?.required ? <small>Every {singular(module)} needs it</small> : <small>Only on this layout</small>}</span>
                <Switch label="Required here" on={!!info?.required || !!f.required} disabled={!!info?.required || !!info?.readOnly} onChange={(v) => set({ required: v, ...(v ? { readOnly: false } : {}) })} testId="layout-fset-required" /></div>
              <div className="sw-row"><span>Read-only here{info?.readOnly && <small>Worked out by the CRM</small>}</span>
                <Switch label="Read-only here" on={!!info?.readOnly || !!f.readOnly} disabled={!!info?.readOnly || !!info?.required} onChange={(v) => set({ readOnly: v, ...(v ? { required: false } : {}) })} testId="layout-fset-readonly" /></div>
              <div className="f"><label>Help text</label><CommitInput value={f.help ?? ''} label="Help text" placeholder="A hint under the field" onCommit={(v) => set({ help: v.slice(0, 300) })} testId="layout-fset-help" /></div>
              <div>
                <div className="sw-row"><span>Show only when<small>Hides the field until another one has a value</small></span>
                  <Switch label="Show only when" on={!!cond} disabled={!choices.length} onChange={(v) => set({ showWhen: v && choices[0] ? { field: choices[0].key, values: [] } : null })} testId="layout-fset-cond" /></div>
                {!choices.length && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Put a dropdown or tick-box field on the form first.</div>}
                {cond && (
                  <div className="condb" style={{ marginTop: 8 }}>
                    <select aria-label="Show when this field" value={cond.field} onChange={(e) => set({ showWhen: { field: e.target.value, values: [] } })}>
                      {choices.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                    </select>
                    <span className="muted" style={{ fontSize: 12 }}>{cond.values.length ? 'is any of' : 'has any value, or pick values'}</span>
                    <div className="chipset">
                      {values.map((v) => {
                        const on = cond.values.includes(v);
                        return <button key={v} type="button" aria-pressed={on} onClick={() => { const next = on ? cond.values.filter((x) => x !== v) : [...cond.values, v]; set({ showWhen: { field: cond.field, values: next } }); }}>{v}</button>;
                      })}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>With the sample record it is {M.conditionMet(f, sample) ? <b style={{ color: 'var(--ok-text)' }}>shown</b> : <b style={{ color: 'var(--warn-text)' }}>hidden</b>}.</div>
                  </div>
                )}
              </div>
            </>) : (
              <div className="muted" style={{ fontSize: 12.5 }}>On a record page a field shows on a Details card. Its settings (required, help, show only when) are set on New/Edit.</div>
            )}
            <div className="acts">
              <Link className="btn" to={`/setup/fields/${module}`} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" />Field in Setup</Link>
              <button type="button" className="btn danger" disabled={lockedTakeOff} title={lockedTakeOff ? 'Required: New/Edit must have it' : undefined} onClick={() => { commit(M.removeField(pages, p.id, sel.id)); setSel(null); }} data-testid="layout-field-remove">Take off</button>
            </div>
          </div>
        </aside>
      );
    }
    if (sel?.k === 'card') {
      const hit = M.findCard(p, sel.id);
      if (!hit) return emptyInspector();
      const c = hit.card;
      return (
        <aside className="su-card insp" aria-label="Card" data-testid="layout-inspector">
          <div className="insp-h"><LayoutGrid size={16} aria-hidden="true" /><h3>{cardLabel(c.kind)}</h3><span className="mono">{c.w}×{c.h}</span></div>
          <div className="insp-b">
            <div className="f"><label htmlFor="lye-cw">Width · <b>{c.w}</b> of 12</label><input id="lye-cw" type="range" min={M.CARD_W.min} max={M.CARD_W.max} value={c.w} onChange={(e) => commit(M.resizeCard(pages, p.id, c.id, +e.target.value, c.h))} data-testid="layout-card-width" /></div>
            <div className="f"><label htmlFor="lye-ch">Height · <b>{c.h}</b> rows</label><input id="lye-ch" type="range" min={M.CARD_H.min} max={M.CARD_H.max} value={c.h} onChange={(e) => commit(M.resizeCard(pages, p.id, c.id, c.w, +e.target.value))} data-testid="layout-card-height" /></div>
            {c.kind === 'details' && (<>
              <span className="lab">Fields it shows · drag more onto the card</span>
              <div style={{ display: 'grid', gap: 4 }}>
                {(c.fields ?? []).map((k) => (
                  <div key={k} className="cardf">{label(k)}<button type="button" className="btn btn-ghost sq" aria-label={`Take ${label(k)} off the card`} onClick={() => commit(M.removeField(pages, p.id, k))}><X size={12} /></button></div>
                ))}
                {!(c.fields ?? []).length && <span className="muted" style={{ fontSize: 12.5 }}>No fields yet.</span>}
              </div>
            </>)}
            <button type="button" className="btn danger" onClick={() => { commit(M.removeCard(pages, p.id, c.id)); setSel(null); }} data-testid="layout-card-remove">Take off the page</button>
          </div>
        </aside>
      );
    }
    if (sel?.k === 'tab') {
      const t = p.tabs.find((x) => x.id === sel.id);
      if (!t) return emptyInspector();
      return (
        <aside className="su-card insp" aria-label="Tab" data-testid="layout-inspector">
          <div className="insp-h"><h3>{t.name}</h3><span className="mono">tab</span></div>
          <div className="insp-b">
            <div className="f"><label>Tab name</label><CommitInput value={t.name} label="Tab name" check={(v) => (v.trim() ? null : 'A tab needs a name.')} onCommit={(v) => commit(M.setTab(pages, p.id, t.id, { name: v.slice(0, 60) }))} testId="layout-tab-name" /></div>
            <span className="lab">Who sees it</span>
            <div className="chipset">
              <button type="button" aria-pressed={!t.roles.length} onClick={() => commit(M.setTab(pages, p.id, t.id, { roles: [] }))}>Everyone</button>
              {roles.map((r) => <button key={r.id} type="button" aria-pressed={t.roles.includes(r.id)} onClick={() => commit(M.setTab(pages, p.id, t.id, { roles: t.roles.includes(r.id) ? t.roles.filter((x) => x !== r.id) : [...t.roles, r.id] }))}>{r.name}</button>)}
            </div>
            <button type="button" className="btn danger" disabled={p.tabs.length < 2} title={p.tabs.length < 2 ? 'A page needs at least one tab' : undefined} onClick={() => { if (M.tabCount(t)) setDlg({ rmTab: t.id }); else { commit(M.removeTab(pages, p.id, t.id)); setSel(null); } }}>Delete tab</button>
          </div>
        </aside>
      );
    }
    if (sel?.k === 'sec') {
      const s = p.tabs.flatMap((t) => t.sections ?? []).find((x) => x.id === sel.id);
      if (!s) return emptyInspector();
      return (
        <aside className="su-card insp" aria-label="Section" data-testid="layout-inspector">
          <div className="insp-h"><h3>{s.title || 'Untitled section'}</h3><span className="mono">section</span></div>
          <div className="insp-b">
            <div className="f"><label>Title</label><CommitInput value={s.title} label="Section title" onCommit={(v) => commit(M.setSection(pages, p.id, s.id, { title: v.slice(0, 80) }))} testId="layout-section-title" /></div>
            <span className="lab">Columns</span>
            <div className="seg">{([1, 2, 3] as const).map((n) => <button key={n} type="button" aria-pressed={s.columns === n} onClick={() => commit(M.setSection(pages, p.id, s.id, { columns: n }))}>{['One', 'Two', 'Three'][n - 1]}</button>)}</div>
            <button type="button" className="btn danger" onClick={() => { commit(M.removeSection(pages, p.id, s.id)); setSel(null); }} data-testid="layout-section-remove">Delete section</button>
            <div className="muted" style={{ fontSize: 12 }}>Its fields go back to the list on the left.</div>
          </div>
        </aside>
      );
    }
    return emptyInspector();
  }

  function emptyInspector() {
    return <aside className="su-card insp" data-testid="layout-inspector"><div className="insp-b"><div className="empty-insp"><b>Pick anything on the page</b>A field, a card, a section or a tab: its settings show here.</div></div></aside>;
  }

  /* ---------- dialogs ---------- */

  function publishDialog() {
    const { note, busy, problems } = pub;
    const warnings = checks.filter((c) => c.level === 'warning');
    const go2 = async () => {
      if (!note.trim()) return;
      setPub({ ...pub, busy: true });
      try {
        await flush();
        const next = await apiFetch<Layout>(`/pageLayouts/${layout!.id}/publish`, json('POST', { note: note.trim() }));
        setLayout({ ...layout!, pages: next.pages, version: next.version });
        clearHistory(); setCmpOn(false); setDlg(null);
        setPub({ note: '', busy: false, problems: [] });
        push('success', `${layout!.name} v${next.version} is live. People see it on their next page load.`);
      } catch (e) {
        const details = (e as { details?: unknown }).details;
        setPub({ note, busy: false, problems: Array.isArray(details) ? (details as Problem[]) : [] });
        push('error', e instanceof Error ? e.message : 'Could not publish.');
      }
    };
    return (
      <Dialog title={`Publish ${layout!.name} v${(layout!.version ?? 0) + 1}`} onClose={() => setDlg(null)} testId="layout-publish-dialog"
        foot={<><button type="button" className="btn btn-ghost" onClick={() => setDlg(null)}>Keep editing</button><span className="sp" /><button type="button" className="btn btn-primary" disabled={busy || !note.trim()} title={note.trim() ? undefined : 'Say what changed first'} onClick={() => void go2()} data-testid="layout-publish-confirm">{busy ? 'Publishing…' : 'Publish'}</button></>}>
        {layout!.pages ? `${plural(comparison.changes.length, 'change')} since v${layout!.version}.` : 'First version of this layout.'} People see it on their next page load.{layout!.pages ? ` You can roll back to v${layout!.version} from Versions.` : ''}
        {layout!.pages && comparison.changes.length > 0 && <ul className="lye-changes">{comparison.changes.slice(0, 30).map((c, i) => <li key={i}>{c}</li>)}</ul>}
        {warnings.length > 0 && <p className="muted" style={{ fontSize: 12.5 }}>{plural(warnings.length, 'check')} to look at, none blocking.</p>}
        {problems.length > 0 && <ul className="lye-changes" role="alert" style={{ color: 'var(--danger-text)' }}>{problems.map((p, i) => <li key={i}>{p.page}: {p.message}</li>)}</ul>}
        <div className="f" style={{ marginTop: 12 }}><label htmlFor="lye-note">What changed</label><textarea id="lye-note" value={note} maxLength={300} onChange={(e) => setPub({ ...pub, note: e.target.value })} placeholder="For example: gold purity on the Security tab" data-testid="layout-publish-note" />{!note.trim() && <small className="muted" data-testid="layout-publish-hint">A short note is needed to publish. It shows in this layout's version history.</small>}</div>
      </Dialog>
    );
  }

  function versionsDialog() {
    const list = versions;
    const restore = async (v: VersionMeta) => {
      try {
        await flush();
        const next = await apiFetch<Layout>(`/pageLayouts/${layout!.id}/versions/${v.id}/restore`, json('POST'));
        if (next.draft) commit(next.draft);
        setSel(null); setDlg(null);
        if (!next.draft?.some((p) => p.id === pageId)) setPageId(next.draft?.[0]?.id ?? '');
        push('success', `v${v.number} is back in the draft. Publish to make it live; Undo takes it back.`);
      } catch (e) { push('error', e instanceof Error ? e.message : 'Could not restore it.'); }
    };
    return (
      <Dialog title="Versions" onClose={() => setDlg(null)} testId="layout-versions-dialog">
        {!list ? <span className="muted">Loading…</span> : !list.length ? <span className="muted">Nothing published yet.</span> : (
          <div className="lye-list">
            {list.map((v) => (
              <div key={v.id} className="vr">
                <span className={`vtag${v.number === layout!.version ? ' cur' : ''}`}>v{v.number}</span>
                <span>{v.note}<small>{v.author} · {when(v.createdAt)}{v.number === layout!.version ? ' · live' : ''}</small></span>
                <button type="button" className="btn btn-small" onClick={() => void restore(v)}>Restore</button>
              </div>
            ))}
          </div>
        )}
        <p className="muted" style={{ fontSize: 12.5, marginBottom: 0 }}>Restore puts that version into the draft. It goes live when you publish.</p>
      </Dialog>
    );
  }

  function removeTabDialog(tabId: string) {
    const t = page!.tabs.find((x) => x.id === tabId);
    if (!t) return null;
    const n = M.tabCount(t);
    return (
      <Dialog title={`Delete the "${t.name}" tab?`} onClose={() => setDlg(null)}
        foot={<><button type="button" className="btn btn-ghost" onClick={() => setDlg(null)}>Keep it</button><span className="sp" /><button type="button" className="btn btn-danger" onClick={() => { commit(M.removeTab(pages, page!.id, t.id)); setSel(null); setDlg(null); push('success', `Tab "${t.name}" deleted. Undo brings it back.`); }} data-testid="layout-tab-remove-confirm">Delete tab</button></>}>
        It holds {isForm ? plural(n, 'field') : plural(n, 'card')}. {isForm ? 'The fields go back to the list on the left, so you can place them on another tab.' : 'The cards go back to the card library.'} Undo brings the tab back.
      </Dialog>
    );
  }

  function removePageDialog(pid: string) {
    const p = pages.find((x) => x.id === pid);
    if (!p) return null;
    const n = p.tabs.reduce((s, t) => s + M.tabCount(t), 0);
    return (
      <Dialog title={`Delete the "${p.name}" page?`} onClose={() => setDlg(null)}
        foot={<><button type="button" className="btn btn-ghost" onClick={() => setDlg(null)}>Keep it</button><span className="sp" /><button type="button" className="btn btn-danger" onClick={() => { commit(M.removePage(pages, p.id)); go(pages.find((x) => x.name === 'Detail')!); setDlg(null); push('success', `Page "${p.name}" deleted. Undo brings it back.`); }} data-testid="layout-page-remove-confirm">Delete page</button></>}>
        It has {plural(p.tabs.length, 'tab')} with {plural(n, 'card')}. People stop seeing this page once you publish. Undo brings it back.
      </Dialog>
    );
  }
}
