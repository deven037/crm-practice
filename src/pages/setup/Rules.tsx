/**
 * Setup › Rules. Each module has its own Rules page (each module's ToolBox › Rules opens it): a
 * list of that module's rules and New rule, which opens a full form for any kind of rule. A rule can
 * apply to every layout of the module or only to the layouts chosen. Everything is saved to the
 * Setup draft and goes live when Setup is published.
 */
import { oneTitle } from '../../modules';
import { currencySymbol, usesLakh } from '../../bankFormat';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Ban, Building2, Check, Copy, FileText, Footprints, Info, LayoutTemplate,
  Lock, Megaphone, Package, Play, Plus, Route, Search, Split, Stamp, Target, Ticket, Trash2, TrendingUp, User, X,
} from 'lucide-react';
import { getAllSync } from '../../data/store';
import type { CustomFieldModule, PageLayout, RuleCondition, SetupRule, SetupRuleKind } from '../../types';
import { CUSTOM_FIELD_MODULES } from '../../types';
import { useSetup } from './SetupContext';
import { Dialog, ScreenHead, Switch } from './setupBits';
import { MODULES, moduleName, stagesOf, STAGE_FIELD } from './setupLogic';
import { testRule, type RuleTestResult } from './setupApi';
import { ApprovalSwitch } from './ApprovalSwitch';
import {
  blankDraft, condFields, draftOf, EVENT_NAME, eventsFor, fieldFor, KIND_LOOK, KIND_ORDER, layoutsOf, moneyHint, needsValue, one,
  OPS_FOR, problemsOf, sameRule, sentence, toRule, whenText, withKind, type CondField, type Problem, type RuleDraft,
} from './ruleForm';

const isModule = (m: string | null | undefined): m is CustomFieldModule => !!m && (CUSTOM_FIELD_MODULES as readonly string[]).includes(m);
const KIND_ICON: Record<SetupRuleKind, typeof Route> = { assignment: Route, duplicate: Copy, validation: Ban, stage: Footprints, approval: Stamp };
const MOD_ICON: Record<string, typeof Target> = { leads: Target, contacts: User, accounts: Building2, deals: TrendingUp, quotes: FileText, products: Package, campaigns: Megaphone, tickets: Ticket };
const color = (m: CustomFieldModule) => MODULES.find((x) => x.key === m)?.color ?? 'var(--bank-primary)';

function ModIcon({ module, size = 20 }: { module: CustomFieldModule; size?: number }) {
  const I = MOD_ICON[module] ?? Target;
  return <span className="rx-mod" style={{ ['--c' as string]: color(module) }} aria-hidden="true"><I size={size} /></span>;
}
const KindPill = ({ kind }: { kind: SetupRuleKind }) => <span className="pill" style={{ ['--c' as string]: KIND_LOOK[kind].color }}><i />{KIND_LOOK[kind].name}</span>;
const LayoutTags = ({ r }: { r: SetupRule }) => (
  <span className="rx-lays">{r.layouts?.length ? r.layouts.map((l) => <span key={l} className="rx-tag on">{l}</span>) : <span className="rx-tag">All layouts</span>}</span>
);

/* ---------- Setup › Rules: every module ---------- */

export function Rules() {
  const { settings } = useSetup();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const asked = sp.get('module');
  if (isModule(asked)) return <Navigate to={`/setup/rules/${asked}${sp.get('new') ? '/new' : ''}`} replace />;
  return (
    <>
      <ScreenHead eyebrow="Build · rules" title="Rules" text="Each module keeps its own rules. Open a module to see, add or change its rules; a rule can apply to every layout or only the layouts you choose." />
      <ApprovalSwitch />
      <div className="rx-ov">
        {MODULES.map((m, i) => {
          const rs = settings.setupRules.filter((r) => r.module === m.key);
          const scoped = rs.filter((r) => r.layouts?.length).length;
          return (
            <button key={m.key} type="button" className="rx-ovc" style={{ animationDelay: `${i * 35}ms` }} onClick={() => navigate(`/setup/rules/${m.key}`)} data-testid={`setup-rules-module-${m.key}`}>
              <span className="rx-ovc-top"><ModIcon module={m.key} size={17} /><b>{m.name}</b><ArrowRight size={15} aria-hidden="true" /></span>
              <span className="rx-big">{rs.length}<small>{rs.length === 1 ? ' rule' : ' rules'}</small></span>
              <span className="rx-bar" aria-hidden="true">
                {KIND_ORDER.map((k) => { const n = rs.filter((r) => r.kind === k).length; return n ? <i key={k} style={{ ['--c' as string]: KIND_LOOK[k].color, width: `${(n / rs.length) * 100}%` }} /> : null; })}
              </span>
              <span className="rx-meta"><span>{rs.filter((r) => r.active).length} on</span><span>{!rs.length ? 'No rules yet' : scoped ? `${scoped} for chosen layouts` : 'All for every layout'}</span></span>
            </button>
          );
        })}
      </div>
      <div className="rx-legend">{KIND_ORDER.map((k) => <span key={k} style={{ ['--c' as string]: KIND_LOOK[k].color }}><i />{KIND_LOOK[k].name}</span>)}</div>
    </>
  );
}

/* ---------- one module's rules ---------- */

export function ModuleRules() {
  const { module: param } = useParams();
  const { settings, edit, state } = useSetup();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<SetupRuleKind | ''>('');
  const [lay, setLay] = useState('');
  const [layOpen, setLayOpen] = useState(false);
  if (!isModule(param)) {
    // Old links point at a rule id: open that rule in its module.
    const r = settings.setupRules.find((x) => x.id === param);
    if (!r && !state) return null;
    return <Navigate to={r ? `/setup/rules/${r.module}/${encodeURIComponent(r.id)}` : '/setup/rules'} replace />;
  }
  const module = param;
  const all = settings.setupRules.filter((r) => r.module === module).sort((a, b) => a.order - b.order);
  const layouts = layoutsOf(module, getAllSync<PageLayout>('pageLayouts'), getAllSync<{ layoutName?: string | null }>(module));
  const hasStages = stagesOf(module, settings.statusCodeSets).length > 0;
  const needle = q.trim().toLowerCase();
  const shown = all.filter((r) => (!kind || r.kind === kind) && (!lay || !r.layouts?.length || r.layouts.includes(lay)) && (!needle || `${r.name} ${r.description ?? ''}`.toLowerCase().includes(needle)));
  const live = new Map((state?.live?.setupRules ?? []).map((r) => [r.id, r]));
  const status = (r: SetupRule) => { const was = live.get(r.id); return !state?.live ? '' : !was ? 'New' : sameRule(was, r) ? '' : 'Changed'; };
  const toggle = (r: SetupRule) => edit((s) => ({ ...s, setupRules: s.setupRules.map((x) => (x.id === r.id ? { ...x, active: !x.active } : x)) }));
  const move = (r: SetupRule, by: -1 | 1) => {
    const i = all.findIndex((x) => x.id === r.id);
    const other = all[i + by];
    if (!other) return;
    const [a, b] = [r.order === other.order ? i : r.order, r.order === other.order ? i + by : other.order];
    edit((s) => ({ ...s, setupRules: s.setupRules.map((x) => (x.id === r.id ? { ...x, order: b } : x.id === other.id ? { ...x, order: a } : x)) }));
  };
  const open = (r: SetupRule) => navigate(`/setup/rules/${module}/${encodeURIComponent(r.id)}`);
  const title = `${oneTitle(module)} rules`;

  return (
    <>
      <div className="rx-head">
        <ModIcon module={module} />
        <div><h2>{title}</h2><p>Rules for {moduleName(module).toLowerCase()} only. Each rule can apply to every layout or only the layouts you choose.</p></div>
        <div className="rx-acts">
          <button type="button" className="btn" onClick={() => navigate('/setup/rules')}><Split size={15} aria-hidden="true" />All modules</button>
          <button type="button" className="btn btn-primary" onClick={() => navigate(`/setup/rules/${module}/new`)} data-testid="setup-new-rule"><Plus size={15} aria-hidden="true" />New rule</button>
        </div>
      </div>
      <div className="rx-kinds" role="toolbar" aria-label="Rule type">
        <button type="button" aria-pressed={!kind} onClick={() => setKind('')}>All rules <b>{all.length}</b></button>
        {KIND_ORDER.filter((k) => hasStages || k !== 'stage').map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} data-testid={`rules-kind-${k}`}>
            <i style={{ ['--c' as string]: KIND_LOOK[k].color }} />{KIND_LOOK[k].name} <b>{all.filter((r) => r.kind === k).length}</b>
          </button>
        ))}
      </div>
      <div className="rx-tools">
        <label className="rx-search"><Search size={15} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a rule" aria-label="Find a rule" /></label>
        <span className="su-pop-wrap">
          <button type="button" className={`fchip${lay ? ' set' : ''}`} aria-expanded={layOpen} onClick={() => setLayOpen(!layOpen)} data-testid="rules-layout-filter"><LayoutTemplate size={15} aria-hidden="true" />{lay ? `Layout: ${lay}` : 'Any layout'}</button>
          {layOpen && (
            <div className="su-pop" role="listbox" aria-label="Layout" onMouseLeave={() => setLayOpen(false)}>
              {[{ name: '', count: 0 }, ...layouts].map((l) => (
                <button key={l.name || 'any'} type="button" role="option" aria-selected={lay === l.name} onClick={() => { setLay(l.name); setLayOpen(false); }}>
                  {lay === l.name ? <Check size={13} /> : <span style={{ width: 13 }} />}{l.name || 'Any layout'}{l.name && <small className="muted" style={{ marginLeft: 'auto' }}>{l.count}</small>}
                </button>
              ))}
            </div>
          )}
        </span>
        <span className="muted rx-note">Rules run top to bottom. The first assignment rule that matches wins.</span>
      </div>
      {shown.length ? (
        <>
          <div className="su-card rx-table-wrap">
            <table className="rx-table">
              <thead><tr><th>#</th><th>Rule</th><th>Type</th><th>When</th><th>Applies to</th><th>On</th><th>Draft</th></tr></thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={r.id} className={r.active ? '' : 'off'} onClick={() => open(r)} style={{ animationDelay: `${i * 25}ms` }} data-testid={`setup-rule-${r.id}`}>
                    <td className="rx-ord" onClick={(e) => e.stopPropagation()}>
                      <span>{all.indexOf(r) + 1}</span>
                      <button type="button" className="rx-mv" aria-label={`Move ${r.name} up`} disabled={all.indexOf(r) === 0} onClick={() => move(r, -1)}><ArrowUp size={13} /></button>
                      <button type="button" className="rx-mv" aria-label={`Move ${r.name} down`} disabled={all.indexOf(r) === all.length - 1} onClick={() => move(r, 1)}><ArrowDown size={13} /></button>
                    </td>
                    <td className="rx-nm"><button type="button" onClick={(e) => { e.stopPropagation(); open(r); }}><b>{r.name}</b></button><small>{r.description || `When ${whenText(r)}`}</small></td>
                    <td><KindPill kind={r.kind} /></td>
                    <td className="muted rx-when">{whenText(r)}</td>
                    <td><LayoutTags r={r} /></td>
                    <td onClick={(e) => e.stopPropagation()}><Switch label={`${r.name} on`} on={r.active} onChange={() => toggle(r)} testId={`rules-toggle-${r.id}`} /></td>
                    <td>{status(r) && <span className="rx-tag rx-chg">{status(r)}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rx-cards">
            {shown.map((r) => (
              <div key={r.id} className={`su-card rx-card${r.active ? '' : ' off'}`}>
                <div className="rx-card-top">
                  <button type="button" onClick={() => open(r)}><b>{r.name}</b></button>
                  <Switch label={`${r.name} on`} on={r.active} onChange={() => toggle(r)} />
                </div>
                <div className="rx-card-mid"><KindPill kind={r.kind} /><span className="muted">{whenText(r)}</span>{status(r) && <span className="rx-tag rx-chg">{status(r)}</span>}</div>
                <LayoutTags r={r} />
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="su-card empty">
          <b>{all.length ? 'No rules match' : `No ${one(module)} rules yet`}</b>
          {all.length ? 'Clear the search or filters to see every rule.' : `Rules assign new ${moduleName(module).toLowerCase()}, catch duplicates, and stop saves or moves that break the bank’s policy.`}
          {!all.length && <div style={{ marginTop: 14 }}><button type="button" className="btn btn-primary" onClick={() => navigate(`/setup/rules/${module}/new`)}><Plus size={15} aria-hidden="true" />New rule</button></div>}
        </div>
      )}
    </>
  );
}

/* ---------- New rule / edit a rule ---------- */

const Sec = ({ n, c, title, text, id, right, children }: { n: number; c?: string; title: ReactNode; text: string; id: string; right?: ReactNode; children: ReactNode }) => (
  <section className="su-card rx-sec" id={id} aria-label={typeof title === 'string' ? title : undefined}>
    <div className="rx-sec-h"><span className="rx-n" style={{ ['--c' as string]: c ?? 'var(--bank-primary)' }}>{n}</span><div><h3>{title}</h3><p>{text}</p></div>{right}</div>
    {children}
  </section>
);
const Err = ({ ps, k, show }: { ps: Problem[]; k: string; show: boolean }) => {
  const p = show ? ps.find((x) => x.key === k) : undefined;
  return p ? <div className="err" role="alert">{p.text}</div> : null;
};

export function RuleEditor() {
  const { module: param, id } = useParams();
  const [sp] = useSearchParams();
  const { settings, edit, state, users } = useSetup();
  const navigate = useNavigate();
  const module = isModule(param) ? param : null;
  const existing = id ? settings.setupRules.find((r) => r.id === id) : undefined;
  const [d, setD] = useState<RuleDraft | null>(null);
  const [showErr, setShowErr] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [useFx, setUseFx] = useState(false);
  const side = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!module || d) return;
    if (id && !existing) return;
    const order = Math.max(-1, ...settings.setupRules.map((r) => r.order)) + 1;
    const fresh = existing ? draftOf(existing) : blankDraft(module, order, sp.get('layout') ?? undefined);
    setD(fresh);
    setUseFx(Boolean(fresh.formula));
  }, [module, id, existing, d, settings.setupRules, sp]);

  const layouts = useMemo(() => (module ? layoutsOf(module, getAllSync<PageLayout>('pageLayouts'), getAllSync<{ layoutName?: string | null }>(module)) : []), [module]);
  if (!module) return <Navigate to="/setup/rules" replace />;
  if (id && !existing && state) return <Navigate to={`/setup/rules/${module}`} replace />;
  if (!d) return null;

  const stages = stagesOf(module, settings.statusCodeSets);
  const hasStages = Boolean(STAGE_FIELD[module]) && stages.length > 0;
  const stageLabel = STAGE_FIELD[module] === 'stage' ? 'Stage' : 'Status';
  const core = state?.core[module] ?? [];
  const fields = condFields(module, settings, core, layouts.map((l) => l.name), d.when.event.startsWith('stage'));
  const ps = problemsOf(d, layouts.map((l) => l.name), stageLabel);
  const put = (fn: (x: RuleDraft) => RuleDraft) => setD((x) => (x ? fn(x) : x));
  const setThen = (then: SetupRule['then']) => put((x) => ({ ...x, then }));
  const roles = settings.roleDefs;
  // Read-only roles cannot decide, so they are not offered as approvers (fix batch 3, S2).
  const approverRoles = roles.filter((r) => (r.baseRole ?? (r.id === 'role-viewer' ? 'viewer' : 'rep')) !== 'viewer');
  const teams = settings.orgUnits.filter((u) => u.kind === 'team');
  const people = users.filter((u) => u.active);
  const dupFields = [...core.filter((f) => ['text', 'dropdown'].includes(f.type)), ...settings.customFieldDefs.filter((f) => f.module === module && ['text', 'dropdown', 'email', 'phone'].includes(f.type))];
  const names = {
    role: (rid: string) => roles.find((r) => r.id === rid)?.name ?? rid,
    team: (tid: string) => `${teams.find((t) => t.id === tid)?.name ?? tid} team`,
    person: (uid: string) => people.find((u) => u.id === uid)?.name ?? users.find((u) => u.id === uid)?.name ?? uid,
    field: (key: string) => dupFields.find((f) => f.key === key)?.label ?? key,
  };
  const words = sentence(d, names);
  const bad = (k: string) => showErr && ps.some((p) => p.key === k);
  const back = () => navigate(`/setup/rules/${module}`);
  const jump = (key: string) => {
    const where: Record<string, string> = { name: 'rf-name', kind: 'rf-kind', layouts: 'rf-layouts', event: 'rf-when', stage: 'rf-when' };
    document.getElementById(where[key] ?? (key.startsWith('cond') ? 'rf-if' : 'rf-then'))?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const save = () => {
    if (ps.length) {
      setShowErr(true);
      side.current?.classList.remove('rx-shake'); void side.current?.offsetWidth; side.current?.classList.add('rx-shake');
      jump(ps[0].key);
      return;
    }
    const rule = toRule({ ...d, formula: useFx ? d.formula : undefined });
    edit((s) => ({ ...s, setupRules: existing ? s.setupRules.map((r) => (r.id === rule.id ? rule : r)) : [...s.setupRules, rule] }));
    back();
  };
  const evs = d.kind ? eventsFor(d.kind, hasStages) : [];
  const t = d.then;
  const chips = (all: { id: string; name: string }[], on: string[], set: (ids: string[]) => void, key: string, testPrefix: string) => (
    <div className={`rx-chips${bad(key) ? ' bad' : ''}`}>
      {all.map((x) => {
        const sel = on.includes(x.id);
        return <button key={x.id} type="button" role="checkbox" aria-checked={sel} className="rx-chip" onClick={() => set(sel ? on.filter((y) => y !== x.id) : [...on, x.id])} data-testid={`${testPrefix}-${x.id}`}>{sel && <Check size={13} aria-hidden="true" />}{x.name}</button>;
      })}
    </div>
  );
  const radios = <T extends string>(opts: [T, string][], value: T, set: (v: T) => void, label: string, testPrefix?: string) => (
    <div className="rx-radios" role="radiogroup" aria-label={label}>
      {opts.map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={value === v} className="rx-rb" onClick={() => set(v)} data-testid={testPrefix ? `${testPrefix}-${v}` : undefined}>{l}</button>)}
    </div>
  );

  return (
    <div className="rx-form" data-testid="rule-form">
      <button type="button" className="rx-back" onClick={back}><ArrowLeft size={15} aria-hidden="true" />{oneTitle(module)} rules</button>
      <div className="rx-head">
        <span className="rx-mod" style={{ ['--c' as string]: d.kind ? KIND_LOOK[d.kind].color : color(module) }} aria-hidden="true">{d.kind ? (() => { const I = KIND_ICON[d.kind!]; return <I size={20} />; })() : <Split size={20} />}</span>
        <div><h2>{existing ? existing.name : `New ${one(module)} rule`}</h2><p>Saved to the Setup draft. It goes live for everyone when Setup is published.</p></div>
      </div>
      <div className="rx-grid">
        <div className="rx-main">
          <Sec n={1} id="rf-name" title="Name" text="So people know what it does when it stops them." right={<span className="rx-on"><Switch label="Rule on" on={d.active} onChange={(v) => put((x) => ({ ...x, active: v }))} />{d.active ? 'On' : 'Off'}</span>}>
            <div className="rx-fields">
              <div className={`f${bad('name') ? ' bad' : ''}`}><label htmlFor="rf-name-in">Rule name</label><input id="rf-name-in" value={d.name} maxLength={120} placeholder="e.g. Home loans need LTV under 80%" onChange={(e) => put((x) => ({ ...x, name: e.target.value }))} data-testid="rule-name" /><Err ps={ps} k="name" show={showErr} /></div>
              <div className="f"><label htmlFor="rf-desc">Why it exists <span className="muted">(optional)</span></label><textarea id="rf-desc" value={d.description ?? ''} maxLength={500} placeholder="e.g. RBI cap for home loans over ₹30 lakh." onChange={(e) => put((x) => ({ ...x, description: e.target.value }))} /></div>
            </div>
          </Sec>

          <Sec n={2} id="rf-kind" title="Rule type" text="What should the rule do?">
            <div className="rx-kindcards" role="radiogroup" aria-label="Rule type">
              {KIND_ORDER.map((k) => {
                const off = k === 'stage' && !hasStages;
                const I = KIND_ICON[k];
                return (
                  <button key={k} type="button" role="radio" aria-checked={d.kind === k} className="rx-kind" disabled={off} style={{ ['--c' as string]: KIND_LOOK[k].color }}
                    onClick={() => put((x) => withKind(x, k, hasStages, stages))} data-testid={`rule-kind-${k}`}>
                    <span className="rx-ki"><I size={16} aria-hidden="true" /></span><b>{KIND_LOOK[k].name}</b>
                    <small>{off ? `${moduleName(module)} have no stages.` : KIND_LOOK[k].say}</small>
                    <span className="rx-ok" aria-hidden="true"><Check size={12} /></span>
                  </button>
                );
              })}
            </div>
            <Err ps={ps} k="kind" show={showErr} />
          </Sec>

          <Sec n={3} id="rf-layouts" title="Applies to" text="Every layout has its own needs. Limit the rule to the layouts it is meant for.">
            {radios<'all' | 'some'>([['all', `All ${one(module)} layouts`], ['some', 'Only these layouts']], d.scope, (v) => put((x) => ({ ...x, scope: v, layouts: v === 'all' ? [] : x.layouts })), 'Applies to', 'rule-scope')}
            {d.scope === 'some' ? (
              <div className={`rx-lpick${bad('layouts') ? ' bad' : ''}`}>
                {layouts.map((l) => {
                  const on = d.layouts?.includes(l.name) ?? false;
                  return (
                    <button key={l.name} type="button" role="checkbox" aria-checked={on} className="rx-lp" onClick={() => put((x) => ({ ...x, layouts: on ? (x.layouts ?? []).filter((y) => y !== l.name) : [...(x.layouts ?? []), l.name] }))} data-testid={`rule-layout-${l.name}`}>
                      <span className="rx-bx" aria-hidden="true"><Check size={12} /></span><span><b>{l.name}</b><small>{l.count} {l.count === 1 ? one(module) : moduleName(module).toLowerCase()}</small></span>
                    </button>
                  );
                })}
                {(d.layouts ?? []).filter((n) => !layouts.some((l) => l.name === n)).map((n) => (
                  <button key={n} type="button" role="checkbox" aria-checked="true" className="rx-lp gone" onClick={() => put((x) => ({ ...x, layouts: (x.layouts ?? []).filter((y) => y !== n) }))}>
                    <span className="rx-bx" aria-hidden="true"><X size={12} /></span><span><b>{n}</b><small>No longer exists. Click to remove.</small></span>
                  </button>
                ))}
              </div>
            ) : <p className="muted rx-small">Runs for every {one(module)}, whatever layout it was made with, including layouts added later.</p>}
            <Err ps={ps} k="layouts" show={showErr} />
          </Sec>

          <Sec n={4} c="#5a6272" id="rf-when" title="When it runs" text={d.kind ? `The moment the rule checks the ${one(module)}.` : 'Choose a rule type first.'}>
            {d.kind && (
              <>
                {radios(evs.map((e) => [e, EVENT_NAME[e]] as [typeof e, string]), d.when.event, (e) => put((x) => ({ ...x, when: { event: e, stage: e.startsWith('stage') ? x.when.stage || stages[0] || '' : undefined }, conditions: e.startsWith('stage') ? x.conditions : x.conditions.filter((c) => fieldFor(fields, c.field)?.type !== 'stage') })), 'When', 'rule-event')}
                {d.when.event.startsWith('stage') && (
                  <div className={`f rx-stage${bad('stage') ? ' bad' : ''}`}><label htmlFor="rf-stage">{stageLabel}</label>
                    <select id="rf-stage" value={d.when.stage ?? ''} onChange={(e) => put((x) => ({ ...x, when: { ...x.when, stage: e.target.value } }))} data-testid="rule-stage">
                      <option value="">Choose…</option>{stages.map((s) => <option key={s}>{s}</option>)}
                    </select><Err ps={ps} k="stage" show={showErr} />
                  </div>
                )}
              </>
            )}
          </Sec>

          <Sec n={5} c="#6d4fd6" id="rf-if" title={<>Only if <span className="muted rx-opt">(optional)</span></>} text={`Leave empty to run for every ${one(module)}${d.scope === 'some' && d.layouts?.length ? ' on the chosen layouts' : ''}. All conditions must be true.`}>
            <div className="rx-conds">
              {d.conditions.map((c, i) => (
                <CondRow key={i} i={i} c={c} fields={fields} bad={bad(`cond${i}`)}
                  set={(next) => put((x) => ({ ...x, conditions: x.conditions.map((y, j) => (j === i ? next : y)) }))}
                  remove={() => put((x) => ({ ...x, conditions: x.conditions.filter((_, j) => j !== i) }))} />
              ))}
            </div>
            {d.conditions.map((_, i) => <Err key={i} ps={ps} k={`cond${i}`} show={showErr} />)}
            <div className="rx-addrow">
              <button type="button" className="rx-add" onClick={() => { const f = fields[0]; put((x) => ({ ...x, conditions: [...x.conditions, { field: f?.label ?? 'Name', op: OPS_FOR[f?.type ?? 'text'][0], value: '' }] })); }} data-testid="rule-add-cond"><Plus size={13} aria-hidden="true" />Add condition</button>
              <button type="button" className="rx-add" onClick={() => { setUseFx(!useFx); if (useFx) put((x) => ({ ...x, formula: undefined })); }}>{useFx ? <X size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}{useFx ? 'Remove formula' : 'Add a formula (advanced)'}</button>
            </div>
            {useFx && (
              <div className="f rx-fx"><label htmlFor="rf-fx">Formula that must be true</label>
                <textarea id="rf-fx" className="mono" value={d.formula ?? ''} maxLength={2000} placeholder="e.g. Amount > Collateral value * 0.8" onChange={(e) => put((x) => ({ ...x, formula: e.target.value }))} />
                <small className="muted">Uses the same functions as formula fields. Publishing checks it.</small>
              </div>
            )}
          </Sec>

          <Sec n={6} c={d.kind ? KIND_LOOK[d.kind].color : undefined} id="rf-then" title="Then" text={d.kind ? KIND_LOOK[d.kind].say : 'What happens when the rule matches.'}>
            {!d.kind && <p className="muted rx-small">Choose a rule type first.</p>}
            {d.kind === 'assignment' && t.assign && (
              <div className="rx-then">
                <div className="f"><span className="flab">How to choose the person</span>
                  {radios<'round-robin' | 'least-busy' | 'person'>([['round-robin', 'Take turns (round robin)'], ['least-busy', `Fewest open ${moduleName(module).toLowerCase()}`], ['person', 'Particular people']], t.assign.method,
                    (m) => setThen({ assign: { method: m, teamId: m === 'person' ? null : t.assign!.teamId ?? null, userIds: m === 'person' ? t.assign!.userIds ?? [] : [] } }), 'How to choose', 'rule-assign')}
                </div>
                {t.assign.method === 'person' ? (
                  <div className="f"><span className="flab">People</span>{chips(people, t.assign.userIds ?? [], (ids) => setThen({ assign: { ...t.assign!, userIds: ids } }), 'people', 'rule-person')}<Err ps={ps} k="people" show={showErr} /></div>
                ) : (
                  <div className={`f${bad('team') ? ' bad' : ''}`}><label htmlFor="rf-team">Team</label>
                    <select id="rf-team" value={t.assign.teamId ?? ''} onChange={(e) => setThen({ assign: { ...t.assign!, teamId: e.target.value || null } })} data-testid="rule-team">
                      <option value="">Choose a team…</option>{teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
                    </select>
                    {!teams.length && <small className="muted">There are no teams yet. Add them in Setup › Branches &amp; teams.</small>}
                    <Err ps={ps} k="team" show={showErr} />
                  </div>
                )}
              </div>
            )}
            {d.kind === 'duplicate' && t.duplicate && (
              <div className="rx-then">
                <div className="f"><span className="flab">Compare these fields</span>{chips(dupFields.map((f) => ({ id: f.key, name: f.label })), t.duplicate.fields, (ids) => setThen({ duplicate: { ...t.duplicate!, fields: ids } }), 'dfields', 'rule-dfield')}<Err ps={ps} k="dfields" show={showErr} /></div>
                <div className="rx-two">
                  <div className="f"><span className="flab">How close</span>{radios<'exact' | 'similar'>([['exact', 'Exact match'], ['similar', 'Similar spelling']], t.duplicate.match, (m) => setThen({ duplicate: { ...t.duplicate!, match: m } }), 'How close')}</div>
                  <div className="f"><span className="flab">When one is found</span>{radios<'warn' | 'block'>([['warn', 'Warn, let them save'], ['block', 'Block the save']], t.duplicate.action, (a) => setThen({ duplicate: { ...t.duplicate!, action: a } }), 'When one is found', 'rule-dup')}</div>
                </div>
              </div>
            )}
            {(d.kind === 'validation' || d.kind === 'stage') && t.block && (
              <div className="rx-then">
                <div className={`f${bad('message') ? ' bad' : ''}`}><label htmlFor="rf-msg">Message people see</label>
                  <textarea id="rf-msg" value={t.block.message} maxLength={300} placeholder={d.kind === 'stage' ? 'e.g. Attach the sanction letter before disbursal.' : 'e.g. LTV must be 80% or less for a home loan.'} onChange={(e) => setThen({ block: { ...t.block!, message: e.target.value } })} data-testid="rule-message" />
                  <Err ps={ps} k="message" show={showErr} />
                </div>
                {t.block.message.trim() && <div className="rx-preview"><Ban size={16} aria-hidden="true" /><div><b>{d.kind === 'stage' ? `Can’t move this ${one(module)}` : d.when.event === 'delete' ? `Can’t delete this ${one(module)}` : `Can’t save this ${one(module)}`}</b>{t.block.message}</div></div>}
                <div className="f"><span className="flab">Who can still go ahead <span className="muted">(optional)</span></span>{chips(roles, t.block.exceptRoleIds ?? [], (ids) => setThen({ block: { ...t.block!, exceptRoleIds: ids } }), 'except', 'rule-except')}</div>
              </div>
            )}
            {d.kind === 'approval' && t.approval && (
              <div className="rx-then">
                <div className="f"><span className="flab">Who approves</span>{chips(approverRoles, t.approval.approverRoleIds, (ids) => setThen({ approval: { ...t.approval!, approverRoleIds: ids } }), 'approvers', 'rule-approver')}<Err ps={ps} k="approvers" show={showErr} />
                  {t.approval.approverRoleIds.length > 1 && (
                    <div className="rx-order">
                      {t.approval.approverRoleIds.map((rid, i) => (
                        <div key={rid} className="rx-oi"><span className="rx-oi-n">{i + 1}</span>{names.role(rid)}
                          <button type="button" className="btn btn-ghost sq" aria-label={`Ask ${names.role(rid)} earlier`} disabled={!i} onClick={() => { const a = [...t.approval!.approverRoleIds]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; setThen({ approval: { ...t.approval!, approverRoleIds: a } }); }}><ArrowUp size={14} /></button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="rx-two">
                  <div className="f"><label htmlFor="rf-esc">If nobody answers, ask</label>
                    <select id="rf-esc" value={t.approval.escalateRoleId ?? ''} onChange={(e) => setThen({ approval: { ...t.approval!, escalateRoleId: e.target.value || null } })}>
                      <option value="">Nobody (keep waiting)</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  </div>
                  <div className="f"><label htmlFor="rf-hrs">After <b>{t.approval.escalateAfterHours ?? 48} hours</b></label>
                    <input id="rf-hrs" type="range" min={4} max={168} step={4} disabled={!t.approval.escalateRoleId} value={t.approval.escalateAfterHours ?? 48} onChange={(e) => setThen({ approval: { ...t.approval!, escalateAfterHours: Number(e.target.value) } })} />
                  </div>
                </div>
                <div className="rx-preview warn"><Stamp size={16} aria-hidden="true" /><div>The {one(module)} waits in <b>Approvals</b> until it is approved. Someone other than the person who asked decides; only when nobody else can (a bank with one admin) may they decide it themselves, and the audit log says so.</div></div>
              </div>
            )}
          </Sec>

          <div className="rx-foot">
            {existing && <button type="button" className="btn btn-ghost danger" onClick={() => setDeleting(true)} aria-label="Delete rule" data-testid="rule-delete"><Trash2 size={15} aria-hidden="true" /><span className="rx-lbl">Delete rule</span></button>}
            <span className="sp" />
            <span className="muted rx-left">{ps.length ? `${ps.length} thing${ps.length === 1 ? '' : 's'} to finish` : 'Ready to save'}</span>
            <button type="button" className="btn" onClick={back} data-testid="rule-cancel">Cancel</button>
            <button type="button" className="btn btn-primary" onClick={save} data-testid="rule-save"><Check size={15} aria-hidden="true" />Save to draft</button>
          </div>
        </div>

        <aside className="rx-side" ref={side}>
          <div className="su-card rx-sum">
            <div className="lab">In plain words</div>
            <p data-testid="rule-sentence">{words.map((w, i) => (w.b ? <b key={i}>{w.t}</b> : <span key={i}>{w.t}</span>))}</p>
            {showErr && ps.length > 0 && <div className="rx-probs">{ps.map((p, i) => <button key={i} type="button" className="rx-prob" onClick={() => jump(p.key)}><Info size={14} aria-hidden="true" />{p.text}</button>)}</div>}
            {!ps.length && <div className="rx-probs"><div className="rx-prob ok"><Check size={14} aria-hidden="true" />Everything is filled in.</div></div>}
          </div>
          <Tester draft={d} useFx={useFx} module={module} />
        </aside>
      </div>

      {deleting && existing && (
        <Dialog title={`Delete ${existing.name}?`} onClose={() => setDeleting(false)}
          foot={<><button className="btn btn-ghost" onClick={() => setDeleting(false)}>Keep it</button><span className="sp" /><button className="btn btn-danger" data-testid="rule-delete-confirm" onClick={() => { setDeleting(false); edit((s) => ({ ...s, setupRules: s.setupRules.filter((x) => x.id !== existing.id) })); back(); }}>Delete in the draft</button></>}>
          It stops working when you publish. Switching it off keeps it for later instead.
        </Dialog>
      )}
    </div>
  );
}

function CondRow({ i, c, fields, bad, set, remove }: { i: number; c: RuleCondition; fields: CondField[]; bad: boolean; set: (c: RuleCondition) => void; remove: () => void }) {
  const f = fieldFor(fields, c.field);
  const type = f?.type ?? 'text';
  const ops = OPS_FOR[type];
  const value = (() => {
    if (!needsValue(c.op)) return <span className="rx-none">No value needed</span>;
    if (f?.options && (type === 'pick' || type === 'layout' || type === 'stage')) {
      return (
        <select aria-label={`Condition ${i + 1} value`} value={c.value ?? ''} onChange={(e) => set({ ...c, value: e.target.value })}>
          <option value="">Choose…</option>
          {c.value && !f.options.includes(c.value) && <option value={c.value}>{c.value}</option>}
          {f.options.map((o) => <option key={o}>{o}</option>)}
        </select>
      );
    }
    if (type === 'date') return <input type="date" aria-label={`Condition ${i + 1} value`} value={c.value ?? ''} onChange={(e) => set({ ...c, value: e.target.value })} />;
    const hint = type === 'currency' ? moneyHint(c.value) : '';
    return (
      <span className="rx-val">
        <input aria-label={`Condition ${i + 1} value`} inputMode={type === 'number' || type === 'currency' ? 'decimal' : undefined} placeholder={type === 'currency' ? `Amount in ${currencySymbol()}${usesLakh() ? ', or 50 lakh' : ''}` : type === 'number' ? 'Number' : 'Value'} value={c.value ?? ''} onChange={(e) => set({ ...c, value: e.target.value })} />
        {hint && <span className="rx-hint" aria-hidden="true">{hint}</span>}
      </span>
    );
  })();
  return (
    <div className={`rx-cond${bad ? ' bad' : ''}`}>
      <span className="rx-andor">{i ? 'AND' : 'IF'}</span>
      <select aria-label={`Condition ${i + 1} field`} value={f?.label ?? c.field} onChange={(e) => { const nf = fieldFor(fields, e.target.value); set({ field: e.target.value, op: OPS_FOR[nf?.type ?? 'text'][0], value: '' }); }}>
        {!f && <option value={c.field}>{c.field}</option>}
        {fields.map((x) => <option key={x.key} value={x.label}>{x.label}</option>)}
      </select>
      <select aria-label={`Condition ${i + 1} test`} value={c.op} onChange={(e) => set({ ...c, op: e.target.value as RuleCondition['op'] })}>
        {!ops.includes(c.op) && <option value={c.op}>{c.op}</option>}
        {ops.map((o) => <option key={o}>{o}</option>)}
      </select>
      <span className="rx-vwrap">{value}</span>
      <button type="button" className="btn btn-ghost sq" aria-label={`Remove condition ${i + 1}`} onClick={remove}><X size={14} /></button>
    </div>
  );
}

/* ---------- Try it ---------- */

function Tester({ draft, useFx, module }: { draft: RuleDraft; useFx: boolean; module: CustomFieldModule }) {
  type Row = { id: string; name?: string; subject?: string; quoteNumber?: string; title?: string; layoutName?: string | null };
  const records = useMemo(() => {
    const rows = getAllSync<Row>(module).slice(0, 80);
    const chosen = draft.scope === 'some' ? draft.layouts ?? [] : [];
    return [...rows.filter((r) => r.layoutName && chosen.includes(r.layoutName)), ...rows.filter((r) => !(r.layoutName && chosen.includes(r.layoutName)))];
  }, [module, draft.scope, draft.layouts]);
  const [recordId, setRecordId] = useState('');
  const [res, setRes] = useState<RuleTestResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!records.some((r) => r.id === recordId)) setRecordId(records[0]?.id ?? ''); }, [records, recordId]);
  useEffect(() => { setRes(null); setErr(null); }, [draft, recordId]);
  const label = (r: Row) => `${r.name ?? r.subject ?? r.quoteNumber ?? r.title ?? r.id}${r.layoutName ? ` · ${r.layoutName}` : ''}`;
  const t = draft.then;
  const missing = !draft.kind ? 'Choose a rule type to try it.'
    : draft.kind === 'approval' && !t.approval?.approverRoleIds.length ? 'Choose who approves to try it.'
      : draft.kind === 'duplicate' && !t.duplicate?.fields.length ? 'Choose the fields to compare to try it.' : null;
  const run = () => {
    const rule = toRule({ ...draft, name: draft.name.trim() || 'Untitled rule', formula: useFx ? draft.formula : undefined });
    if (rule.then.block && !rule.then.block.message.trim()) rule.then = { block: { ...rule.then.block, message: '(no message yet)' } };
    setBusy(true);
    testRule(rule, recordId).then((r) => { setRes(r); setErr(null); }).catch((e) => { setRes(null); setErr(e instanceof Error ? e.message : 'Could not try the rule.'); }).finally(() => setBusy(false));
  };
  return (
    <div className="su-card rx-try" data-testid="setup-rule-tester">
      <div className="rx-try-h"><b>Try it</b><span className="muted">Nothing is saved</span></div>
      {!records.length ? <p className="muted rx-small">There are no {moduleName(module).toLowerCase()} to try it on yet.</p> : (
        <>
          <select aria-label="Record to try" value={recordId} onChange={(e) => setRecordId(e.target.value)}>{records.map((r) => <option key={r.id} value={r.id}>{label(r)}</option>)}</select>
          <button type="button" className="btn" onClick={run} disabled={Boolean(missing) || busy || !recordId} data-testid="rule-try"><Play size={14} aria-hidden="true" />{busy ? 'Trying…' : `Run on this ${one(module)}`}</button>
          {missing && <p className="muted rx-small">{missing}</p>}
          {err && <div className="verdict no" role="alert">{err}</div>}
          {res && (
            <>
              <div className="trace">
                {res.checks.map((c, i) => (
                  <div key={i} className={`tr ${c.pass ? 'pass' : 'fail'}`} style={{ animationDelay: `${i * 70}ms` }}>
                    <span className="r">{c.pass ? <Check size={13} /> : <X size={13} />}</span><span>{c.field} {c.op} {c.value}</span><span className="mono">is {c.have}</span>
                  </div>
                ))}
                {res.formula && <div className={`tr ${res.formula.pass ? 'pass' : 'fail'}`}><span className="r">{res.formula.pass ? <Check size={13} /> : <X size={13} />}</span><span>Formula{res.formula.error ? `: ${res.formula.error}` : ''}</span><span /></div>}
              </div>
              <div className={`verdict ${res.applies ? (res.blocks ? 'block' : 'ok') : 'no'}`} data-testid="setup-rule-verdict">
                {res.applies ? (res.blocks ? <Lock size={16} /> : <Check size={16} />) : <Info size={16} />}{res.verdict}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
