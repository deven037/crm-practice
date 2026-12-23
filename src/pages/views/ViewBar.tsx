/**
 * Above every list: the views dropdown (Standard, My views, Shared with me), the ⋯ menu (Create view first),
 * the view's conditions as chips, the "changed" bar and the filter panel (design/v3/saved-views.html).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronDown, Copy, Eye, Filter, Layers, List, Lock, MoreHorizontal, Pencil, Plus, Search, Settings2, Share2, Star, Trash2, User as UserIcon, X } from 'lucide-react';
import { getAllSync } from '../../data/store';
import { useToast } from '../../components/Toast';
import { Modal } from '../../components/Modal';
import type { OrgUnit, RoleDef } from '../../types';
import { ownModule, showsAs } from '../../ownModule';
import { CondRows } from './CondRows';
import {
  Ctx, MODS, Me, Rec, SavedView, Show, VField, ViewBody, ViewModule, applyView, condText, fieldIn, firstGroupField, groupable, layoutsOf, logicWords, showName, toBody,
} from './viewLogic';
import { viewState, viewsApi } from './viewStore';

export function shareText(v: SavedView, meId: string): string {
  if (v.std) return 'Everyone';
  if (v.share.mode === 'me') return v.ownerId === meId ? 'Only you' : `Only ${v.ownerName}`;
  if (v.share.mode === 'all') return 'Everyone in the bank';
  const roles = getAllSync<RoleDef>('roleDefs');
  const units = getAllSync<OrgUnit>('orgUnits');
  const r = v.share.roles.map((id) => roles.find((x) => x.id === id)?.name ?? 'Removed role').join(', ') || 'No role yet';
  return `${r} · ${v.share.branches.length ? v.share.branches.map((id) => units.find((u) => u.id === id)?.name ?? 'Removed branch').join(', ') : 'all branches'}`;
}
export const canEdit = (v: SavedView, me: Me) => !v.std && (v.ownerId === me.id || me.role === 'admin');
export const whyNot = (v: SavedView) => (v.std ? 'Standard views can be copied, not changed' : `Only ${v.ownerName} or an admin can change it`);

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  return ref;
}

interface Props {
  mod: ViewModule; me: Me; list: SavedView[]; saved: SavedView; view: ViewBody; fields: VField[]; count: number; dirty: boolean;
  rowsAll: Rec[]; ctx: Ctx; onPick: (id: string) => void; onDraft: (v: ViewBody | null) => void;
}

export function ViewBar({ mod, me, list, saved, view, fields, count, dirty, rowsAll, ctx, onPick, onDraft }: Props) {
  const navigate = useNavigate();
  const { push } = useToast();
  const [open, setOpen] = useState<'views' | 'more' | null>(null);
  const [q, setQ] = useState('');
  const [panel, setPanel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const close = () => setOpen(null);
  const pickRef = useOutside(open === 'views', close);
  const moreRef = useOutside(open === 'more', close);
  const s = viewState();
  const m = MODS[mod];
  // A module the bank made shows only what its builder switched on.
  const own = ownModule(mod);
  const shows: Show[] = own ? showsAs(own) : ['page', 'table', 'board'];
  const views = own?.cfg.views ?? true;
  const layouts = layoutsOf(mod);
  const editable = canEdit(saved, me);
  const isDefault = s.prefs.defaults[mod] === saved.id;
  const back = encodeURIComponent(`${m.path}`);

  const counts = useMemo(() => (open === 'views' ? Object.fromEntries(list.map((v) => [v.id, applyView(v, fields, rowsAll, ctx).length])) : {}), [open, list, rowsAll]);
  const found = list.filter((v) => !q.trim() || v.name.toLowerCase().includes(q.trim().toLowerCase()));
  const groups: [string, SavedView[]][] = [
    ['Standard', found.filter((v) => v.std)],
    ['My views', found.filter((v) => !v.std && v.ownerId === me.id)],
    [me.role === 'admin' ? 'Other people’s views' : 'Shared with me', found.filter((v) => !v.std && v.ownerId !== me.id)],
  ];

  const go = (to: string) => { close(); navigate(to); };
  const saveChanges = async () => {
    setBusy(true);
    try {
      await viewsApi.save(saved.id, toBody({ ...saved, ...view, name: saved.name, desc: saved.desc, share: saved.share, mod }));
      onDraft(null);
      push('success', `Saved “${saved.name}”.`);
    } catch (e) {
      push('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const toggleDefault = async () => {
    close();
    try {
      await viewsApi.setDefault(mod, isDefault ? null : saved.id);
      push('success', isDefault ? `${m.name} opens on the standard view again.` : `${m.name} will open on “${saved.name}”.`);
    } catch (e) {
      push('error', (e as Error).message);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await viewsApi.remove(saved.id);
      setConfirm(false);
      onPick(list.find((v) => v.std)?.id ?? list[0].id);
      push('success', `Deleted “${saved.name}”.`);
    } catch (e) {
      push('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const look = (show: Show) => onDraft({ ...view, show, group: show === 'board' && !groupable(fieldIn(fields, view.group)) ? firstGroupField(fields) : view.group });
  const removeCond = (i: number) => onDraft({ ...view, conds: view.conds.filter((_, j) => j !== i), logic: view.logic === 'custom' ? 'all' : view.logic });

  const item = (icon: JSX.Element, label: string, run: () => void, off: string | false = false, id?: string) => (
    <button type="button" role="menuitem" className="sv-it" disabled={!!off} title={off || undefined} onClick={run} data-testid={id}>
      {icon}<span className="t">{label}{off && <small>{off}</small>}</span>
    </button>
  );
  const ownerLine = saved.std ? 'Standard view' : saved.ownerId === me.id ? shareText(saved, me.id) : `Shared by ${saved.ownerName}`;

  return (
    <div className="sv-wrap" data-testid="view-bar">
      <div className="sv-bar">
        {views ? <div className="sv-pick" ref={pickRef}>
          <button type="button" className="sv-vbtn" aria-haspopup="menu" aria-expanded={open === 'views'} onClick={() => setOpen(open === 'views' ? null : 'views')} data-testid="view-picker">
            <List size={18} aria-hidden="true" />
            <span className="nm">{saved.name}</span>
            <small>{count}</small>
            <ChevronDown size={18} aria-hidden="true" />
          </button>
          {open === 'views' && (
            <div className="sv-pop" role="menu" aria-label={`${m.name} views`}>
              <label className="sv-qs"><Search size={15} aria-hidden="true" /><input type="search" className="input" placeholder="Find a view" aria-label="Find a view" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></label>
              {groups.filter(([, vs]) => vs.length).map(([name, vs]) => (
                <div key={name} role="group" aria-label={name}>
                  <div className="sv-grp">{name}</div>
                  {vs.map((v) => (
                    <button key={v.id} type="button" role="menuitemradio" aria-checked={v.id === saved.id} className="sv-it" aria-current={v.id === saved.id} onClick={() => { close(); setQ(''); onPick(v.id); }}>
                      {v.std ? <Lock size={15} /> : v.ownerId === me.id ? <UserIcon size={15} /> : <Share2 size={15} />}
                      <span className="t">{v.name}{!v.std && <small>{v.ownerId === me.id ? shareText(v, me.id) : `Shared by ${v.ownerName}`}</small>}</span>
                      {s.prefs.defaults[mod] === v.id && <Star size={14} className="sv-star" aria-label="Your default" />}
                      <span className="n">{counts[v.id] ?? ''}</span>
                    </button>
                  ))}
                </div>
              ))}
              {!found.length && <p className="sv-hint" style={{ padding: '8px 10px' }}>No view is called that.</p>}
              <hr />
              {item(<Plus size={16} />, 'Create view', () => go(`/views/new?mod=${mod}&back=${back}`), false, 'view-create')}
              {item(<Settings2 size={16} />, 'Manage views', () => go(`/views?mod=${mod}`))}
            </div>
          )}
        </div> : <span />}
        <div className="sv-tools">
          {shows.length > 1 && <div className="sv-seg" role="group" aria-label="Show as">
            {shows.map((sh) => (
              <button key={sh} type="button" aria-pressed={view.show === sh} onClick={() => look(sh)} title={sh === 'page' ? `This page’s own ${m.look}, with its tools` : undefined}>
                {sh === 'page' ? 'Page' : sh === 'table' ? 'Table' : 'Board'}
              </button>
            ))}
          </div>}
          {(own?.cfg.filter ?? true) && <button type="button" className={`btn sv-fbtn${panel ? ' on' : ''}`} aria-expanded={panel} onClick={() => setPanel(!panel)} data-testid="view-filter">
            <Filter size={15} /> Filter{view.conds.length ? ` · ${view.conds.length}` : ''}
          </button>}
          {views && <div className="sv-pick" ref={moreRef}>
            <button type="button" className="icon-btn sv-more-btn" aria-label="View options" aria-haspopup="menu" aria-expanded={open === 'more'} onClick={() => setOpen(open === 'more' ? null : 'more')} data-testid="view-more">
              <MoreHorizontal size={20} />
            </button>
            {open === 'more' && (
              <div className="sv-pop r" role="menu" aria-label="View options">
                {item(<Plus size={16} />, 'Create view', () => go(`/views/new?mod=${mod}&back=${back}`), false, 'view-more-create')}
                <hr />
                {item(<Pencil size={16} />, 'Edit this view', () => go(`/views/${saved.id}/edit?back=${back}`), !editable && whyNot(saved))}
                {item(<Copy size={16} />, 'Copy as a new view', () => go(`/views/new?mod=${mod}&copy=${saved.id}&back=${back}`))}
                {item(<Share2 size={16} />, 'Share this view', () => go(`/views/${saved.id}/edit?back=${back}#sv-share`), !editable ? whyNot(saved) : !s.canShare && 'Your role can keep views only for yourself')}
                {item(<Star size={16} />, isDefault ? 'Stop opening on this view' : 'Make it my default', toggleDefault)}
                {item(<Settings2 size={16} />, 'Manage views', () => go(`/views?mod=${mod}`))}
                <hr />
                {item(<Trash2 size={16} />, 'Delete this view', () => { close(); setConfirm(true); }, !editable && whyNot(saved))}
              </div>
            )}
          </div>}
        </div>
      </div>

      {views && <div className="sv-meta">
        <span>{saved.std ? <Lock size={13} /> : saved.ownerId === me.id ? <UserIcon size={13} /> : <Share2 size={13} />}{ownerLine}</span>
        {layouts.length > 0 && <span><Layers size={13} />{view.layouts.length ? view.layouts.join(', ') : 'All layouts'}</span>}
        <span><Eye size={13} />{showName(view)}</span>
        {isDefault && <span><Star size={13} className="sv-star" />Your default</span>}
        {saved.desc && <span className="sv-desc">{saved.desc}</span>}
      </div>}

      {(view.conds.length > 0 || view.layouts.length > 0) && (
        <div className="sv-cbar" aria-label="What this view shows">
          {view.layouts.map((l) => (
            <span className="sv-cchip lay" key={`l-${l}`}>Layout: {l}<button type="button" aria-label={`Remove layout ${l}`} onClick={() => onDraft({ ...view, layouts: view.layouts.filter((x) => x !== l) })}><X size={13} /></button></span>
          ))}
          {view.conds.length > 1 && <span className="sv-lg">{logicWords(view)}</span>}
          {view.conds.map((c, i) => (
            <span className={`sv-cchip${fieldIn(fields, c.f) ? '' : ' gone'}`} key={i}>
              {view.conds.length > 1 && <span className="no">{i + 1}</span>}{condText(fields, c)}
              <button type="button" aria-label={`Remove condition ${i + 1}`} onClick={() => removeCond(i)}><X size={13} /></button>
            </span>
          ))}
        </div>
      )}

      {dirty && (
        <div className="sv-dirty" role="status" data-testid="view-changed">
          <span>You changed this view. The changes stay while you are in {m.name}.</span>
          <button type="button" className="btn" onClick={() => onDraft(null)}>Put back</button>
          <button type="button" className="btn" onClick={() => go(`/views/new?mod=${mod}&from=draft&back=${back}`)} data-testid="view-save-new">Save as new view</button>
          {editable && <button type="button" className="btn btn-primary" disabled={busy} onClick={saveChanges} data-testid="view-save"><Check size={15} /> Save</button>}
        </div>
      )}

      {panel && (
        <div className="card sv-fpanel" data-testid="view-filter-panel">
          {layouts.length > 1 && (
            <div className="sv-f">
              <span className="sv-fl">Layouts <small>none picked means every layout</small></span>
              <div className="sv-chips" role="group" aria-label="Layouts">
                {layouts.map((l) => {
                  const on = view.layouts.includes(l.name);
                  return <button key={l.id} type="button" className="sv-chip" aria-pressed={on} onClick={() => onDraft({ ...view, layouts: on ? view.layouts.filter((x) => x !== l.name) : [...view.layouts, l.name] })}>{l.name}</button>;
                })}
              </div>
            </div>
          )}
          <CondRows fields={fields} view={view} onChange={(c) => onDraft({ ...view, ...c })} testId="filter-cond" />
          <div className="sv-fpanel-foot"><button type="button" className="btn" onClick={() => setPanel(false)}>Done</button></div>
        </div>
      )}

      {confirm && (
        <Modal title={`Delete “${saved.name}”?`} onClose={() => setConfirm(false)} footer={<>
          <button type="button" className="btn" onClick={() => setConfirm(false)}>Keep it</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={remove} data-testid="view-delete-confirm">Delete view</button>
        </>}>
          <p>{saved.share.mode === 'me' ? 'It goes for good.' : `Everyone it is shared with loses it (${shareText(saved, me.id)}).`} People who opened {m.name} on it go back to the standard view. Records are not touched.</p>
        </Modal>
      )}
    </div>
  );
}
