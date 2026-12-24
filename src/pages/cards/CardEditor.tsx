/**
 * Setup › Cards › one card: the builder (design/v3/card-builder.html, "Builder"). Seven steps on the left,
 * the step in the middle and a live preview on the right, worked out from real records for any role.
 * The draft saves itself; people see a card only once it is published, and every version can be rolled back.
 */
import { oneOf } from '../../modules';
import { featureOn } from '../../ownModule';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowDown, ArrowLeft, ArrowUp, Check, CircleAlert, Info, Plus, RotateCcw, Smartphone, Monitor, Trash2, X } from 'lucide-react';
import type { CustomFieldModule } from '../../types';
import { getAllSync } from '../../data/store';
import { useAuth } from '../../auth/AuthContext';
import { useSetup } from '../setup/SetupContext';
import { Dialog, Switch } from '../setup/setupBits';
import { moduleName, setupModules, when as whenText } from '../setup/setupLogic';
import { CARD_COLORS, CARD_ICONS, CardIcon, CardView } from './CardView';
import {
  CardAction, CardBody, CardCond, CardDef, CardMetric, checks, collectionName, collectionOf, condText, evaluate, fieldOf, fieldsOf, LIMITS, needsValue,
  newCond, NO_VALUE, opsFor, Rec, RECORD_ONLY, sourceName, sourcesFor, Step, STEPS, summary, TYPES, CARD_TYPES,
} from './cardLogic';
import { cardsApi } from './cardApi';
import { sampleRecord } from './SetupCards';

const SIZES = [3, 4, 6, 8, 12];
const byName = (id: string) => (id ? getAllSync<{ id: string; name: string }>('users').find((u) => u.id === id)?.name ?? '' : '');

export function CardEditor() {
  const { id = '' } = useParams();
  const { settings } = useSetup();
  const navigate = useNavigate();
  const [card, setCard] = useState<CardDef | null>(null);
  const [others, setOthers] = useState<{ id: string; name: string }[]>([]);
  const [body, setBody] = useState<CardBody | null>(null);
  const [failed, setFailed] = useState('');
  const [step, setStep] = useState<Step>('basics');
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveErr, setSaveErr] = useState('');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let live = true;
    cardsApi.list().then((all) => {
      if (!live) return;
      const c = all.find((x) => x.id === id);
      if (!c) { setFailed('This card does not exist any more.'); return; }
      setCard(c); setBody(c.draft);
      setOthers(all.filter((x) => x.id !== id).map((x) => ({ id: x.id, name: (x.published ?? x.draft).name })));
    }).catch((e) => live && setFailed(e instanceof Error ? e.message : 'The card could not be opened.'));
    return () => { live = false; window.clearTimeout(timer.current); };
  }, [id]);

  const save = useCallback((b: CardBody) => {
    setSaving('saving');
    return cardsApi.save(id, b).then((c) => { setCard(c); setSaving('saved'); setSaveErr(''); return c; })
      .catch((e) => { setSaving('error'); setSaveErr(e instanceof Error ? e.message : 'The draft could not be saved.'); throw e; });
  }, [id]);
  const change = (patch: Partial<CardBody>) => {
    setBody((b) => {
      const next = { ...b!, ...patch };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => { void save(next).catch(() => undefined); }, 700);
      return next;
    });
  };

  const roles = settings.roleDefs.map((r) => ({ id: r.id, name: r.name }));
  const branches = settings.orgUnits.filter((u) => u.kind === 'branch').map((u) => ({ id: u.id, name: u.name }));
  const used = card?.usage ? [...card.usage.layouts.map((l) => l.name), ...(card.usage.bankDashboard || card.usage.dashboards ? ['Dashboards'] : [])] : [];
  const list = useMemo(() => (body ? checks(body, others, roles, used) : []), [body, others, roles, used]);

  if (failed) return <div className="su-card empty" role="alert"><b>{failed}</b><div style={{ marginTop: 12 }}><Link className="btn" to="/setup/cards">Back to Cards</Link></div></div>;
  if (!card || !body) return <div className="su-card empty" aria-busy="true"><b>Opening the card…</b></div>;

  const blocks = list.filter((c) => c.level === 'block');
  const stepState = (s: Step) => (list.some((c) => c.step === s && c.level === 'block') ? 'bad' : 'ok');
  const i = STEPS.findIndex((s) => s[0] === step);
  const published = !!card.published;
  const changed = !published || JSON.stringify(body) !== JSON.stringify(card.published);

  return (
    <div className="cb-ed" data-testid="card-editor">
      <div className="cb-top">
        <Link className="btn btn-ghost sq" to="/setup/cards" aria-label="Back to Cards"><ArrowLeft size={16} /></Link>
        <span className="cb-ci-big" style={{ ['--c' as string]: body.color }}><CardIcon name={body.icon} size={18} /></span>
        <div className="cb-tt">
          <div className="eyebrow">{body.place === 'dashboard' ? 'Dashboard card' : `${moduleName(body.module ?? '')} card`} · {TYPES[body.type].name}</div>
          <h2>{body.name || 'Untitled card'}</h2>
        </div>
        <span className={`cb-st ${published && !changed ? 'live' : 'draft'}`}>{published ? (changed ? `v${card.version} live · changes not published` : `Live · v${card.version}`) : 'Draft: nobody sees it yet'}</span>
        <span className="cb-saving" role="status" aria-live="polite">{saving === 'saving' ? 'Saving…' : saving === 'saved' ? 'Draft saved' : saving === 'error' ? <span className="err">{saveErr}</span> : ''}</span>
      </div>
      <div className="cb-bd">
        <nav className="cb-steps" aria-label="Steps">
          {STEPS.map(([s, name, sub], n) => (
            <button key={s} type="button" className={`cb-stp ${stepState(s)}`} aria-current={step === s ? 'step' : undefined} onClick={() => setStep(s)} data-testid={`step-${s}`}>
              <span className="n">{stepState(s) === 'bad' ? '!' : n + 1}</span><span><b>{name}</b><small>{sub}</small></span>
            </button>
          ))}
        </nav>
        <section className="su-card cb-form" aria-label={STEPS[i][1]}>
          <h3>{STEPS[i][1]}</h3>
          <p className="lead">{STEPS[i][2]}</p>
          {step === 'basics' && <Basics b={body} change={change} locked={published} />}
          {step === 'data' && <DataStep b={body} change={change} />}
          {step === 'show' && <ShowStep b={body} change={change} />}
          {step === 'actions' && <ActionsStep b={body} change={change} />}
          {step === 'who' && <WhoStep b={body} change={change} roles={roles} branches={branches} />}
          {step === 'size' && <SizeStep b={body} change={change} />}
          {step === 'review' && <Review card={card} b={body} roles={roles} branches={branches} blocks={blocks.length} changed={changed}
            beforePublish={async () => { window.clearTimeout(timer.current); await save(body); }}
            onDone={(c) => { setCard(c); setBody(c.draft); }} onGone={() => navigate('/setup/cards')} />}
          <div className="cb-nav">
            {i > 0 && <button type="button" className="btn" onClick={() => setStep(STEPS[i - 1][0])}>Back</button>}
            <span className="cb-sp" />
            {i < STEPS.length - 1 && <button type="button" className="btn btn-primary" onClick={() => setStep(STEPS[i + 1][0])} data-testid="step-next">Next: {STEPS[i + 1][1]}</button>}
          </div>
        </section>
        <aside className="cb-side">
          <Preview b={body} roles={roles} />
          <section className="su-card cb-checks" aria-label="Checks" data-testid="card-checks">
            <h4>{blocks.length ? <><CircleAlert size={16} aria-hidden="true" />{blocks.length} to fix before publishing</> : <><Check size={16} aria-hidden="true" />Ready to publish</>}</h4>
            {list.map((c, n) => (
              <button key={n} type="button" className={`cb-ck ${c.level}`} onClick={() => setStep(c.step)}>
                <span>{c.level === 'block' ? <AlertCircle size={14} aria-hidden="true" /> : c.level === 'warn' ? <CircleAlert size={14} aria-hidden="true" /> : <Info size={14} aria-hidden="true" />}</span>{c.message}
              </button>
            ))}
          </section>
        </aside>
      </div>
    </div>
  );
}

type Change = (patch: Partial<CardBody>) => void;

/* ---------- shared bits ---------- */

function CondRow({ coll, c, onChange, onRemove, label = 'Condition', testId }: { coll: string; c: CardCond; onChange: (c: CardCond) => void; onRemove?: () => void; label?: string; testId?: string }) {
  const fields = fieldsOf(coll);
  const f = fieldOf(coll, c.field);
  const ops = opsFor(f.type);
  const pickOne = (c.op === 'is' || c.op === 'not') && f.options?.length;
  return (
    <div className="cb-cond" data-testid={testId}>
      <select aria-label={`${label}: field`} value={c.field} onChange={(e) => { const nf = fieldOf(coll, e.target.value); onChange({ field: nf.key, op: opsFor(nf.type)[0][0], value: '' }); }}>
        {fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
      </select>
      <select aria-label={`${label}: test`} value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as CardCond['op'] })}>
        {ops.map(([o, t]) => <option key={o} value={o}>{t}</option>)}
      </select>
      {!NO_VALUE.includes(c.op) && (pickOne ? (
        <select aria-label={`${label}: value`} value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })} aria-invalid={needsValue(c)}>
          <option value="">Pick…</option>{f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <input aria-label={`${label}: value`} value={c.value} aria-invalid={needsValue(c)} inputMode={['gt', 'lt', 'next', 'last'].includes(c.op) ? 'numeric' : undefined}
          placeholder={c.op === 'in' || c.op === 'notin' ? (f.options?.slice(0, 2).join(', ') || 'a, b') : c.op === 'next' || c.op === 'last' ? 'days' : 'value'}
          onChange={(e) => onChange({ ...c, value: e.target.value })} />
      ))}
      {onRemove && <button type="button" className="btn btn-ghost sq" aria-label={`Remove ${condText(coll, c)}`} onClick={onRemove}><X size={14} /></button>}
    </div>
  );
}

function Conds({ coll, conds, onChange, label, max = LIMITS.conds, testId }: { coll: string; conds: CardCond[]; onChange: (c: CardCond[]) => void; label: string; max?: number; testId: string }) {
  return (
    <div className="cb-conds" data-testid={testId}>
      {!conds.length && <p className="muted">Every record. Add a condition to narrow it.</p>}
      {conds.map((c, n) => <CondRow key={n} coll={coll} c={c} label={`${label} ${n + 1}`} testId={`${testId}-${n}`} onChange={(x) => onChange(conds.map((y, k) => (k === n ? x : y)))} onRemove={() => onChange(conds.filter((_y, k) => k !== n))} />)}
      {conds.length < max && <button type="button" className="btn btn-ghost" onClick={() => onChange([...conds, newCond(coll)])} data-testid={`${testId}-add`}><Plus size={14} aria-hidden="true" />{conds.length ? 'And…' : 'Add a condition'}</button>}
    </div>
  );
}

function SourcePick({ b, value, onChange, label, testId }: { b: CardBody; value: string; onChange: (s: string) => void; label: string; testId: string }) {
  const all = sourcesFor(b).filter((s) => s !== 'self' || b.type === 'figures');
  return (
    <label className="cb-lab">{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        {all.map((s) => <option key={s} value={s}>{sourceName(s, b)}</option>)}
      </select>
    </label>
  );
}

/* ---------- steps ---------- */

function Basics({ b, change, locked }: { b: CardBody; change: Change; locked: boolean }) {
  const can = (t: CardBody['type']) => b.place === 'record' || !RECORD_ONLY.includes(t);
  return (
    <div className="cb-fields">
      <label className="cb-lab">Name<input value={b.name} maxLength={60} onChange={(e) => change({ name: e.target.value })} data-testid="card-name" /></label>
      <label className="cb-lab">What it is for <span className="muted">(only admins see this)</span><input value={b.description} maxLength={200} onChange={(e) => change({ description: e.target.value })} data-testid="card-description" /></label>
      <div className="cb-lab">Goes on
        <div className="cb-fixed">{b.place === 'dashboard' ? 'The Dashboard' : `${moduleName(b.module ?? '')} record pages`}{locked && <span className="muted"> · fixed once published</span>}</div>
      </div>
      {!locked && b.place === 'record' && (
        <label className="cb-lab">Module
          <select value={b.module ?? ''} onChange={(e) => { const m = e.target.value as CustomFieldModule; const src = sourcesFor({ place: 'record', module: m }).find((s) => s !== 'self') ?? 'self'; change({ module: m, source: src, filters: [], columns: fieldsOf(collectionOf(src, m)).slice(0, 3).map((f) => f.key), alert: { ...b.alert, scope: 'self', conds: [newCond(m)] }, fields: { ...b.fields, keys: [] }, items: [], when: null, timeline: { ...b.timeline, sources: sourcesFor({ place: 'record', module: m }).filter((s) => s.endsWith('.record')) }, metrics: b.metrics.map((x) => ({ ...x, source: src, conds: [], field: '' })) }); }} data-testid="card-module">
            {setupModules().filter((m) => featureOn(m.key, 'cards')).map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
          </select>
        </label>
      )}
      <div className="cb-lab">Kind
        <select value={b.type} onChange={(e) => change({ type: e.target.value as CardBody['type'] })} data-testid="card-type">
          {CARD_TYPES.map((t) => <option key={t} value={t} disabled={!can(t)}>{TYPES[t].name}{can(t) ? '' : ' (record pages only)'}</option>)}
        </select>
        <small className="muted">{TYPES[b.type].text}</small>
      </div>
      <div className="cb-lab">Icon
        <div className="cb-icons" role="radiogroup" aria-label="Icon">
          {Object.keys(CARD_ICONS).map((k) => <button key={k} type="button" role="radio" aria-checked={b.icon === k} aria-label={k} onClick={() => change({ icon: k })}><CardIcon name={k} /></button>)}
        </div>
      </div>
      <div className="cb-lab">Colour
        <div className="cb-colors" role="radiogroup" aria-label="Colour">
          {CARD_COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={b.color === c} aria-label={c} style={{ background: c }} onClick={() => change({ color: c })} />)}
        </div>
      </div>
    </div>
  );
}

function DataStep({ b, change }: { b: CardBody; change: Change }) {
  const coll = collectionOf(b.source, b.module);
  if (b.type === 'list' || b.type === 'chart' || b.type === 'actions') {
    if (b.type === 'actions') return <p className="muted">Quick actions read nothing: set the buttons in Buttons.</p>;
    return (
      <div className="cb-fields">
        <SourcePick b={b} value={b.source} label="Read" testId="card-source" onChange={(s) => {
          const fs = fieldsOf(collectionOf(s, b.module));
          change({ source: s, filters: [], columns: fs.slice(0, 3).map((f) => f.key), sort: fs.find((f) => f.type === 'date') ? { field: fs.find((f) => f.type === 'date')!.key, dir: 'desc' } : null, chart: { ...b.chart, group: fs.find((f) => f.type === 'dropdown')?.key ?? fs[0]?.key ?? '', field: fs.find((f) => f.type === 'currency')?.key ?? '' } });
        }} />
        <div className="cb-lab">Only those where<Conds coll={coll} conds={b.filters} onChange={(filters) => change({ filters })} label="Filter" testId="card-filters" /></div>
        {b.type === 'list' && (
          <>
            <div className="cb-two">
              <label className="cb-lab">Sort by
                <select value={b.sort?.field ?? ''} onChange={(e) => change({ sort: e.target.value ? { field: e.target.value, dir: b.sort?.dir ?? 'desc' } : null })} data-testid="card-sort">
                  <option value="">No order</option>{fieldsOf(coll).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
              </label>
              {b.sort && (
                <label className="cb-lab">Order
                  <select value={b.sort.dir} onChange={(e) => change({ sort: { ...b.sort!, dir: e.target.value as 'asc' | 'desc' } })}>
                    <option value="desc">Newest or largest first</option><option value="asc">Soonest or smallest first</option>
                  </select>
                </label>
              )}
            </div>
            <label className="cb-lab">Rows<select value={b.limit} onChange={(e) => change({ limit: Number(e.target.value) })} data-testid="card-limit">{[3, 5, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
          </>
        )}
      </div>
    );
  }
  if (b.type === 'figures') return <FiguresData b={b} change={change} />;
  if (b.type === 'alert') {
    const scopes = b.place === 'record' ? ['self', ...sourcesFor(b).filter((s) => s !== 'self')] : sourcesFor(b);
    const sc = collectionOf(b.alert.scope, b.module);
    return (
      <div className="cb-fields">
        <label className="cb-lab">Shows when
          <select value={b.alert.scope} onChange={(e) => change({ alert: { ...b.alert, scope: e.target.value, conds: [newCond(collectionOf(e.target.value, b.module))] } })} data-testid="card-alert-scope">
            {scopes.map((s) => <option key={s} value={s}>{s === 'self' ? `this ${oneOf(b.module ?? '')} is…` : `any of ${sourceName(s, b).toLowerCase()} is…`}</option>)}
          </select>
        </label>
        <Conds coll={sc} conds={b.alert.conds} onChange={(conds) => change({ alert: { ...b.alert, conds } })} label="Alert condition" testId="card-alert-conds" />
      </div>
    );
  }
  if (b.type === 'fields') {
    const fs = fieldsOf(b.module ?? '');
    return (
      <div className="cb-fields">
        <div className="cb-lab">Fields, in order
          <ul className="cb-order">
            {b.fields.keys.map((k, n) => (
              <li key={k}><span>{fieldOf(b.module ?? '', k).label}</span>
                <button type="button" className="btn btn-ghost sq" aria-label={`Move ${fieldOf(b.module ?? '', k).label} up`} disabled={!n} onClick={() => { const a = [...b.fields.keys]; [a[n - 1], a[n]] = [a[n], a[n - 1]]; change({ fields: { ...b.fields, keys: a } }); }}><ArrowUp size={14} /></button>
                <button type="button" className="btn btn-ghost sq" aria-label={`Move ${fieldOf(b.module ?? '', k).label} down`} disabled={n === b.fields.keys.length - 1} onClick={() => { const a = [...b.fields.keys]; [a[n + 1], a[n]] = [a[n], a[n + 1]]; change({ fields: { ...b.fields, keys: a } }); }}><ArrowDown size={14} /></button>
                <button type="button" className="btn btn-ghost sq" aria-label={`Remove ${fieldOf(b.module ?? '', k).label}`} onClick={() => change({ fields: { ...b.fields, keys: b.fields.keys.filter((x) => x !== k) } })}><X size={14} /></button>
              </li>
            ))}
          </ul>
          <select value="" aria-label="Add a field" onChange={(e) => e.target.value && change({ fields: { ...b.fields, keys: [...b.fields.keys, e.target.value] } })} data-testid="card-field-add">
            <option value="">Add a field…</option>{fs.filter((f) => !b.fields.keys.includes(f.key)).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </div>
      </div>
    );
  }
  if (b.type === 'checklist') {
    const m = b.module ?? '';
    return (
      <div className="cb-fields" data-testid="card-items">
        <p className="muted">Each item ticks itself when the record meets it.</p>
        {b.items.map((x, n) => (
          <div key={n} className="cb-item">
            <input aria-label={`Item ${n + 1}: label`} placeholder={condText(m, x)} value={x.label} onChange={(e) => change({ items: b.items.map((y, k) => (k === n ? { ...y, label: e.target.value } : y)) })} />
            <CondRow coll={m} c={x} label={`Item ${n + 1}`} onChange={(c) => change({ items: b.items.map((y, k) => (k === n ? { ...y, ...c } : y)) })} onRemove={() => change({ items: b.items.filter((_y, k) => k !== n) })} />
          </div>
        ))}
        {b.items.length < LIMITS.items && <button type="button" className="btn btn-ghost" onClick={() => change({ items: [...b.items, { ...newCond(m), op: 'filled', label: '' }] })} data-testid="card-item-add"><Plus size={14} aria-hidden="true" />Add an item</button>}
      </div>
    );
  }
  // timeline
  const opts = sourcesFor(b).filter((s) => s !== 'self');
  return (
    <div className="cb-fields">
      <div className="cb-lab">Shows
        <div className="cb-checks-list">
          {opts.map((s) => (
            <label key={s} className="cb-check"><input type="checkbox" checked={b.timeline.sources.includes(s)} onChange={(e) => change({ timeline: { ...b.timeline, sources: e.target.checked ? [...b.timeline.sources, s] : b.timeline.sources.filter((x) => x !== s) } })} />{sourceName(s, b)}</label>
          ))}
        </div>
      </div>
      <label className="cb-lab">Newest<select value={b.timeline.limit} onChange={(e) => change({ timeline: { ...b.timeline, limit: Number(e.target.value) } })}>{[4, 6, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      <label className="cb-check"><input type="checkbox" checked={b.timeline.who} onChange={(e) => change({ timeline: { ...b.timeline, who: e.target.checked } })} />Show who did it</label>
    </div>
  );
}

function FiguresData({ b, change }: { b: CardBody; change: Change }) {
  const set = (n: number, m: Partial<CardMetric>) => change({ metrics: b.metrics.map((x, k) => (k === n ? { ...x, ...m } : x)) });
  return (
    <div className="cb-fields" data-testid="card-metrics">
      {b.metrics.map((m, n) => {
        const coll = collectionOf(m.source, b.module);
        const nums = fieldsOf(coll).filter((f) => (m.measure === 'latest' ? f.type === 'date' : f.type === 'number' || f.type === 'currency'));
        return (
          <fieldset key={n} className="cb-metric">
            <legend>Figure {n + 1}</legend>
            <div className="cb-two">
              <label className="cb-lab">Label<input value={m.label} maxLength={40} onChange={(e) => set(n, { label: e.target.value })} data-testid={`metric-${n}-label`} /></label>
              <SourcePick b={b} value={m.source} label="From" testId={`metric-${n}-source`} onChange={(s) => set(n, { source: s, conds: [], field: '' })} />
            </div>
            <div className="cb-two">
              <label className="cb-lab">Work out
                <select value={m.measure} onChange={(e) => set(n, { measure: e.target.value as CardMetric['measure'], field: '' })} data-testid={`metric-${n}-measure`}>
                  <option value="count">How many</option><option value="sum">Total of</option><option value="avg">Average of</option><option value="max">Largest</option><option value="min">Smallest</option><option value="latest">Most recent</option>
                </select>
              </label>
              {m.measure !== 'count' && (
                <label className="cb-lab">Field
                  <select value={m.field} onChange={(e) => set(n, { field: e.target.value })} data-testid={`metric-${n}-field`}>
                    <option value="">Pick…</option>{nums.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                  </select>
                </label>
              )}
            </div>
            <Conds coll={coll} conds={m.conds} onChange={(conds) => set(n, { conds })} label={`Figure ${n + 1} condition`} testId={`metric-${n}-conds`} max={3} />
            <button type="button" className="btn btn-ghost danger" onClick={() => change({ metrics: b.metrics.filter((_x, k) => k !== n) })}><Trash2 size={14} aria-hidden="true" />Remove figure {n + 1}</button>
          </fieldset>
        );
      })}
      {b.metrics.length < LIMITS.figures && (
        <button type="button" className="btn" data-testid="metric-add" onClick={() => change({ metrics: [...b.metrics, { label: '', source: b.place === 'dashboard' ? 'deals' : sourcesFor(b).find((s) => s !== 'self') ?? 'self', conds: [], measure: 'count', field: '' }] })}>
          <Plus size={14} aria-hidden="true" />Add a figure
        </button>
      )}
    </div>
  );
}

function ShowStep({ b, change }: { b: CardBody; change: Change }) {
  const coll = collectionOf(b.source, b.module);
  const fs = fieldsOf(coll);
  const emptyText = (
    <label className="cb-lab">When there is nothing to show<input value={b.empty} maxLength={120} onChange={(e) => change({ empty: e.target.value })} data-testid="card-empty" /></label>
  );
  if (b.type === 'list') {
    return (
      <div className="cb-fields">
        <div className="cb-lab">Columns <span className="muted">(up to {LIMITS.columns}; the first links to the record)</span>
          <div className="cb-checks-list" data-testid="card-columns">
            {fs.map((f) => {
              const on = b.columns.includes(f.key);
              return <label key={f.key} className="cb-check"><input type="checkbox" checked={on} disabled={!on && b.columns.length >= LIMITS.columns} onChange={(e) => change({ columns: e.target.checked ? [...b.columns, f.key] : b.columns.filter((x) => x !== f.key) })} />{f.label}</label>;
            })}
          </div>
        </div>
        <label className="cb-check"><input type="checkbox" checked={b.viewAll} onChange={(e) => change({ viewAll: e.target.checked })} />Link to the full list</label>
        {emptyText}
      </div>
    );
  }
  if (b.type === 'chart') {
    const money = fs.filter((f) => f.type === 'currency' || f.type === 'number');
    return (
      <div className="cb-fields">
        <label className="cb-lab">Group by<select value={b.chart.group} onChange={(e) => change({ chart: { ...b.chart, group: e.target.value } })} data-testid="card-chart-group">{fs.filter((f) => f.type !== 'date').map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
        <div className="cb-two">
          <label className="cb-lab">Measure<select value={b.chart.measure} onChange={(e) => change({ chart: { ...b.chart, measure: e.target.value as 'count' | 'sum' } })}><option value="count">How many</option><option value="sum">Total of</option></select></label>
          {b.chart.measure === 'sum' && <label className="cb-lab">Field<select value={b.chart.field} onChange={(e) => change({ chart: { ...b.chart, field: e.target.value } })}><option value="">Pick…</option>{money.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>}
        </div>
        <div className="cb-lab">Chart
          <div className="cb-seg" role="group" aria-label="Chart">
            {(['bar', 'donut'] as const).map((k) => <button key={k} type="button" aria-pressed={b.chart.kind === k} onClick={() => change({ chart: { ...b.chart, kind: k } })}>{k === 'bar' ? 'Bars' : 'Donut'}</button>)}
          </div>
        </div>
        {emptyText}
      </div>
    );
  }
  if (b.type === 'alert') {
    return (
      <div className="cb-fields">
        <label className="cb-lab">Message<input value={b.alert.message} maxLength={200} onChange={(e) => change({ alert: { ...b.alert, message: e.target.value } })} data-testid="card-alert-message"
          placeholder={b.alert.scope === 'self' ? 'KYC is due on {cf.kycDue}' : 'Overdue: {count}'} />
          <small className="muted">{b.alert.scope === 'self' ? 'Put a field in braces to show its value, like {name}.' : '{count} shows how many records match.'}</small></label>
        <div className="cb-lab">Tone
          <div className="cb-seg" role="group" aria-label="Tone">
            {(['info', 'ok', 'warn', 'danger'] as const).map((t) => <button key={t} type="button" aria-pressed={b.alert.tone === t} onClick={() => change({ alert: { ...b.alert, tone: t } })}>{({ info: 'Note', ok: 'Good', warn: 'Warning', danger: 'Serious' } as const)[t]}</button>)}
          </div>
        </div>
        <label className="cb-lab">Button <span className="muted">(optional)</span><input value={b.alert.button} maxLength={30} onChange={(e) => change({ alert: { ...b.alert, button: e.target.value } })} placeholder={b.alert.scope === 'self' ? 'Log a call' : 'Open the list'} /></label>
      </div>
    );
  }
  if (b.type === 'fields') {
    return (
      <div className="cb-fields">
        <div className="cb-lab">Columns<div className="cb-seg" role="group" aria-label="Columns">{[1, 2, 3].map((n) => <button key={n} type="button" aria-pressed={b.fields.columns === n} onClick={() => change({ fields: { ...b.fields, columns: n } })}>{n}</button>)}</div></div>
        <label className="cb-check"><input type="checkbox" checked={b.fields.hideEmpty} onChange={(e) => change({ fields: { ...b.fields, hideEmpty: e.target.checked } })} />Leave out fields with no value</label>
        {emptyText}
      </div>
    );
  }
  if (b.type === 'checklist') return <div className="cb-fields"><label className="cb-check"><input type="checkbox" checked={b.progress} onChange={(e) => change({ progress: e.target.checked })} />Show a progress bar</label></div>;
  return <div className="cb-fields">{emptyText}</div>;
}

function ActionsStep({ b, change }: { b: CardBody; change: Change }) {
  const max = b.type === 'actions' ? LIMITS.buttons : LIMITS.headerButtons;
  const set = (n: number, a: Partial<CardAction>) => change({ actions: b.actions.map((x, k) => (k === n ? { ...x, ...a } : x)) });
  const forms = [...setupModules().map((m) => ({ key: m.key as string, name: m.name })), { key: 'tasks', name: 'Tasks' }];
  return (
    <div className="cb-fields" data-testid="card-actions">
      <p className="muted">{b.type === 'actions' ? `Up to ${max} buttons.` : `Up to ${max} small buttons in the card’s header.`} A form opens already linked to {b.place === 'record' ? 'this record' : 'nothing'}; the person still saves it.</p>
      {b.actions.map((a, n) => (
        <fieldset key={n} className="cb-metric">
          <legend>Button {n + 1}</legend>
          <div className="cb-two">
            <label className="cb-lab">Label<input value={a.label} maxLength={30} onChange={(e) => set(n, { label: e.target.value })} data-testid={`action-${n}-label`} /></label>
            <label className="cb-lab">Does
              <select value={a.kind} onChange={(e) => set(n, { kind: e.target.value as CardAction['kind'] })} data-testid={`action-${n}-kind`}>
                <option value="new">Opens a new record form</option>{b.place === 'record' && <option value="log">Logs an activity</option>}<option value="link">Opens a link</option>
              </select>
            </label>
          </div>
          {a.kind === 'new' && <label className="cb-lab">Form<select value={a.module} onChange={(e) => set(n, { module: e.target.value })} data-testid={`action-${n}-module`}><option value="">Pick…</option>{forms.map((f) => <option key={f.key} value={f.key}>{collectionName(f.key)}</option>)}</select></label>}
          {a.kind === 'link' && <label className="cb-lab">Link<input value={a.url} maxLength={300} placeholder="https://wa.me/{phone}" onChange={(e) => set(n, { url: e.target.value })} data-testid={`action-${n}-url`} /><small className="muted">Starts with https://. Put a field in braces to fill it in.</small></label>}
          <button type="button" className="btn btn-ghost danger" onClick={() => change({ actions: b.actions.filter((_x, k) => k !== n) })}><Trash2 size={14} aria-hidden="true" />Remove button {n + 1}</button>
        </fieldset>
      ))}
      {b.actions.length < max && <button type="button" className="btn" data-testid="action-add" onClick={() => change({ actions: [...b.actions, { label: '', kind: 'new', module: b.module ?? 'leads', prefill: '', url: '' }] })}><Plus size={14} aria-hidden="true" />Add a button</button>}
    </div>
  );
}

function WhoStep({ b, change, roles, branches }: { b: CardBody; change: Change; roles: { id: string; name: string }[]; branches: { id: string; name: string }[] }) {
  const some = b.who.branches !== 'all';
  return (
    <div className="cb-fields">
      <div className="cb-lab">Roles that see it
        <div className="cb-checks-list" data-testid="card-roles">
          {roles.map((r) => <label key={r.id} className="cb-check"><input type="checkbox" checked={b.who.roles.includes(r.id)} onChange={(e) => change({ who: { ...b.who, roles: e.target.checked ? [...b.who.roles, r.id] : b.who.roles.filter((x) => x !== r.id) } })} />{r.name}</label>)}
        </div>
        <small className="muted">People still see only the records and fields their role allows.</small>
      </div>
      <div className="cb-lab">Branches
        <div className="cb-seg" role="group" aria-label="Branches">
          <button type="button" aria-pressed={!some} onClick={() => change({ who: { ...b.who, branches: 'all' } })}>All branches</button>
          <button type="button" aria-pressed={some} onClick={() => change({ who: { ...b.who, branches: some ? b.who.branches : [] } })} data-testid="card-branches-some">Some branches</button>
        </div>
        {some && <div className="cb-checks-list">{branches.map((x) => <label key={x.id} className="cb-check"><input type="checkbox" checked={(b.who.branches as string[]).includes(x.id)} onChange={(e) => change({ who: { ...b.who, branches: e.target.checked ? [...(b.who.branches as string[]), x.id] : (b.who.branches as string[]).filter((y) => y !== x.id) } })} />{x.name}</label>)}</div>}
      </div>
      {b.place === 'record' && b.module && b.type !== 'alert' && (
        <div className="cb-lab">Only on some records
          <Switch on={!!b.when} label="Only on some records" testId="card-when" onChange={(on) => change({ when: on ? newCond(b.module!) : null })} />
          {b.when && <CondRow coll={b.module} c={b.when} label="Shows when" onChange={(c) => change({ when: c })} />}
        </div>
      )}
      {b.type !== 'alert' && b.type !== 'actions' && (
        <label className="cb-check"><input type="checkbox" checked={b.hideEmpty} onChange={(e) => change({ hideEmpty: e.target.checked })} data-testid="card-hide-empty" />{b.type === 'checklist' ? 'Hide it once every item is done' : 'Hide it when it has nothing to show'}</label>
      )}
    </div>
  );
}

function SizeStep({ b, change }: { b: CardBody; change: Change }) {
  return (
    <div className="cb-fields">
      <div className="cb-lab">Width <span className="muted">(of 12 columns; it can be changed where it is placed)</span>
        <div className="cb-seg" role="group" aria-label="Width">{SIZES.map((n) => <button key={n} type="button" aria-pressed={b.size === n} onClick={() => change({ size: n })} data-testid={`card-size-${n}`}>{n === 12 ? 'Full' : n === 6 ? 'Half' : n === 4 ? 'Third' : n === 3 ? 'Quarter' : 'Two thirds'}</button>)}</div>
      </div>
      <div className="cb-lab">On phones
        <div className="cb-seg" role="group" aria-label="On phones">
          {(['show', 'collapse', 'hide'] as const).map((p) => <button key={p} type="button" aria-pressed={b.phone === p} onClick={() => change({ phone: p })} data-testid={`card-phone-${p}`}>{({ show: 'In full', collapse: 'Folded', hide: 'Not shown' } as const)[p]}</button>)}
        </div>
      </div>
    </div>
  );
}

function Review({ card, b, roles, branches, blocks, changed, beforePublish, onDone, onGone }: {
  card: CardDef; b: CardBody; roles: { id: string; name: string }[]; branches: { id: string; name: string }[]; blocks: number; changed: boolean;
  beforePublish: () => Promise<void>; onDone: (c: CardDef) => void; onGone: () => void;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [back, setBack] = useState<number | null>(null);
  const [del, setDel] = useState(false);
  const run = async (f: () => Promise<CardDef>) => {
    setBusy(true); setErr('');
    try { onDone(await f()); setNote(''); } catch (e) { setErr(e instanceof Error ? e.message : 'That did not work.'); }
    setBusy(false);
  };
  return (
    <div className="cb-fields">
      <ul className="cb-sum" data-testid="card-summary">{summary(b, roles, branches).map(([k, v]) => <li key={k}><b>{k}</b><span>{v}</span></li>)}</ul>
      <label className="cb-lab">What changed <span className="muted">(optional, kept with the version)</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} data-testid="card-note" /></label>
      <div className="cb-row">
        <button type="button" className="btn btn-primary" disabled={busy || !!blocks || !changed} data-testid="card-publish"
          onClick={() => run(async () => { await beforePublish(); return cardsApi.publish(card.id, note.trim()); })}>
          {card.published ? `Publish as v${card.version + 1}` : 'Publish'}
        </button>
        {!changed && <span className="muted">Nothing new to publish.</span>}
        {!!blocks && <span className="muted">Fix the checks first.</span>}
        {err && <span className="err" role="alert">{err}</span>}
      </div>
      {card.versions.length > 0 && (
        <div className="cb-lab">Versions
          <ol className="cb-vers" data-testid="card-versions">
            {card.versions.map((v) => (
              <li key={v.version}>
                <b>v{v.version}</b><span>{v.note || 'No note'}<small>{whenText(v.at)}{byName(v.by) ? ` · ${byName(v.by)}` : ''}</small></span>
                {v.version === card.version ? <span className="cb-st live">Live</span>
                  : <button type="button" className="btn btn-ghost" onClick={() => setBack(v.version)} data-testid={`card-rollback-${v.version}`}><RotateCcw size={14} aria-hidden="true" />Roll back</button>}
              </li>
            ))}
          </ol>
        </div>
      )}
      <div><button type="button" className="btn btn-ghost danger" onClick={() => setDel(true)} data-testid="card-delete"><Trash2 size={14} aria-hidden="true" />Delete this card</button></div>
      {back !== null && (
        <Dialog title={`Roll back to v${back}?`} onClose={() => setBack(null)} foot={<>
          <button type="button" className="btn" onClick={() => setBack(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} data-testid="card-rollback-confirm" onClick={() => { const v = back; setBack(null); void run(() => cardsApi.rollback(card.id, v)); }}>Publish v{back} again</button>
        </>}>
          <p>v{back} goes live again as v{card.version + 1}, and becomes the draft. Nothing is lost: v{card.version} stays in the list.</p>
        </Dialog>
      )}
      {del && (
        <Dialog title={`Delete “${b.name}”?`} onClose={() => setDel(false)} foot={<>
          <button type="button" className="btn" onClick={() => setDel(false)}>Keep it</button>
          <button type="button" className="btn btn-danger" disabled={busy} data-testid="card-delete-confirm" onClick={async () => { setBusy(true); try { await cardsApi.remove(card.id); onGone(); } catch (e) { setErr(e instanceof Error ? e.message : 'It could not be deleted.'); setBusy(false); setDel(false); } }}>Delete the card</button>
        </>}>
          <p>It comes off every layout draft and every Dashboard. This cannot be undone.</p>
        </Dialog>
      )}
    </div>
  );
}

/* ---------- the live preview ---------- */

function Preview({ b, roles }: { b: CardBody; roles: { id: string; name: string }[] }) {
  const { user } = useAuth();
  const [roleId, setRoleId] = useState(user?.roleId ?? 'role-admin');
  const [recId, setRecId] = useState('');
  const [phone, setPhone] = useState(false);
  const [scope, setScope] = useState<'mine' | 'bank'>('bank');
  const recs = b.place === 'record' && b.module ? getAllSync<Rec>(b.module).slice(0, 60) : [];
  const auto = useMemo(() => sampleRecord(b), [b.module, b.place]); // eslint-disable-line react-hooks/exhaustive-deps
  const record = recs.find((r) => r.id === recId) ?? auto;
  const me = user ? { id: user.id, role: user.role, roleId, branchId: user.branchId ?? null } : null;
  const ctx = { record, module: b.module, scope, me };
  const r = evaluate(b, ctx, { phone });
  const label = (r0: Rec) => String(r0.name ?? r0.subject ?? r0.quoteNumber ?? r0.id);
  const span = phone ? 12 : b.size;
  return (
    <section className="su-card cb-pv" aria-label="Preview" data-testid="card-preview">
      <div className="cb-pv-h">
        <b>Preview</b>
        <select aria-label="See it as" value={roleId} onChange={(e) => setRoleId(e.target.value)} data-testid="preview-role">{roles.map((x) => <option key={x.id} value={x.id}>As {x.name}</option>)}</select>
        {b.place === 'record' ? (
          <select aria-label="On the record" value={record?.id ?? ''} onChange={(e) => setRecId(e.target.value)} data-testid="preview-record">
            {!recs.length && <option value="">No records</option>}{recs.map((x) => <option key={x.id} value={x.id}>{label(x)}</option>)}
          </select>
        ) : (
          <select aria-label="View" value={scope} onChange={(e) => setScope(e.target.value as 'mine' | 'bank')} data-testid="preview-scope"><option value="bank">Bank view</option><option value="mine">My view</option></select>
        )}
        <div className="cb-seg sm" role="group" aria-label="Screen">
          <button type="button" aria-pressed={!phone} aria-label="Desktop" onClick={() => setPhone(false)}><Monitor size={14} /></button>
          <button type="button" aria-pressed={phone} aria-label="Phone" onClick={() => setPhone(true)} data-testid="preview-phone"><Smartphone size={14} /></button>
        </div>
      </div>
      <div className={phone ? 'cb-phone' : 'cb-strip'}>
        <CardView card={b} ctx={ctx} phone={phone} ghost result={r} span={span} />
        {!phone && span < 12 && <div className="cb-gh" style={{ gridColumn: `span ${12 - span}` }}>Other cards</div>}
      </div>
    </section>
  );
}
