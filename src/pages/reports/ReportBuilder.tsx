/** New report and Edit report: six short steps with a live preview of the person's own numbers (screen 3). */
import { ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Plus, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useToast } from '../../components/Toast';
import { getAllSync } from '../../data/store';
import { num } from '../../bankFormat';
import type { OrgUnit, RoleDef } from '../../types';
import {
  AGG, BYS, By, COND_OPS, CondOp, Field, Figure, FigureOp, LIMITS, PERIODS, Period, RCond, ReportBody, ReportModule, TYPES, blankReport, canCompare, canEdit, fieldBy, fieldsOf, infoOf, isAgg,
  isGroup, isNumber, linkModule, modName, modOne, newCond, optionsOf, previewOf, problems, tidy, toBody, typeOff, valueFor,
} from './reportLogic';
import { loadReports, reportsApi, useReports, useResult } from './reportStore';
import { ReportChart } from './ReportChart';
import { Figures, RecordsDrawer, ReportTable } from './reportBits';
import { TYPE_ICONS } from './SavedReportPage';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Step({ n, title, text, children }: { n: number; title: string; text: string; children: ReactNode }) {
  return <section className="card sv-sec"><h3><i>{n}</i>{title}</h3><p>{text}</p>{children}</section>;
}
function Options({ list }: { list: Field[] }) {
  // The linked record's fields come as their own group, so the list stays easy to read.
  const own = list.filter((f) => !f.key.startsWith('x.')); const linked = list.filter((f) => f.key.startsWith('x.'));
  const o = (f: Field) => <option key={f.key} value={f.key}>{f.label}</option>;
  return <>{own.map(o)}{linked.length > 0 && <optgroup label="Linked record">{linked.map(o)}</optgroup>}</>;
}

function CondRow({ c, n, fields, onChange, onRemove }: { c: RCond; n: number; fields: Field[]; onChange: (c: RCond) => void; onRemove: () => void }) {
  const f = fieldBy(fields, c.f)!;
  const label = `Filter ${n} value`;
  let value: ReactNode = <span className="sv-hint sv-noval">No value needed</span>;
  if (c.op === 'in' || c.op === 'nin') {
    const have = Array.isArray(c.v) ? c.v : [];
    const opts = optionsOf(f);
    value = opts.length ? (
      <div className="sv-chips rp-chips" role="group" aria-label={label}>
        {opts.map(([v, name]) => <button key={v} type="button" className="sv-chip" aria-pressed={have.includes(v)} onClick={() => onChange({ ...c, v: have.includes(v) ? have.filter((x) => x !== v) : [...have, v] })}>{name}</button>)}
      </div>
    ) : <span className="sv-hint sv-noval">This list has no values yet</span>;
  } else if (c.op === 'period') {
    value = <select className="input" aria-label={label} value={String(c.v)} onChange={(e) => onChange({ ...c, v: e.target.value })}>{PERIODS.filter(([k]) => k !== 'all').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
  } else if (['gte', 'lte', 'has'].includes(c.op)) {
    value = <input className="input" inputMode={c.op === 'has' ? undefined : 'decimal'} aria-label={label} value={String(c.v)} onChange={(e) => onChange({ ...c, v: c.op === 'has' ? e.target.value : e.target.value.replace(/[^0-9.-]/g, '') })} />;
  }
  return (
    <div className="sv-crow" data-testid="rb-cond">
      <span className="sv-no" aria-hidden="true">{n}</span>
      <select className="input sv-cf" aria-label={`Filter ${n} field`} value={c.f} onChange={(e) => onChange(newCond(fields, e.target.value))}><Options list={fields} /></select>
      <select className="input sv-co" aria-label={`Filter ${n} test`} value={c.op} onChange={(e) => { const op = e.target.value as CondOp; const keep = (op === 'in' || op === 'nin') && Array.isArray(c.v); onChange({ ...c, op, v: keep ? c.v : valueFor(op) }); }}>
        {COND_OPS[f.type].map(([op, words]) => <option key={op} value={op}>{words}</option>)}
      </select>
      <div className="sv-cv">{value}</div>
      <button type="button" className="icon-btn sv-cx" aria-label={`Remove filter ${n}`} onClick={onRemove}><X size={16} /></button>
    </div>
  );
}

export function ReportBuilder() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const copyId = params.get('copy');
  // Edit, Copy and New each start from their own report.
  return <Builder key={`${id ?? ''}:${copyId ?? ''}`} id={id} copyId={copyId} />;
}

function Builder({ id, copyId }: { id?: string; copyId: string | null }) {
  const { user } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const s = useReports();
  const [draft, setDraft] = useState<ReportBody | null>(null);
  const [saving, setSaving] = useState(false);
  const [at, setAt] = useState<{ row: string | null; col: string | null } | null>(null);
  useEffect(() => { loadReports(); }, []);
  const editing = id ? s.reports.find((r) => r.id === id) : undefined;
  useEffect(() => {
    if (!s.loaded || draft || !s.modules.length) return;
    const from = copyId ? s.reports.find((r) => r.id === copyId) : undefined;
    if (editing) setDraft(structuredClone(toBody(editing)));
    else if (from) setDraft({ ...structuredClone(toBody(from)), name: `Copy of ${from.name}`.slice(0, 60), share: { mode: 'me', roles: [], branches: [] } });
    else if (!id) setDraft(blankReport(s.modules, s.modules.some((m) => m.key === 'leads') ? 'leads' : s.modules[0].key));
  }, [s.loaded, s.modules, editing?.id]);
  // Only what changes the numbers is asked: typing a name or picking a chart does not work it out again.
  const { res, asked, error, busy } = useResult(draft ? { report: previewOf(draft) } : null, 250);

  if (!s.loaded) return <p className="sv-hint">Loading…</p>;
  if (s.failed && !s.modules.length) return <div className="sv-empty card"><b>The report builder could not be loaded.</b><button type="button" className="btn" onClick={() => loadReports(true)}>Try again</button></div>;
  if (id && !editing) return <div className="sv-empty card"><b>This report is gone, or it is not shared with you.</b><Link className="btn" to="/reports">Back to Reports</Link></div>;
  const me = { id: user?.id ?? '', role: user?.role ?? 'viewer' };
  if (editing && !canEdit(editing, me)) return <div className="sv-empty card"><b>{editing.ready ? 'Ready-made reports cannot be changed.' : `Only ${editing.ownerName} or an admin can change “${editing.name}”.`}</b><Link className="btn" to={`/reports/new?copy=${editing.id}`}>Copy it instead</Link></div>;
  if (!s.modules.length) return <div className="sv-empty card"><b>Your role does not open any records to report on.</b></div>;
  if (!draft) return null;

  const r = draft;
  const put = (o: Partial<ReportBody>) => setDraft(tidy({ ...r, ...o }, s.modules));
  const F = fieldsOf(s.modules, r);
  const info = infoOf(s.modules, r.mod)!;
  const link = linkModule(s.modules, r);
  const groups = F.filter(isGroup); const nums = F.filter(isNumber); const picks = F.filter((f) => f.type === 'pick'); const dates = F.filter((f) => f.type === 'date');
  const isDate = (k: string) => fieldBy(F, k)?.type === 'date';
  const mine = s.reports.filter((x) => x.ownerId === (editing?.ownerId ?? me.id));
  // The preview draws the last answer with the question it answered, so new settings never sit on old numbers.
  const answered = asked && 'report' in asked ? asked.report : null;
  const drawnFields = answered ? fieldsOf(s.modules, answered) : F;
  const drawn = answered && { ...answered, name: r.name || 'Preview', show: typeOff(answered, r.show, drawnFields) ? 'table' as const : r.show };
  const wrong = problems(r, s.modules, { selfId: editing?.id ?? null, mine });
  const roles = getAllSync<RoleDef>('roleDefs');
  const branches = getAllSync<OrgUnit>('orgUnits').filter((u) => u.kind === 'branch');
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const setFig = (i: number, m: Figure) => put({ ms: r.ms.map((x, k) => (k === i ? m : x)) });
  const share = (o: Partial<ReportBody['share']>) => put({ share: { ...r.share, ...o } });
  const addFilter = () => { const f = F.find((x) => x.type === 'pick' && !r.conds.some((c) => c.f === x.key)) ?? F[0]; put({ conds: [...r.conds, newCond(F, f.key)] }); };
  const back = editing ? `/reports/${editing.id}` : copyId ? `/reports/${copyId}` : '/reports';
  const save = async () => {
    if (wrong.length) return;
    setSaving(true);
    try {
      const saved = editing ? await reportsApi.save(editing.id, toBody(r)) : await reportsApi.create(toBody(r));
      push('success', `Saved “${saved.name}”.`);
      navigate(`/reports/${saved.id}`);
    } catch (e) { push('error', (e as Error).message); setSaving(false); }
  };
  const byPick = (k: 'rowBy' | 'colBy', label: string) => <select className="input rp-by" aria-label={label} value={r[k]} onChange={(e) => put({ [k]: e.target.value as By })}>{BYS.map(([b, l]) => <option key={b} value={b}>by {l}</option>)}</select>;

  return (
    <div className="sv-page sv-form-page rp-page rp-build" data-testid="report-builder">
      <div className="page-header">
        <div>
          <h1>{editing ? `Edit “${editing.name}”` : 'New report'}</h1>
          <p className="page-subtitle">Every change shows in the preview straight away, with the records you can open.</p>
        </div>
      </div>
      <div className="sv-form">
        <div>
          <Step n={1} title="Records" text="What the report counts.">
            <div className="sv-chips" role="group" aria-label="Module">
              {s.modules.map((m) => <button key={m.key} type="button" className="sv-chip" aria-pressed={r.mod === m.key} onClick={() => m.key !== r.mod && setDraft({ ...blankReport(s.modules, m.key as ReportModule), name: r.name, desc: r.desc, share: r.share })} data-testid={`rb-mod-${m.key}`}>{modName(m.key)}</button>)}
            </div>
            {info.links.length > 0 && (
              <div className="sv-f rp-gap">
                <label className="sv-fl" htmlFor="rb-link">Linked records <small>optional, one kind</small></label>
                <select id="rb-link" className="input" value={r.link} onChange={(e) => { const l = info.links.find((x) => x.key === e.target.value); put({ link: e.target.value, also: l?.kind === 'many' }); }} data-testid="rb-link">
                  <option value="">None</option>
                  {info.links.map((l) => <option key={l.key} value={l.key}>{l.kind === 'one' ? `The ${modOne(r.mod)}’s ${modOne(l.module)}` : r.mod === 'contacts' && l.module === 'deals' ? 'Deals of the contact’s account' : `Each ${modOne(r.mod)}’s ${modName(l.module).toLowerCase()}`}</option>)}
                </select>
                <p className="sv-hint">{!link ? 'Adds the linked record’s fields to filters, groups and figures.' : link.kind === 'one' ? `Group, filter and total by the ${modOne(link.module)}’s fields.` : `Count and total the ${modName(link.module).toLowerCase()}, each one once.`}</p>
              </div>
            )}
            {link?.kind === 'many' && <label className="sv-chk"><input type="checkbox" checked={r.also} onChange={(e) => put({ also: e.target.checked })} /><span><b>Keep {modName(r.mod).toLowerCase()} that have no {modName(link.module).toLowerCase()}</b></span></label>}
          </Step>

          <Step n={2} title="Period and filters" text="Every filter must match. People can change the period when they open the report.">
            <div className="sv-g2">
              <div className="sv-f"><label className="sv-fl" htmlFor="rb-date">Date to use</label><select id="rb-date" className="input" value={r.dateF} disabled={r.period === 'all'} onChange={(e) => put({ dateF: e.target.value })}><Options list={dates} /></select></div>
              <div className="sv-f"><label className="sv-fl" htmlFor="rb-period">Period</label><select id="rb-period" className="input" value={r.period} onChange={(e) => put({ period: e.target.value as Period })} data-testid="rb-period">{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            </div>
            <div className="sv-conds">
              {r.conds.map((c, i) => <CondRow key={i} c={c} n={i + 1} fields={F} onChange={(x) => put({ conds: r.conds.map((y, k) => (k === i ? x : y)) })} onRemove={() => put({ conds: r.conds.filter((_, k) => k !== i) })} />)}
              <div><button type="button" className="btn" disabled={r.conds.length >= LIMITS.conds} onClick={addFilter} data-testid="rb-add-filter"><Plus size={15} /> Add filter</button></div>
            </div>
          </Step>

          <Step n={3} title="Groups" text="One line per group. A second group becomes columns.">
            <div className="sv-g2">
              <div className="sv-f">
                <label className="sv-fl" htmlFor="rb-row">Rows</label>
                <select id="rb-row" className="input" value={r.row} onChange={(e) => put({ row: e.target.value, ...(r.row ? {} : { show: 'bar' as const }) })} data-testid="rb-row"><option value="">No group, just the figures</option><Options list={groups} /></select>
                {isDate(r.row) && byPick('rowBy', 'Rows by')}
              </div>
              <div className="sv-f">
                <label className="sv-fl" htmlFor="rb-col">Columns <small>optional</small></label>
                <select id="rb-col" className="input" value={r.col} disabled={!r.row} onChange={(e) => put({ col: e.target.value })} data-testid="rb-col"><option value="">None</option><Options list={groups.filter((f) => f.key !== r.row)} /></select>
                {isDate(r.col) && byPick('colBy', 'Columns by')}
              </div>
              {r.row && !isDate(r.row) && (
                <>
                  <div className="sv-f"><label className="sv-fl" htmlFor="rb-sort">Order</label><select id="rb-sort" className="input" value={r.sort} onChange={(e) => put({ sort: e.target.value as ReportBody['sort'] })}><option value="order">In list order</option><option value="big">Largest first</option></select></div>
                  <div className="sv-f"><label className="sv-fl" htmlFor="rb-top">Show</label><select id="rb-top" className="input" value={r.top} onChange={(e) => put({ top: Number(e.target.value) })}><option value={0}>Every group</option>{[3, 5, 10, 20].map((n) => <option key={n} value={n}>First {n}</option>)}</select></div>
                </>
              )}
            </div>
          </Step>

          <Step n={4} title="Figures" text={`Up to four. The first one drives the chart${r.col ? ', and fills the columns' : ''}.`}>
            {r.ms.map((m, i) => (
              <div className={`rp-mrow${m.op === 'rate' ? ' r' : isAgg(m.op) ? '' : ' one'}`} key={i} data-testid="rb-figure">
                <select className="input" aria-label={`Figure ${i + 1}`} value={m.op} onChange={(e) => setFig(i, { op: e.target.value as FigureOp, f: '', v: '' })}>
                  <option value="count">Number of {modName(r.mod).toLowerCase()}</option>
                  {link?.kind === 'many' && <option value="clink">Number of {modName(link.module).toLowerCase()}</option>}
                  {nums.length > 0 && AGG.map(([k, l]) => <option key={k} value={k}>{l} of…</option>)}
                  {picks.length > 0 && <option value="rate">Percentage where…</option>}
                </select>
                {isAgg(m.op) && <select className="input" aria-label={`Figure ${i + 1} field`} value={m.f} onChange={(e) => setFig(i, { ...m, f: e.target.value })}><Options list={nums} /></select>}
                {m.op === 'rate' && (
                  <>
                    <select className="input" aria-label={`Figure ${i + 1} field`} value={m.f} onChange={(e) => setFig(i, { ...m, f: e.target.value, v: '' })}><Options list={picks} /></select>
                    <select className="input" aria-label={`Figure ${i + 1} value`} value={m.v} onChange={(e) => setFig(i, { ...m, v: e.target.value })}><option value="">Choose…</option>{(fieldBy(F, m.f)?.options ?? []).map((o) => <option key={o} value={o}>is {o}</option>)}</select>
                  </>
                )}
                <button type="button" className="icon-btn" disabled={r.ms.length < 2} aria-label={`Remove figure ${i + 1}`} onClick={() => put({ ms: r.ms.filter((_, k) => k !== i) })}><X size={16} /></button>
              </div>
            ))}
            <button type="button" className="btn" disabled={r.ms.length >= LIMITS.figures} onClick={() => put({ ms: [...r.ms, { op: nums.length ? 'sum' : picks.length ? 'rate' : 'count', f: '', v: '' }] })} data-testid="rb-add-figure"><Plus size={15} /> Add figure</button>
            <label className="sv-chk"><input type="checkbox" checked={r.cmp} disabled={!canCompare(r.period)} onChange={(e) => put({ cmp: e.target.checked })} /><span><b>Compare with the period before</b><small>Shows the change against the same number of days{canCompare(r.period) ? '' : '. Pick a current period to use it'}.</small></span></label>
          </Step>

          <Step n={5} title="Show as" text="The table is always under the chart.">
            <div className="rp-types" role="group" aria-label="Show as">
              {TYPES.map(([k, l]) => { const Icon = TYPE_ICONS[k]; const off = typeOff(r, k, F); return <button key={k} type="button" className="rp-type" aria-pressed={r.show === k} disabled={!!off} title={off || undefined} onClick={() => put({ show: k })} data-testid={`rb-show-${k}`}><Icon size={22} aria-hidden="true" />{l}</button>; })}
            </div>
          </Step>

          <Step n={6} title="Name and sharing" text="People you share with see totals of the records they can open, never yours.">
            <div className="sv-f"><label className="sv-fl" htmlFor="rb-name">Name</label><input id="rb-name" className="input" maxLength={60} value={r.name} onChange={(e) => setDraft({ ...r, name: e.target.value })} placeholder="For example Deals won by branch" data-testid="rb-name" /></div>
            <div className="sv-f"><label className="sv-fl" htmlFor="rb-desc">What it answers <small>optional</small></label><input id="rb-desc" className="input" maxLength={200} value={r.desc} onChange={(e) => setDraft({ ...r, desc: e.target.value })} /></div>
            <label className="sv-opt"><input type="radio" name="rb-share" checked={r.share.mode === 'me'} onChange={() => share({ mode: 'me' })} /><span><b>Only me</b><small>Admins can see every report.</small></span></label>
            <label className="sv-opt"><input type="radio" name="rb-share" checked={r.share.mode === 'some'} disabled={!s.canShare} onChange={() => share({ mode: 'some' })} data-testid="rb-share-some" /><span><b>Chosen roles and branches</b><small>{s.canShare ? 'For example relationship managers in one branch.' : 'Managers and admins can share reports.'}</small></span></label>
            {r.share.mode === 'some' && (
              <div className="sv-shr">
                <div className="sv-f"><span className="sv-fl">Roles</span><div className="sv-chips" role="group" aria-label="Share with roles">{roles.map((x) => <button key={x.id} type="button" className="sv-chip" aria-pressed={r.share.roles.includes(x.id)} onClick={() => share({ roles: toggle(r.share.roles, x.id) })}>{x.name}</button>)}</div></div>
                {branches.length > 0 && <div className="sv-f"><span className="sv-fl">Branches <small>none picked means every branch</small></span><div className="sv-chips" role="group" aria-label="Share with branches">{branches.map((b) => <button key={b.id} type="button" className="sv-chip" aria-pressed={r.share.branches.includes(b.id)} onClick={() => share({ branches: toggle(r.share.branches, b.id) })}>{b.name}</button>)}</div></div>}
              </div>
            )}
            <label className="sv-opt"><input type="radio" name="rb-share" checked={r.share.mode === 'all'} disabled={!s.canShareAll} onChange={() => share({ mode: 'all' })} /><span><b>The whole bank</b><small>{s.canShareAll ? `Everyone who can open ${modName(r.mod)}.` : 'Only admins can share with the whole bank.'}</small></span></label>
          </Step>

          {wrong.length > 0 && <div className="sv-probs bad" data-testid="rb-problems"><b><AlertTriangle size={15} /> Before you save</b><ul>{wrong.map((x) => <li key={x}>{x}</li>)}</ul></div>}
          <div className="sv-foot">
            <Link className="btn" to={back}>Cancel</Link>
            <button type="button" className="btn btn-primary" disabled={saving || wrong.length > 0} onClick={save} data-testid="rb-save">{editing ? 'Save changes' : 'Save report'}</button>
          </div>
        </div>

        <aside className="card sv-prev rp-prev" aria-label="Preview">
          <div className="rp-prev-h"><h2>{r.name || 'Preview'}</h2>{res && <span className="sv-hint" data-testid="rb-count">{num(res.count)} {res.count === 1 ? modOne(r.mod) : modName(r.mod).toLowerCase()}</span>}</div>
          {error && <div className="sv-probs warn">{cap(error)}</div>}
          {!res && !error && <p className="sv-hint">Working it out…</p>}
          {res && !error && drawn && (
            <div className={busy ? 'rp-wait' : undefined} aria-busy={busy}>
              <div className="rp-figs"><Figures report={drawn} res={res} fields={drawnFields} modules={s.modules} onPick={(row, col) => setAt({ row, col })} /></div>
              {drawn.show !== 'table' && <ReportChart report={drawn} res={res} fields={drawnFields} onPick={(row, col) => setAt({ row, col })} />}
              {res.groups > 30 && !drawn.top && <div className="sv-probs warn">This makes {res.groups} groups. Show the first 10, or add a filter, to make it easier to read.</div>}
              <ReportTable report={drawn} res={res} fields={drawnFields} modules={s.modules} onPick={(row, col) => setAt({ row, col })} />
            </div>
          )}
        </aside>
      </div>
      {at && res && drawn && <RecordsDrawer ask={asked!} report={drawn} res={res} fields={drawnFields} at={at} onClose={() => setAt(null)} />}
    </div>
  );
}
