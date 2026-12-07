/** Setup › Rules: assignment, duplicate checks, validation, stage rules and approvals as WHEN / IF / THEN sentences, tested on a real record. */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Check, Info, Lock, Plus, Trash2, X } from 'lucide-react';
import { getAllSync } from '../../data/store';
import type { CustomFieldModule, RuleCondition, RuleOp, SetupRule, SetupRuleKind } from '../../types';
import { CUSTOM_FIELD_MODULES } from '../../types';
import { useSetup } from './SetupContext';
import { CommitInput, Dialog, ScreenHead, Switch } from './setupBits';
import { EVENT_TEXT, MODULES, moduleName, newRule, plural, RULE_KINDS, stagesOf } from './setupLogic';
import { testRule, type RuleTestResult } from './setupApi';
import { ApprovalSwitch } from './ApprovalSwitch';

const KW = { WHEN: '#2f6fe0', IF: '#c98a12', THEN: '#1f9d63', BLOCK: '#d33a3a' };
const OPS: RuleOp[] = ['is', 'is not', 'is one of', 'contains', 'is over', 'is under', 'is empty', 'is not empty', 'is before'];
const isModule = (m: string | null): m is CustomFieldModule => !!m && (CUSTOM_FIELD_MODULES as readonly string[]).includes(m);

export function Rules() {
  const { settings, edit } = useSetup();
  const params = useParams();
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const filter = sp.get('module');
  const all = [...settings.setupRules].sort((a, b) => a.order - b.order);
  const shown = isModule(filter) ? all.filter((r) => r.module === filter) : all;
  const rule = all.find((r) => r.id === params.id) ?? shown[0];
  const [making, setMaking] = useState(sp.get('new') === '1');
  const [deleting, setDeleting] = useState(false);
  const put = (fn: (r: SetupRule) => SetupRule) => rule && edit((s) => ({ ...s, setupRules: s.setupRules.map((x) => (x.id === rule.id ? fn(x) : x)) }));

  return (
    <>
      <ScreenHead
        eyebrow="Build · rules"
        title="Rules"
        text="Who gets new records, what counts as a duplicate, and what must be true before a record saves or moves stage. Each rule reads as a sentence, and you can test it on a real record before publishing."
        actions={<>
          <select aria-label="Module" value={isModule(filter) ? filter : ''} onChange={(e) => { if (e.target.value) sp.set('module', e.target.value); else sp.delete('module'); setSp(sp, { replace: true }); }}>
            <option value="">Every module</option>{MODULES.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
          </select>
          <button type="button" className="btn" onClick={() => setMaking(true)} data-testid="setup-new-rule"><Plus size={15} aria-hidden="true" />New rule</button>
        </>}
      />
      <ApprovalSwitch />
      <div className="rl">
        <nav className="su-card rl-list" aria-label="Rules">
          {RULE_KINDS.map((k) => {
            const rs = shown.filter((x) => x.kind === k.kind);
            return (
              <div key={k.kind}>
                <div className="gl">{k.plural}<span>{rs.length}</span></div>
                {rs.map((x) => (
                  <button key={x.id} type="button" aria-current={x.id === rule?.id} onClick={() => navigate(`/setup/rules/${encodeURIComponent(x.id)}${filter ? `?module=${filter}` : ''}`)} data-testid={`setup-rule-${x.id}`}>
                    <i className={`on${x.active ? '' : ' off'}`} />{x.name}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        {rule ? (
          <div className="stack">
            <section className="su-card" aria-label="Rule">
              <div className="box-h" style={{ padding: '14px 16px 0', flexWrap: 'wrap' }}>
                <CommitInput label="Rule name" className="su-title-in" value={rule.name}
                  check={(v) => (!v.trim() ? 'A rule needs a name.' : null)} onCommit={(v) => put((r) => ({ ...r, name: v }))} testId="setup-rule-name" />
                <span className="mono muted" style={{ fontSize: 11 }}>{RULE_KINDS.find((k) => k.kind === rule.kind)?.name} · {moduleName(rule.module)}</span>
                <span className="sw-row" style={{ gap: 8 }}><span className="muted" style={{ fontSize: 12.5 }}>{rule.active ? 'On' : 'Off'}</span><Switch label="Rule on" on={rule.active} onChange={(v) => put((r) => ({ ...r, active: v }))} /></span>
                <button type="button" className="btn btn-ghost danger sq" aria-label="Delete rule" onClick={() => setDeleting(true)}><Trash2 size={15} /></button>
              </div>
              <RuleFlow rule={rule} put={put} />
            </section>
            <section className="su-card panel" aria-label="Test it"><div className="sec"><b>Test it</b> on a record · nothing is saved</div><Tester rule={rule} /></section>
          </div>
        ) : (
          <div className="su-card empty"><b>No rules{isModule(filter) ? ` in ${moduleName(filter)}` : ''} yet</b>Rules assign new records, catch duplicates and stop saves or moves that break the bank&apos;s policy.</div>
        )}
      </div>
      {making && <NewRuleDialog onClose={() => { setMaking(false); sp.delete('new'); setSp(sp, { replace: true }); }} module={isModule(filter) ? filter : 'deals'} />}
      {deleting && rule && (
        <Dialog title={`Delete ${rule.name}?`} onClose={() => setDeleting(false)}
          foot={<><button className="btn btn-ghost" onClick={() => setDeleting(false)}>Keep it</button><span className="sp" /><button className="btn btn-danger" onClick={() => { const id = rule.id; setDeleting(false); edit((s) => ({ ...s, setupRules: s.setupRules.filter((x) => x.id !== id) })); navigate('/setup/rules'); }}>Delete in the draft</button></>}>
          It stops working when you publish. Switching it off keeps it for later instead.
        </Dialog>
      )}
    </>
  );
}

/* ---------- the sentence ---------- */

function RuleFlow({ rule, put }: { rule: SetupRule; put: (fn: (r: SetupRule) => SetupRule) => void }) {
  const { settings, state } = useSetup();
  const stages = stagesOf(rule.module, settings.statusCodeSets);
  const fields = [...(state?.core[rule.module] ?? []).map((f) => f.label), ...settings.customFieldDefs.filter((f) => f.module === rule.module).map((f) => f.label)];
  const fieldKeys = [...(state?.core[rule.module] ?? []).map((f) => ({ key: f.key, label: f.label })), ...settings.customFieldDefs.filter((f) => f.module === rule.module).map((f) => ({ key: f.key, label: f.label }))];
  const condFields = [...fields, ...(settings.recordTypes.some((r) => r.module === rule.module) ? ['Record type'] : []), ...(stages.length ? ['New stage'] : [])];
  const events: SetupRule['when']['event'][] = rule.kind === 'approval' ? ['stage-enter', 'stage-leave', 'delete'] : rule.kind === 'assignment' ? ['create'] : rule.kind === 'duplicate' ? ['create', 'save'] : ['create', 'save', 'stage-enter', 'stage-leave', 'delete'];
  const roles = settings.roleDefs;
  const teams = settings.orgUnits.filter((u) => u.kind === 'team');
  const { users } = useSetup();
  const setCond = (i: number, c: Partial<RuleCondition>) => put((r) => ({ ...r, conditions: r.conditions.map((x, j) => (j === i ? { ...x, ...c } : x)) }));
  const t = rule.then;
  const block = rule.kind === 'validation' || rule.kind === 'stage';

  return (
    <div className="flow">
      <div className="step">
        <span className="kw" style={{ ['--c' as string]: KW.WHEN }}>WHEN</span>
        <div className="sent">
          <span className="muted">a</span>
          <select className="tok2" aria-label="Module" value={rule.module} onChange={(e) => put((r) => ({ ...r, module: e.target.value as CustomFieldModule, conditions: [], when: { event: r.when.event } }))}>
            {MODULES.map((m) => <option key={m.key} value={m.key}>{m.name.replace(/s$/, '')}</option>)}
          </select>
          <select className="tok2" aria-label="Event" value={rule.when.event} onChange={(e) => put((r) => ({ ...r, when: { event: e.target.value as SetupRule['when']['event'], stage: e.target.value.startsWith('stage') ? r.when.stage ?? stages[0] ?? '' : undefined } }))}>
            {events.map((ev) => <option key={ev} value={ev}>{EVENT_TEXT[ev]}</option>)}
          </select>
          {(rule.when.event === 'stage-enter' || rule.when.event === 'stage-leave') && (
            <select className="tok2 v" aria-label="Stage" value={rule.when.stage ?? ''} onChange={(e) => put((r) => ({ ...r, when: { ...r.when, stage: e.target.value } }))}>
              <option value="" disabled>pick a stage</option>
              {stages.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
        </div>
      </div>
      {rule.kind !== 'duplicate' && (
        <div className="step">
          <span className="kw" style={{ ['--c' as string]: KW.IF }}>IF</span>
          <div className="sent su-conds">
            {rule.conditions.length === 0 && <span className="muted">always</span>}
            {rule.conditions.map((c, i) => (
              <span key={i} className="su-cond">
                {i > 0 && <span className="andor">AND</span>}
                <select className="tok2" aria-label={`Condition ${i + 1} field`} value={c.field} onChange={(e) => setCond(i, { field: e.target.value })}>
                  {!condFields.includes(c.field) && <option value={c.field}>{c.field}</option>}
                  {condFields.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
                <select className="tok2 su-op" aria-label={`Condition ${i + 1} test`} value={c.op} onChange={(e) => setCond(i, { op: e.target.value as RuleOp })}>
                  {OPS.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
                {c.op !== 'is empty' && c.op !== 'is not empty' && (
                  <CommitInput label={`Condition ${i + 1} value`} className="tok2 v" value={c.value ?? ''} placeholder={c.op === 'is over' || c.op === 'is under' ? '₹1 Cr, 50 lakh, 80' : c.op === 'is one of' ? 'a, b, c' : 'value'}
                    check={(v) => (!v.trim() ? 'Needs a value.' : null)} onCommit={(v) => setCond(i, { value: v })} />
                )}
                <button type="button" className="btn btn-ghost sq su-x" aria-label={`Remove condition ${i + 1}`} onClick={() => put((r) => ({ ...r, conditions: r.conditions.filter((_, j) => j !== i) }))}><X size={13} /></button>
              </span>
            ))}
            <button type="button" className="tok2 su-add" aria-label="Add a condition" onClick={() => put((r) => ({ ...r, conditions: [...r.conditions, { field: condFields[0] ?? 'Name', op: 'is', value: '' }] }))} data-testid="setup-rule-add-cond"><Plus size={13} /></button>
          </div>
        </div>
      )}
      <div className="step">
        <span className="kw" style={{ ['--c' as string]: block ? KW.BLOCK : KW.THEN }}>THEN</span>
        <div className="sent">
          {block && t.block && (<>
            <span className="tok2">Block</span><span className="muted">{rule.when.event.startsWith('stage') ? 'the move' : rule.when.event === 'delete' ? 'deleting' : 'saving'} with</span>
            <CommitInput label="Message" className="tok2 v su-wide" value={t.block.message} check={(v) => (!v.trim() ? 'Say what must be fixed.' : null)} onCommit={(v) => put((r) => ({ ...r, then: { block: { ...r.then.block!, message: v } } }))} />
            <span className="muted">unless</span>
            <RolePick label="Roles allowed anyway" roles={roles} value={t.block.exceptRoleIds ?? []} none="nobody" onChange={(ids) => put((r) => ({ ...r, then: { block: { ...r.then.block!, exceptRoleIds: ids } } }))} />
          </>)}
          {rule.kind === 'assignment' && t.assign && (<>
            <span className="tok2">Assign</span>
            <select className="tok2" aria-label="How" value={t.assign.method} onChange={(e) => put((r) => ({ ...r, then: { assign: { ...r.then.assign!, method: e.target.value as 'round-robin' } } }))}>
              <option value="round-robin">round robin</option><option value="least-busy">to the least busy</option><option value="person">to one person</option>
            </select>
            <span className="muted">from</span>
            {t.assign.method === 'person' ? (
              <select className="tok2 v" aria-label="Person" value={t.assign.userIds?.[0] ?? ''} onChange={(e) => put((r) => ({ ...r, then: { assign: { method: 'person', teamId: null, userIds: [e.target.value] } } }))}>
                <option value="" disabled>pick someone</option>{users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            ) : (
              <select className="tok2 v" aria-label="Team" value={t.assign.teamId ?? ''} onChange={(e) => put((r) => ({ ...r, then: { assign: { ...r.then.assign!, teamId: e.target.value || null, userIds: [] } } }))}>
                <option value="" disabled>pick a team</option>{teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name} team</option>)}
              </select>
            )}
          </>)}
          {rule.kind === 'duplicate' && t.duplicate && (<>
            <select className="tok2" aria-label="Action" value={t.duplicate.action} onChange={(e) => put((r) => ({ ...r, then: { duplicate: { ...r.then.duplicate!, action: e.target.value as 'warn' } } }))}>
              <option value="warn">Warn</option><option value="block">Block</option>
            </select>
            <span className="muted">when another {moduleName(rule.module).toLowerCase().replace(/s$/, '')} has the</span>
            <select className="tok2" aria-label="Match" value={t.duplicate.match} onChange={(e) => put((r) => ({ ...r, then: { duplicate: { ...r.then.duplicate!, match: e.target.value as 'exact' } } }))}>
              <option value="exact">same</option><option value="similar">nearly the same</option>
            </select>
            {fieldKeys.map((f) => {
              const on = t.duplicate!.fields.includes(f.key);
              return on || fieldKeys.length < 14 ? (
                <button key={f.key} type="button" className={`tok2${on ? ' su-on' : ''}`} aria-pressed={on} onClick={() => put((r) => {
                  const cur = r.then.duplicate!.fields;
                  const next = on ? cur.filter((x) => x !== f.key) : [...cur, f.key];
                  return next.length ? { ...r, then: { duplicate: { ...r.then.duplicate!, fields: next } } } : r;
                })}>{on && <Check size={12} aria-hidden="true" />}{f.label}</button>
              ) : null;
            })}
          </>)}
          {rule.kind === 'approval' && t.approval && (<>
            <span className="tok2">Ask</span><span className="muted">for approval from</span>
            <RolePick label="Approvers" roles={roles} value={t.approval.approverRoleIds} none="pick a role" onChange={(ids) => ids.length && put((r) => ({ ...r, then: { approval: { ...r.then.approval!, approverRoleIds: ids } } }))} />
            <span className="muted">then, if nobody answers in</span>
            <input className="tok2 v su-num" type="number" min={1} max={720} aria-label="Hours before asking someone else" value={t.approval.escalateAfterHours ?? ''} placeholder="48"
              onChange={(e) => put((r) => ({ ...r, then: { approval: { ...r.then.approval!, escalateAfterHours: e.target.value ? Math.max(1, Math.min(720, Number(e.target.value))) : undefined } } }))} />
            <span className="muted">hours,</span>
            <select className="tok2 v" aria-label="Ask instead" value={t.approval.escalateRoleId ?? ''} onChange={(e) => put((r) => ({ ...r, then: { approval: { ...r.then.approval!, escalateRoleId: e.target.value || null } } }))}>
              <option value="">nobody else</option>{roles.map((ro) => <option key={ro.id} value={ro.id}>{ro.name}</option>)}
            </select>
          </>)}
        </div>
      </div>
      {rule.kind === 'approval' && <p className="muted su-note"><Info size={13} aria-hidden="true" /> The person who asked never approves their own change. Admins can always decide.</p>}
    </div>
  );
}

function RolePick({ roles, value, onChange, label, none }: { roles: { id: string; name: string }[]; value: string[]; onChange: (ids: string[]) => void; label: string; none: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="su-pop-wrap">
      <button type="button" className="tok2 v" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        {value.length ? roles.filter((r) => value.includes(r.id)).map((r) => r.name).join(', ') : none}
      </button>
      {open && (
        <div className="su-pop" role="listbox" aria-label={label} onMouseLeave={() => setOpen(false)}>
          {roles.map((r) => {
            const on = value.includes(r.id);
            return <button key={r.id} type="button" role="option" aria-selected={on} onClick={() => onChange(on ? value.filter((x) => x !== r.id) : [...value, r.id])}>{on ? <Check size={13} /> : <span style={{ width: 13 }} />}{r.name}</button>;
          })}
          <button type="button" className="su-pop-done" onClick={() => setOpen(false)}>Done</button>
        </div>
      )}
    </span>
  );
}

/* ---------- tester ---------- */

function Tester({ rule }: { rule: SetupRule }) {
  const records = useMemo(() => getAllSync<{ id: string; name?: string; subject?: string; quoteNumber?: string; title?: string }>(rule.module).slice(0, 60), [rule.module]);
  const [recordId, setRecordId] = useState('');
  const [res, setRes] = useState<RuleTestResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setRecordId(records[0]?.id ?? ''); }, [records]);
  useEffect(() => {
    if (!recordId) return;
    const t = setTimeout(() => {
      testRule(rule, recordId).then((r) => { setRes(r); setErr(null); }).catch((e) => { setRes(null); setErr(e instanceof Error ? e.message : 'Could not test the rule.'); });
    }, 300);
    return () => clearTimeout(t);
  }, [rule, recordId]);
  const name = (r: (typeof records)[number]) => r.name ?? r.subject ?? r.quoteNumber ?? r.title ?? r.id;
  if (!records.length) return <div className="muted" style={{ fontSize: 13 }}>There are no {moduleName(rule.module).toLowerCase()} to test on yet.</div>;
  return (
    <div data-testid="setup-rule-tester">
      <div className="f" style={{ marginBottom: 10 }}>
        <label htmlFor="trec">Record</label>
        <select id="trec" value={recordId} onChange={(e) => setRecordId(e.target.value)}>{records.map((r) => <option key={r.id} value={r.id}>{name(r)}</option>)}</select>
      </div>
      {err && <div className="verdict no" role="alert">{err}</div>}
      {res && (<>
        <div className="trace">
          {res.checks.map((c, i) => (
            <div key={i} className={`tr ${c.pass ? 'pass' : 'fail'}`} style={{ animationDelay: `${i * 80}ms` }}>
              <span className="r">{c.pass ? <Check size={13} /> : <X size={13} />}</span><span>{c.field} {c.op} {c.value}</span><span className="mono">is {c.have}</span>
            </div>
          ))}
          {res.formula && <div className={`tr ${res.formula.pass ? 'pass' : 'fail'}`}><span className="r">{res.formula.pass ? <Check size={13} /> : <X size={13} />}</span><span>Formula{res.formula.error ? `: ${res.formula.error}` : ''}</span><span /></div>}
        </div>
        <div className={`verdict ${res.applies ? (res.blocks ? 'block' : 'ok') : 'no'}`} style={{ marginTop: 10 }} data-testid="setup-rule-verdict">
          {res.applies ? (res.blocks ? <Lock size={16} /> : <Check size={16} />) : <Info size={16} />}{res.verdict}
        </div>
      </>)}
    </div>
  );
}

/* ---------- new rule ---------- */

function NewRuleDialog({ onClose, module }: { onClose: () => void; module: CustomFieldModule }) {
  const { settings, edit } = useSetup();
  const navigate = useNavigate();
  const [mod, setMod] = useState<CustomFieldModule>(module);
  const make = (kind: SetupRuleKind) => {
    const r = newRule(kind, mod, settings.setupRules.length);
    const stages = stagesOf(mod, settings.statusCodeSets);
    if (r.when.event.startsWith('stage')) r.when.stage = stages[0] ?? '';
    if (kind === 'duplicate') r.then.duplicate!.fields = [mod === 'tickets' ? 'subject' : mod === 'quotes' ? 'quoteNumber' : 'name'];
    edit((s) => ({ ...s, setupRules: [...s.setupRules, r] }));
    onClose();
    navigate(`/setup/rules/${encodeURIComponent(r.id)}`);
  };
  const about: Record<SetupRuleKind, string> = {
    assignment: 'Who gets new records: one person, round robin or the least busy in a team.',
    duplicate: 'Warn or block when a record looks like one that exists.',
    validation: 'Stop a save when something is missing or wrong.',
    stage: 'Stop a move into or out of a stage until conditions are met.',
    approval: 'A second person approves a stage move or a delete first.',
  };
  return (
    <Dialog title="New rule" onClose={onClose} foot={<><span className="sp" /><button className="btn btn-ghost" onClick={onClose}>Cancel</button></>}>
      <div className="f" style={{ marginBottom: 10 }}><label htmlFor="nrmod">Module</label>
        <select id="nrmod" value={mod} onChange={(e) => setMod(e.target.value as CustomFieldModule)}>{MODULES.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}</select>
      </div>
      <div className="opt3">
        {RULE_KINDS.map((k) => (
          <button key={k.kind} type="button" onClick={() => make(k.kind)} data-testid={`setup-new-rule-${k.kind}`}><i /><b>{k.name}</b><small>{about[k.kind]}</small></button>
        ))}
      </div>
      <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>{plural(settings.setupRules.length, 'rule')} so far. New rules start switched on and work once published.</p>
    </Dialog>
  );
}
