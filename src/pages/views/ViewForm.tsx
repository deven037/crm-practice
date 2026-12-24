/** New view / Edit view: every choice a view needs, with a live preview and checks (design/v3/saved-views.html, screen 3). */
import { ownModule, showsAs } from '../../ownModule';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Plus, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { getAllSync } from '../../data/store';
import { useToast } from '../../components/Toast';
import type { OrgUnit, RoleDef } from '../../types';
import { CondRows } from './CondRows';
import { ViewBoard, ViewTable } from './ViewBody';
import {
  MODS, Me, Rec, SavedView, Show, VIEW_LIMITS, viewModules, ViewBody, ViewModule, applyView, blankView, fieldIn, fieldLabel, firstGroupField,
  groupable, isViewModule, layoutsOf, numeric, teamOf, toBody, viewChecks, viewFields,
} from './viewLogic';
import { loadViews, session, subscribe, viewState, viewsApi, viewsFor } from './viewStore';
import { canEdit } from './ViewBar';

const fieldName = (f: { label: string; layouts?: string[] }) => (f.layouts ? `${f.label} (${f.layouts.join(', ')})` : f.label);

function Sec({ n, id, title, text, children }: { n: number; id: string; title: string; text: string; children: React.ReactNode }) {
  return (
    <section className="card sv-sec" id={id} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}><i>{n}</i>{title}</h3>
      <p>{text}</p>
      {children}
    </section>
  );
}

export function ViewForm() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { push } = useToast();
  const [, setTick] = useState(0);
  const [draft, setDraft] = useState<ViewBody | null>(null);
  const [myDefault, setMyDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  useEffect(() => { const off = subscribe(() => setTick((t) => t + 1)); loadViews(); return off; }, []);

  const s = viewState();
  const me: Me = { id: user?.id ?? '', role: user?.role ?? 'viewer', roleId: user?.roleId, branchId: user?.branchId ?? null };
  const qmod = params.get('mod');
  const editing: SavedView | undefined = id ? s.views.find((v) => v.id === id) : undefined;
  const back = params.get('back') || null;

  // The starting point: the view being edited, a copy, the list's unsaved changes, or a blank view.
  useEffect(() => {
    if (draft || !s.loaded) return;
    if (id) {
      if (!editing) return;
      setDraft(toBody(editing));
      setMyDefault(s.prefs.defaults[editing.mod] === editing.id);
      return;
    }
    const mod: ViewModule = isViewModule(qmod) ? qmod : 'leads';
    const copyId = params.get('copy');
    const from = copyId ? viewsFor(mod, me, s).find((v) => v.id === copyId) : undefined;
    if (from) setDraft({ ...toBody(from), name: `${from.name} (copy)`, share: { mode: 'me', roles: [], branches: [], isDefault: false } });
    else if (params.get('from') === 'draft' && session.drafts[mod]) setDraft({ ...toBody(session.drafts[mod]!), name: '', desc: '', share: { mode: 'me', roles: [], branches: [], isDefault: false } });
    else setDraft(blankView(mod));
  }, [s.loaded, editing?.id]);
  useEffect(() => {
    if (draft && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [!!draft]);

  const mod = draft?.mod ?? 'leads';
  const fields = useMemo(() => viewFields(mod), [mod, s.loaded]);
  const rows = useMemo(() => getAllSync<Rec>(mod), [mod]);
  const ctx = useMemo(() => ({ me, team: teamOf(me) }), [me.id]);
  const matched = useMemo(() => (draft ? applyView(draft, fields, rows, ctx) : []), [draft, fields, rows, ctx]);

  if (!s.loaded) return <p className="sv-hint">Loading views…</p>;
  if (id && !editing) return <div className="sv-empty card"><b>This view is gone, or it is not shared with you.</b><Link className="btn" to="/views">Back to views</Link></div>;
  if (editing && !canEdit(editing, me)) return <div className="sv-empty card"><b>Only {editing.ownerName} or an admin can change “{editing.name}”.</b><Link className="btn" to={`/views/new?mod=${editing.mod}&copy=${editing.id}`}>Copy it instead</Link></div>;
  if (!draft) return null;

  const m = MODS[mod];
  const d = draft;
  const put = (o: Partial<ViewBody>) => setDraft({ ...d, ...o });
  const layouts = layoutsOf(mod);
  const roles = getAllSync<RoleDef>('roleDefs');
  const branches = getAllSync<OrgUnit>('orgUnits').filter((u) => u.kind === 'branch');
  const mine = s.views.filter((v) => v.ownerId === (editing?.ownerId ?? me.id));
  const checks = viewChecks(d, fields, { selfId: editing?.id ?? null, mine, canShare: s.canShare, canShareAll: s.canShareAll });
  const groupFields = fields.filter(groupable);
  const numFields = fields.filter((f) => numeric(f));
  const sortable = fields;
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const moveCol = (i: number, by: number) => { const c = [...d.cols]; const [x] = c.splice(i, 1); c.splice(i + by, 0, x); put({ cols: c }); };
  const leave = () => navigate(back ?? `/views?mod=${mod}`);

  const save = async () => {
    setTried(true);
    if (checks.errors.length) return;
    setBusy(true);
    try {
      const body = toBody({ ...d, name: d.name.trim(), desc: d.desc.trim(), share: { ...d.share, isDefault: d.share.mode !== 'me' && d.share.isDefault } });
      const v = editing ? await viewsApi.save(editing.id, body) : await viewsApi.create(body);
      const wasDefault = s.prefs.defaults[mod] === v.id;
      if (myDefault !== wasDefault) await viewsApi.setDefault(mod, myDefault ? v.id : null);
      session.last[mod] = v.id;
      delete session.drafts[mod];
      push('success', editing ? `Saved “${v.name}”.` : `Made “${v.name}”. ${m.name} now shows it.`);
      navigate(back ?? m.path);
    } catch (e) {
      push('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sv-page sv-form-page" data-testid="view-form">
      <div className="page-header">
        <div>
          <h1>{editing ? `Edit “${editing.name}”` : 'New view'}</h1>
          <p className="page-subtitle">A view picks which {m.name.toLowerCase()} show, how they are ordered and who can pick it. It never shows more than a person’s role allows.</p>
        </div>
      </div>
      <nav className="sv-jump" aria-label="Sections">
        {[['sv-basics', 'Basics'], ['sv-layout', 'Layout and look'], ['sv-conds', 'Conditions'], ['sv-cols', 'Columns'], ['sv-sort', 'Sort and totals'], ['sv-share', 'Sharing']].map(([h, n]) => <a key={h} href={`#${h}`} onClick={(e) => { e.preventDefault(); document.getElementById(h)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>{n}</a>)}
      </nav>

      <div className="sv-form">
        <div>
          <Sec n={1} id="sv-basics" title="Basics" text="A short name people will recognise in the views list.">
            <div className="sv-g2">
              <div className="sv-f">
                <label className="sv-fl" htmlFor="vf-name">Name</label>
                <input id="vf-name" className="input" maxLength={60} value={d.name} onChange={(e) => put({ name: e.target.value })} placeholder="For example Gold loans over 25 g" aria-invalid={tried && !d.name.trim()} data-testid="vf-name" />
              </div>
              <div className="sv-f">
                <label className="sv-fl" htmlFor="vf-mod">Module</label>
                <select id="vf-mod" className="input" value={mod} disabled={!!editing} onChange={(e) => setDraft({ ...blankView(e.target.value as ViewModule), name: d.name, desc: d.desc })}>
                  {viewModules().map((k) => <option key={k} value={k}>{MODS[k].name}</option>)}
                </select>
              </div>
            </div>
            <div className="sv-f">
              <label className="sv-fl" htmlFor="vf-desc">Description <small>optional</small></label>
              <input id="vf-desc" className="input" maxLength={200} value={d.desc} onChange={(e) => put({ desc: e.target.value })} placeholder="What it is for, in a sentence" />
            </div>
          </Sec>

          <Sec n={2} id="sv-layout" title="Layout and look" text={layouts.length ? 'Pick layouts to show only records made with them; their own fields become usable below.' : 'How the list shows.'}>
            {layouts.length > 0 && (
              <div className="sv-f">
                <span className="sv-fl">Layouts <small>none picked means every layout</small></span>
                <div className="sv-chips" role="group" aria-label="Layouts">
                  {layouts.map((l) => <button key={l.id} type="button" className="sv-chip" aria-pressed={d.layouts.includes(l.name)} onClick={() => put({ layouts: toggle(d.layouts, l.name) })}>{l.name}</button>)}
                </div>
                {d.layouts.length === 1 && <p className="sv-hint">New {m.one} from this view opens the {d.layouts[0]} form.</p>}
              </div>
            )}
            <div className="sv-f">
              <span className="sv-fl">Show as</span>
              {(ownModule(d.mod) ? showsAs(ownModule(d.mod)!) : (['page', 'table', 'board'] as Show[])).map((sh) => (
                <label className="sv-opt" key={sh}>
                  <input type="radio" name="vf-show" checked={d.show === sh} onChange={() => put({ show: sh, group: sh === 'board' && !groupable(fieldIn(fields, d.group)) ? firstGroupField(fields) : d.group })} />
                  <span><b>{sh === 'page' ? `${m.name} page` : sh === 'table' ? 'Table' : 'Board'}</b><small>{sh === 'page' ? `The page’s own ${m.look}, with its tools; this view decides which ${m.name.toLowerCase()} show.` : sh === 'table' ? 'The columns you pick below, with groups and totals.' : 'Columns by a picklist or owner, a card per record.'}</small></span>
                </label>
              ))}
            </div>
            {d.show !== 'page' && (
              <div className="sv-f">
                <label className="sv-fl" htmlFor="vf-group">{d.show === 'board' ? 'Board columns by' : 'Group rows by'}</label>
                <select id="vf-group" className="input" value={d.group} onChange={(e) => put({ group: e.target.value })}>
                  {d.show === 'table' && <option value="">No grouping</option>}
                  {groupFields.map((f) => <option key={f.key} value={f.key}>{fieldName(f)}</option>)}
                </select>
              </div>
            )}
          </Sec>

          <Sec n={3} id="sv-conds" title="Conditions" text={`Which ${m.name.toLowerCase()} show. Leave empty for every one you can open.`}>
            <CondRows fields={fields} view={d} onChange={(c) => put(c)} testId="vf-cond" />
          </Sec>

          <Sec n={4} id="sv-cols" title="Columns" text={d.show === 'page' ? `Used when the list shows as a table or board, and for exports later. The ${m.name} page keeps its own columns.` : d.show === 'board' ? 'The first two besides the name show on each card.' : 'In this order, left to right.'}>
            {d.cols.map((k, i) => (
              <div className="sv-colrow" key={k}>
                <span className="no">{i + 1}</span>
                <span>{fieldLabel(fields, k)}{fieldIn(fields, k)?.layouts && <small>{fieldIn(fields, k)!.layouts!.join(', ')} only</small>}</span>
                <button type="button" className="icon-btn" aria-label={`Move ${fieldLabel(fields, k)} left`} disabled={i === 0} onClick={() => moveCol(i, -1)}><ArrowUp size={15} /></button>
                <button type="button" className="icon-btn" aria-label={`Move ${fieldLabel(fields, k)} right`} disabled={i === d.cols.length - 1} onClick={() => moveCol(i, 1)}><ArrowDown size={15} /></button>
                <button type="button" className="icon-btn" aria-label={`Remove column ${fieldLabel(fields, k)}`} onClick={() => put({ cols: d.cols.filter((x) => x !== k), totals: d.totals.filter((x) => x !== k) })}><X size={15} /></button>
              </div>
            ))}
            <div className="sv-f sv-addcol">
              <select className="input" aria-label="Add a column" value="" disabled={d.cols.length >= VIEW_LIMITS.cols} onChange={(e) => e.target.value && put({ cols: [...d.cols, e.target.value] })} data-testid="vf-addcol">
                <option value="">{d.cols.length >= VIEW_LIMITS.cols ? `${VIEW_LIMITS.cols} columns is the most` : 'Add a column…'}</option>
                {fields.filter((f) => !d.cols.includes(f.key)).map((f) => <option key={f.key} value={f.key}>{fieldName(f)}</option>)}
              </select>
            </div>
          </Sec>

          <Sec n={5} id="sv-sort" title="Sort and totals" text="The order rows come in, and the numbers added up at the foot of the table and each group.">
            {(['sort', 'then'] as const).map((k) => (
              <div className="sv-g2" key={k}>
                <div className="sv-f">
                  <label className="sv-fl" htmlFor={`vf-${k}`}>{k === 'sort' ? 'Sort by' : 'Then by'}</label>
                  <select id={`vf-${k}`} className="input" value={d[k].f} onChange={(e) => put({ [k]: { ...d[k], f: e.target.value } })}>
                    <option value="">{k === 'sort' ? 'The page’s own order' : 'Nothing else'}</option>
                    {sortable.map((f) => <option key={f.key} value={f.key}>{fieldName(f)}</option>)}
                  </select>
                </div>
                <div className="sv-f">
                  <span className="sv-fl">Direction</span>
                  <div className="sv-seg" role="group" aria-label={`${k === 'sort' ? 'Sort' : 'Then'} direction`}>
                    {(['asc', 'desc'] as const).map((dir) => <button key={dir} type="button" disabled={!d[k].f} aria-pressed={d[k].dir === dir} onClick={() => put({ [k]: { ...d[k], dir } })}>{dir === 'asc' ? 'A to Z, low to high, oldest first' : 'Z to A, high to low, newest first'}</button>)}
                  </div>
                </div>
              </div>
            ))}
            <div className="sv-f">
              <span className="sv-fl">Totals <small>numbers and money</small></span>
              {numFields.length ? (
                <div className="sv-chips" role="group" aria-label="Totals">
                  {numFields.map((f) => <button key={f.key} type="button" className="sv-chip" aria-pressed={d.totals.includes(f.key)} disabled={!d.totals.includes(f.key) && d.totals.length >= VIEW_LIMITS.totals} onClick={() => put({ totals: toggle(d.totals, f.key) })}>{fieldName(f)}</button>)}
                </div>
              ) : <p className="sv-hint">{m.name} have no number fields to add up.</p>}
            </div>
          </Sec>

          <Sec n={6} id="sv-share" title="Sharing and default" text={`Who can pick this view. People still only see the ${m.name.toLowerCase()} their role lets them open; a view never shows more.`}>
            <label className="sv-opt"><input type="radio" name="vf-share" checked={d.share.mode === 'me'} onChange={() => put({ share: { ...d.share, mode: 'me', isDefault: false } })} /><span><b>Only me</b><small>It shows under My views, for you alone.</small></span></label>
            <label className="sv-opt"><input type="radio" name="vf-share" checked={d.share.mode === 'some'} disabled={!s.canShare} onChange={() => put({ share: { ...d.share, mode: 'some' } })} data-testid="vf-share-some" /><span><b>Chosen roles and branches</b><small>{s.canShare ? 'For example sales reps in one branch.' : 'Managers and admins can share views.'}</small></span></label>
            {d.share.mode === 'some' && (
              <div className="sv-shr">
                <div className="sv-f"><span className="sv-fl">Roles</span><div className="sv-chips" role="group" aria-label="Share with roles">{roles.map((r) => <button key={r.id} type="button" className="sv-chip" aria-pressed={d.share.roles.includes(r.id)} onClick={() => put({ share: { ...d.share, roles: toggle(d.share.roles, r.id) } })}>{r.name}</button>)}</div></div>
                {branches.length > 0 && <div className="sv-f"><span className="sv-fl">Branches <small>none picked means every branch</small></span><div className="sv-chips" role="group" aria-label="Share with branches">{branches.map((b) => <button key={b.id} type="button" className="sv-chip" aria-pressed={d.share.branches.includes(b.id)} onClick={() => put({ share: { ...d.share, branches: toggle(d.share.branches, b.id) } })}>{b.name}</button>)}</div></div>}
              </div>
            )}
            <label className="sv-opt"><input type="radio" name="vf-share" checked={d.share.mode === 'all'} disabled={!s.canShareAll} onChange={() => put({ share: { ...d.share, mode: 'all' } })} /><span><b>Everyone in the bank</b><small>{s.canShareAll ? `Every person who can open ${m.name}.` : 'Only admins can share with the whole bank.'}</small></span></label>
            {d.share.mode !== 'me' && (
              <label className="sv-chk"><input type="checkbox" checked={d.share.isDefault} onChange={(e) => put({ share: { ...d.share, isDefault: e.target.checked } })} /><span><b>Open {m.name} on this view for them</b><small>Until they pick their own default.</small></span></label>
            )}
            <label className="sv-chk"><input type="checkbox" checked={myDefault} onChange={(e) => setMyDefault(e.target.checked)} data-testid="vf-my-default" /><span><b>Make it my default</b><small>{m.name} opens on this view for you.</small></span></label>
          </Sec>
        </div>

        <aside className="card sv-prev" aria-label="Preview">
          <div className="sv-prev-head">
            <span className="sv-big" data-testid="vf-count">{matched.length}</span>
            <span>{m.name.toLowerCase()} match, of the {rows.length} you can open{d.layouts.length ? ` (${d.layouts.join(', ')} only)` : ''}.</span>
          </div>
          {d.show === 'board' ? <ViewBoard view={d} fields={fields} rows={matched as Rec[]} perColumn={3} /> : <ViewTable view={{ ...d, cols: d.cols.length ? d.cols : m.cols }} fields={fields} rows={matched as Rec[]} limit={8} />}
          {d.show === 'page' && <p className="sv-hint">Shown here as a table. The {m.name} page shows these records in its own {m.look}.</p>}
        </aside>
      </div>

      <div className="sv-checks" aria-live="polite">
        {checks.errors.length > 0 && (tried || checks.errors.length) ? (
          <div className="sv-probs bad" data-testid="vf-errors"><b><AlertTriangle size={15} /> Fix before saving</b><ul>{checks.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>
        ) : null}
        {checks.warnings.length > 0 && <div className="sv-probs warn" data-testid="vf-warnings"><b>Worth a look</b><ul>{checks.warnings.map((e) => <li key={e}>{e}</li>)}</ul></div>}
        {!checks.errors.length && !checks.warnings.length && <div className="sv-probs ok"><CheckCircle2 size={16} /> Ready to save.</div>}
      </div>

      <div className="sv-foot">
        <span className="sv-hint">{editing ? `Changes reach everyone who has this view.` : `${m.name} opens on it after saving.`}</span>
        <button type="button" className="btn" onClick={leave}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || checks.errors.length > 0} onClick={save} data-testid="vf-save"><Plus size={16} style={{ display: editing ? 'none' : undefined }} />{editing ? 'Save changes' : 'Save view'}</button>
      </div>
    </div>
  );
}
