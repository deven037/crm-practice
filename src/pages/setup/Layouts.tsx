/**
 * Customise page layout, first screen (design/v3/page-layout.html): a module's layouts as one grid of cards,
 * the New layout / Edit details full-page form, and the Categories page. Opened from the module's ToolBox.
 * "Open" goes to the page editor (LayoutEditor.tsx): pages, tabs, sections, cards, checks and publish.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowUp, Copy, Plus, Star, Trash2 } from 'lucide-react';
import { apiFetch } from '../../data/apiFetch';
import { getAllSync } from '../../data/store';
import { useToast } from '../../components/Toast';
import type { CustomFieldModule, OrgUnit, RecordType, RoleDef } from '../../types';
import { Dialog, ScreenHead, Switch } from './setupBits';
import { moduleName, plural, when } from './setupLogic';
import { isIn, isOwnKey, moduleOf } from '../../modules';
import { ownModules } from '../../ownModule';

interface Category { id: string; module: string; name: string; description: string; color: string; order: number; layouts?: number }
interface LayoutCard {
  id: string; name: string; isDefault: boolean; description?: string; categoryId?: string; products?: string[]; roles?: string[]; branches?: string[];
  active?: boolean; order?: number; version?: number; pages?: { name: string }[] | null; draft?: { name: string }[]; updatedBy?: string; updatedAt?: string;
  usedBy: number; unpublished: boolean;
}
const COLOURS = ['#2f6fe0', '#0f97a8', '#1f9d63', '#6d4fd6', '#d9467a', '#d33a3a', '#c98a12', '#8a93a6'];
const isModule = (m?: string): m is CustomFieldModule => isIn('fields', m);
const json = (method: string, body?: unknown) => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export function Layouts() {
  const { module: m } = useParams();
  const [sp, setSp] = useSearchParams();
  const module: CustomFieldModule = isModule(m) ? m : 'deals';
  const view = sp.get('view');
  const { push } = useToast();
  const [data, setData] = useState<{ categories: Category[]; layouts: LayoutCard[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    apiFetch<{ categories: Category[]; layouts: LayoutCard[] }>(`/pageLayouts/studio/${module}`).then((d) => { setData(d); setErr(null); }).catch((e) => setErr(e instanceof Error ? e.message : 'Layouts could not be loaded.'));
  }, [module]);
  useEffect(load, [load]);
  const go = (v: string | null, id?: string) => { if (v) sp.set('view', v); else sp.delete('view'); if (id) sp.set('id', id); else sp.delete('id'); setSp(sp); };
  const act = async (p: Promise<unknown>, ok: string) => { try { await p; push('success', ok); load(); } catch (e) { push('error', e instanceof Error ? e.message : 'That did not work.'); } };

  const head = (
    <div className="su-crumb"><Link to={moduleOf(module)!.path} className="link"><ArrowLeft size={14} aria-hidden="true" /> {moduleName(module)}</Link><span className="muted"> / ToolBox / Customise page layout</span></div>
  );
  if (isOwnKey(module) && !ownModules().some((m) => m.id === module)) return <div className="su3">{head}<div className="su-card empty"><b>Publish the module first</b>Its page layout is made when you publish. Until then, change its form in <Link className="link" to={`/setup/modules/${module}`}>Setup › Modules</Link>.</div></div>;
  if (err) return <div className="su3">{head}<div className="su-card empty" role="alert"><b>Layouts unavailable</b>{err}</div></div>;
  if (!data) return <div className="su3">{head}<div className="su-card empty" aria-busy="true"><b>Opening layouts…</b></div></div>;
  if (view === 'form') return <div className="su3">{head}<LayoutForm module={module} data={data} editId={sp.get('id')} onDone={() => { load(); go(null); }} /></div>;
  if (view === 'categories') return <div className="su3">{head}<Categories module={module} cats={data.categories} onChange={load} onBack={() => go(null)} /></div>;

  const cats = new Map(data.categories.map((c) => [c.id, c]));
  const list = data.layouts;
  const move = (i: number, d: number) => {
    const ids = list.map((l) => l.id);
    const j = i + d;
    if (j < 0 || j >= ids.length || list[j].isDefault || list[i].isDefault) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void act(apiFetch(`/pageLayouts/order/${module}`, json('PUT', { ids })), 'Order saved. "Choose a layout" shows them in this order.');
  };
  return (
    <div className="su3" data-testid="layouts-page">
      {head}
      <ScreenHead eyebrow={`${moduleName(module)} · ToolBox`} title="Customise page layout"
        text={`Each layout is a set of pages (New/Edit, Detail and more) for ${moduleName(module).toLowerCase()}. People pick one in "Choose a layout" when they create a record, and the record keeps it.`}
        actions={<>
          <button type="button" className="btn" onClick={() => go('categories')} data-testid="layouts-categories"><Plus size={15} aria-hidden="true" />New category</button>
          <button type="button" className="btn btn-primary" onClick={() => go('form')} data-testid="layouts-new"><Plus size={15} aria-hidden="true" />New layout</button>
        </>} />
      <div className="lyg">
        {list.map((l, i) => {
          const c = cats.get(l.categoryId ?? '');
          const pages = (l.draft ?? l.pages ?? []).map((p) => p.name);
          return (
            <section key={l.id} className={`su-card lyc${l.active === false ? ' offc' : ''}`} style={{ ['--c' as string]: c?.color ?? '#8a93a6', animationDelay: `${i * 40}ms` }} data-testid={`layout-${l.id}`}>
              <div className="lyc-top">
                <span className="catchip"><i />{c?.name ?? 'No category'}</span>
                {l.isDefault && <span className="vtag cur" title="Pre-selected on New, and used for import and the API"><Star size={11} aria-hidden="true" /> default</span>}
                {l.unpublished && <span className="vtag dr">{l.pages ? 'draft changes' : 'not published'}</span>}
                {l.active === false && <span className="vtag">switched off</span>}
              </div>
              <h3>{l.name}</h3>
              {l.description && <p className="muted">{l.description}</p>}
              <dl className="lyc-dl">
                <div><dt>Pages</dt><dd>{pages.join(' · ') || '—'}</dd></div>
                <div><dt>For</dt><dd>{[l.roles?.length ? plural(l.roles.length, 'role') : 'every role', l.branches?.length ? plural(l.branches.length, 'branch') : null, l.products?.length ? plural(l.products.length, 'record type') : null].filter(Boolean).join(' · ')}</dd></div>
                <div><dt>Used by</dt><dd>{plural(l.usedBy, 'record')}</dd></div>
                <div><dt>Changed</dt><dd>{l.updatedBy ?? '—'}{l.updatedAt ? `, ${when(l.updatedAt)}` : ''}{l.version ? ` · v${l.version}` : ''}</dd></div>
              </dl>
              <div className="lyc-acts">
                <Link className="btn btn-small" to={`/setup/layouts/${module}/${l.id}`}>Open</Link>
                <button type="button" className="btn btn-small btn-ghost" onClick={() => go('form', l.id)}>Edit details</button>
                <button type="button" className="btn btn-ghost sq" aria-label={`Duplicate ${l.name}`} onClick={() => void act(apiFetch(`/pageLayouts/${l.id}/duplicate`, json('POST')), `${l.name} copied.`)}><Copy size={14} /></button>
                {!l.isDefault && <button type="button" className="btn btn-ghost sq" aria-label={`Make ${l.name} the default`} title="Make default" onClick={() => void act(apiFetch(`/pageLayouts/${l.id}/default`, json('POST')), `${l.name} is the default now.`)}><Star size={14} /></button>}
                {!l.isDefault && <>
                  <button type="button" className="btn btn-ghost sq" aria-label={`Move ${l.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
                  <button type="button" className="btn btn-ghost sq" aria-label={`Move ${l.name} down`} disabled={list[i + 1]?.isDefault !== false} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
                </>}
                <span className="sp" />
                {!l.isDefault && <Switch label={`${l.name} on`} on={l.active !== false} onChange={(v) => void act(apiFetch(`/pageLayouts/${l.id}/active`, json('PUT', { active: v })), v ? `${l.name} is offered again.` : `${l.name} is no longer offered on New.`)} />}
                {!l.isDefault && <DeleteLayout layout={l} onDelete={() => void act(apiFetch(`/pageLayouts/${l.id}`, json('DELETE')), `${l.name} deleted${l.usedBy ? `; ${plural(l.usedBy, 'record')} moved to the default layout` : ''}.`)} />}
              </div>
            </section>
          );
        })}
      </div>
      <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>The arrows set the order of &quot;Choose a layout&quot;; the default always comes last. Switched-off and unpublished layouts are not offered.</p>
    </div>
  );
}

function DeleteLayout({ layout, onDelete }: { layout: LayoutCard; onDelete: () => void }) {
  const [ask, setAsk] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-ghost sq danger" aria-label={`Delete ${layout.name}`} onClick={() => setAsk(true)}><Trash2 size={14} /></button>
      {ask && (
        <Dialog title={`Delete ${layout.name}?`} onClose={() => setAsk(false)}
          foot={<><button className="btn btn-ghost" onClick={() => setAsk(false)}>Keep it</button><span className="sp" /><button className="btn btn-danger" onClick={() => { setAsk(false); onDelete(); }}>Delete layout</button></>}>
          {layout.usedBy ? `${plural(layout.usedBy, 'record')} use it; they move to the default layout. ` : ''}Its versions go too. This cannot be undone.
        </Dialog>
      )}
    </>
  );
}

/* ---------- New layout / Edit details (one full-page form) ---------- */

function LayoutForm({ module, data, editId, onDone }: { module: CustomFieldModule; data: { categories: Category[]; layouts: LayoutCard[] }; editId: string | null; onDone: () => void }) {
  const { push } = useToast();
  const editing = data.layouts.find((l) => l.id === editId);
  const roles = getAllSync<RoleDef>('roleDefs');
  const branches = getAllSync<OrgUnit>('orgUnits').filter((u) => u.kind === 'branch');
  const types = getAllSync<RecordType>('recordTypes').filter((r) => r.module === module && r.active);
  const [f, setF] = useState({
    name: editing?.name ?? '', description: editing?.description ?? '', categoryId: editing?.categoryId ?? data.categories[0]?.id ?? '',
    products: editing?.products ?? [], roles: editing?.roles ?? [], branches: editing?.branches ?? [], isDefault: editing?.isDefault ?? false,
    startFrom: 'basic', pages: ['History'] as string[],
  });
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const toggle = (k: 'products' | 'roles' | 'branches', id: string) => setF({ ...f, [k]: f[k].includes(id) ? f[k].filter((x) => x !== id) : [...f[k], id] });
  const taken = data.layouts.some((l) => l.id !== editing?.id && l.name.toLowerCase() === f.name.trim().toLowerCase());
  const save = async () => {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = 'Give the layout a name.';
    else if (taken) e.name = 'There is already a layout called that.';
    if (!f.categoryId) e.categoryId = 'Choose a category.';
    setErrs(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    const details = { name: f.name.trim(), description: f.description.trim(), categoryId: f.categoryId, products: f.products, roles: f.roles, branches: f.branches, isDefault: f.isDefault };
    try {
      if (editing) await apiFetch(`/pageLayouts/${editing.id}/details`, json('PUT', details));
      else await apiFetch(`/pageLayouts/studio/${module}`, json('POST', { ...details, startFrom: f.startFrom, pages: f.pages }));
      push('success', editing ? 'Details saved.' : `${details.name} made. Open it to design its pages, then publish it.`);
      onDone();
    } catch (er) {
      push('error', er instanceof Error ? er.message : 'Could not save it.');
    } finally { setBusy(false); }
  };
  const chips = (k: 'products' | 'roles' | 'branches', items: { id: string; name: string }[], none: string) => (
    <div className="lyf-chips">{items.length ? items.map((x) => <button key={x.id} type="button" className={`fchip${f[k].includes(x.id) ? ' set' : ''}`} aria-pressed={f[k].includes(x.id)} onClick={() => toggle(k, x.id)}>{x.name}</button>) : <span className="muted">{none}</span>}</div>
  );
  return (
    <section className="su-card panel lyf" aria-label={editing ? 'Edit details' : 'New layout'} data-testid="layout-form">
      <ScreenHead eyebrow={`${moduleName(module)} · layouts`} title={editing ? `Edit details: ${editing.name}` : 'New layout'} text={editing ? 'Changes apply at once. Pages are changed in the layout itself.' : 'Name it and say who it is for. It starts with the pages you pick and is offered on New once published.'} />
      <div className="lyf-grid">
        <div className="f"><label htmlFor="lyname">Layout name *</label><input id="lyname" value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="layout-name" />{errs.name && <span className="err">{errs.name}</span>}</div>
        <div className="f"><label htmlFor="lycat">Category *</label>
          <select id="lycat" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>{data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          {errs.categoryId && <span className="err">{errs.categoryId}</span>}
        </div>
        <div className="f full"><label htmlFor="lydesc">Description</label><input id="lydesc" value={f.description} maxLength={300} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What it is for, shown in Choose a layout" /></div>
        <div className="f full"><span className="flab">Record types it is for</span>{chips('products', types, `${moduleName(module)} has no record types; it is for every record.`)}</div>
        <div className="f full"><span className="flab">Who can choose it (none ticked: everyone)</span>{chips('roles', roles, 'No roles.')}</div>
        <div className="f full"><span className="flab">Branches (none ticked: every branch)</span>{chips('branches', branches, 'No branches yet (Setup › Branches & teams).')}</div>
        {!editing && (<>
          <div className="f"><label htmlFor="lyfrom">Start from</label>
            <select id="lyfrom" value={f.startFrom} onChange={(e) => setF({ ...f, startFrom: e.target.value })}>
              <option value="basic">Basic: the required fields and a standard record page</option>
              {data.layouts.map((l) => <option key={l.id} value={l.id}>A copy of {l.name}</option>)}
            </select>
          </div>
          <div className="f"><span className="flab">Pages (New/Edit and Detail are always there)</span>
            <div className="lyf-chips">
              {f.pages.map((p) => <span key={p} className="fchip set">{p}<button type="button" aria-label={`Remove ${p}`} onClick={() => setF({ ...f, pages: f.pages.filter((x) => x !== p) })}>×</button></span>)}
              <input aria-label="Add a page" placeholder="Add a page, e.g. Credit review" value={extra} maxLength={60} onChange={(e) => setExtra(e.target.value)}
                onKeyDown={(e) => { const v = extra.trim(); if (e.key === 'Enter' && v && !['new/edit', 'detail', ...f.pages.map((x) => x.toLowerCase())].includes(v.toLowerCase())) { setF({ ...f, pages: [...f.pages, v] }); setExtra(''); } }} />
            </div>
          </div>
        </>)}
        <div className="sw-row full"><span>Default layout for {moduleName(module).toLowerCase()} <span className="muted" style={{ fontSize: 12 }}>· pre-selected on New, used for import and the API{editing?.isDefault ? '; make another layout the default to change this' : ''}</span></span>
          <Switch label="Default layout" on={f.isDefault} disabled={editing?.isDefault} onChange={(v) => setF({ ...f, isDefault: v })} /></div>
      </div>
      <div className="lyf-foot"><button type="button" className="btn btn-ghost" onClick={onDone}>Cancel</button><span className="sp" /><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()} data-testid="layout-save">{busy ? 'Saving…' : editing ? 'Save details' : 'Make the layout'}</button></div>
    </section>
  );
}

/* ---------- Categories (the only place a category is made) ---------- */

function Categories({ module, cats, onChange, onBack }: { module: CustomFieldModule; cats: Category[]; onChange: () => void; onBack: () => void }) {
  const { push } = useToast();
  const [rows, setRows] = useState<Category[]>(cats);
  const [form, setForm] = useState({ name: '', description: '', color: COLOURS[0] });
  const [del, setDel] = useState<Category | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const reload = useCallback(() => apiFetch<Category[]>(`/layoutCategories/${module}`).then(setRows).catch(() => undefined), [module]);
  useEffect(() => { void reload(); }, [reload]);
  const run = async (p: Promise<unknown>, ok: string) => { try { await p; push('success', ok); await reload(); onChange(); } catch (e) { push('error', e instanceof Error ? e.message : 'That did not work.'); } };
  const add = () => form.name.trim() && run(apiFetch('/layoutCategories', json('POST', { module, ...form, name: form.name.trim() })), `${form.name.trim()} added.`).then(() => setForm({ name: '', description: '', color: COLOURS[(rows.length + 1) % COLOURS.length] }));
  const move = (i: number, d: number) => { const ids = rows.map((r) => r.id); const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; void run(apiFetch(`/layoutCategories/order/${module}`, json('PUT', { ids })), 'Order saved.'); };
  return (
    <section className="su-card panel" data-testid="layout-categories">
      <ScreenHead eyebrow={`${moduleName(module)} · layouts`} title="Categories" text={'Every layout is in one category; "Choose a layout" shows layouts under these headings, in this order.'}
        actions={<button type="button" className="btn" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />Back to layouts</button>} />
      <div className="lyk">
        {rows.map((c, i) => (
          <div key={c.id} className="lyk-row" style={{ ['--c' as string]: c.color }}>
            <span className="catchip"><i />{c.name}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>{c.description || '—'} · {plural(c.layouts ?? 0, 'layout')}</span>
            <span className="sp" />
            <button type="button" className="btn btn-ghost sq" aria-label={`Move ${c.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
            <button type="button" className="btn btn-ghost sq" aria-label={`Move ${c.name} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
            <button type="button" className="btn btn-ghost sq danger" aria-label={`Delete ${c.name}`} disabled={rows.length <= 1} onClick={() => { setDel(c); setMoveTo(rows.find((r) => r.id !== c.id)?.id ?? ''); }}><Trash2 size={14} /></button>
          </div>
        ))}
      </div>
      <div className="lyk-new">
        <input aria-label="Category name" placeholder="New category, e.g. Retail loans" value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && void add()} data-testid="category-name" />
        <input aria-label="Category description" placeholder="Description (optional)" value={form.description} maxLength={300} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <span className="lyk-cols" role="radiogroup" aria-label="Colour">{COLOURS.map((c) => <button key={c} type="button" role="radio" aria-checked={form.color === c} aria-label={c} style={{ ['--c' as string]: c }} onClick={() => setForm({ ...form, color: c })} />)}</span>
        <button type="button" className="btn btn-primary" disabled={!form.name.trim()} onClick={() => void add()} data-testid="category-add"><Plus size={14} aria-hidden="true" />Add</button>
      </div>
      {del && (
        <Dialog title={`Delete ${del.name}?`} onClose={() => setDel(null)}
          foot={<><button className="btn btn-ghost" onClick={() => setDel(null)}>Keep it</button><span className="sp" /><button className="btn btn-danger" onClick={() => { const c = del; setDel(null); void run(apiFetch(`/layoutCategories/${c.id}`, json('DELETE', { moveTo })), `${c.name} deleted.`); }}>Delete category</button></>}>
          Its {plural(del.layouts ?? 0, 'layout')} move to
          <select aria-label="Move its layouts to" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} style={{ margin: '0 6px' }}>{rows.filter((r) => r.id !== del.id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>.
        </Dialog>
      )}
    </section>
  );
}
