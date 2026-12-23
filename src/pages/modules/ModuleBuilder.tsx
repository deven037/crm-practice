/**
 * Setup › Modules › one module: the builder (design/v3/modules.html). Eight steps, with a preview beside them
 * that uses made-up records. "Save as draft" puts it all in the Setup draft; publishing makes it live.
 */
import { type ReactNode, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, Plus, X } from 'lucide-react';
import {
  type ModuleGroup, type OwnConfig, type OwnModule, type OwnStage, type StageKind, type ToolKey,
  MODULE_GROUPS, OWN_COLORS, OWN_LIMITS, TOOLS, numbered, opensAs, ownCoreFields, showsAs,
} from '../../ownModule';
import type { ScopeAction, ScopeLevel } from '../../types';
import { useSetup } from '../setup/SetupContext';
import { ScreenHead, Switch } from '../setup/setupBits';
import { OWN_ICONS, ownIcon } from '../setup/moduleIcons';
import { ACTIONS, LEVELS, LEVEL_NAME, cellLocked, kindOf as kindName, moduleName, plural } from '../setup/setupLogic';
import {
  type BField, type Builder, type BuilderKind, BUILDER_KINDS, STARTS, blankField, blankLink, builderProblems, canAddModule, choicesFrom, isMoney, kindOfField, linkTargets,
  lowFirst, openBuilder, preset, saveBuilder, setKind, setLevel, startBuilder, sumField,
} from './builderLogic';
import { BuilderPreview } from './BuilderPreview';

export function ModuleBuilder() {
  const { id } = useParams();
  const { settings, state } = useSetup();
  if (!state) return null;
  if (id && !(settings.modules ?? []).some((m) => m.own && m.id === id)) return <Missing text="This module is not in the draft any more." />;
  if (!id && !canAddModule(settings.modules ?? [])) return <Missing text={`Your bank already has ${OWN_LIMITS.modules} modules of its own, the most allowed.`} />;
  return <Build key={id ?? 'new'} id={id} />;
}
function Missing({ text }: { text: string }) {
  const navigate = useNavigate();
  return <div className="su-card empty" role="alert"><b>{text}</b><div style={{ marginTop: 12 }}><button type="button" className="btn" onClick={() => navigate('/setup/modules')}>Back to Modules</button></div></div>;
}

type Put = (change: (b: Builder) => Builder) => void;
const at = <T,>(list: T[], i: number, next: T): T[] => list.map((x, j) => (j === i ? next : x));
const without = <T,>(list: T[], i: number): T[] => list.filter((_, j) => j !== i);
const swap = <T,>(list: T[], i: number, d: number): T[] => { const n = [...list]; if (n[i + d] !== undefined) [n[i], n[i + d]] = [n[i + d], n[i]]; return n; };

function Build({ id }: { id?: string }) {
  const { settings, state, edit, users } = useSetup();
  const navigate = useNavigate();
  const [b, setB] = useState<Builder>(() => (id ? openBuilder(id, settings)! : startBuilder('blank', settings)));
  const [tried, setTried] = useState(false);
  const put: Put = (change) => setB((x) => change(x));
  const setM = (patch: Partial<OwnModule>) => put((x) => ({ ...x, m: { ...x.m, ...patch } }));
  const setC = (patch: Partial<OwnConfig>) => put((x) => ({ ...x, m: { ...x.m, cfg: { ...x.m.cfg, ...patch } } }));
  const facts = state!.facts;
  const published = !!id && facts.published.includes(id);
  // Keys of the fields people already have values in: these keep their kind.
  const fixed = useMemo(() => new Set((state?.live?.customFieldDefs ?? []).filter((f) => (f.module as string) === id).map((f) => f.key)), [state?.live, id]);
  const problems = builderProblems(b, settings);
  const one = lowFirst(b.m.one.trim()) || 'record', many = lowFirst(b.m.name.trim()) || 'records';
  const inStage = (name: string) => (published ? facts.stages[id!]?.[name] ?? 0 : 0);

  const save = () => {
    if (problems.length) { setTried(true); return; }
    edit((s) => saveBuilder(b, s, facts.taken).settings);
    navigate('/setup/modules');
  };

  return (
    <div className="mo" data-testid="module-builder">
      <ScreenHead eyebrow="Build · modules" title={id ? `Edit ${settings.modules?.find((m) => m.id === id)?.name ?? ''}` : 'New module'} text="Staff see nothing until you publish. The preview uses made-up records." />
      <div className="mo-form">
        <div className="mo-steps">
          <Step n={1} title="Name" text="What your staff call it.">
            {!id && (
              <div className="f"><span className="flab">Start from</span>
                <div className="mo-tpls">
                  {STARTS.map((t) => { const Icon = ownIcon(t.icon); return <button key={t.id} type="button" className="mo-tpl" aria-pressed={b.start === t.id} onClick={() => setB(startBuilder(t.id, settings))} data-testid={`module-start-${t.id}`}><Icon size={20} aria-hidden="true" /><span>{t.name}<br /><small>{t.text}</small></span></button>; })}
                </div>
              </div>
            )}
            <div className="mo-g2">
              <Text id="mb-one" label="One record" value={b.m.one} max={40} placeholder="Locker" onChange={(v) => setM({ one: v, ...(b.m.by === 'number' && (!b.m.label || b.m.label === `${b.m.one} number`) ? { label: v ? `${v} number` : '' } : {}) })} />
              <Text id="mb-many" label="Many records" value={b.m.name} max={40} placeholder="Lockers" onChange={(v) => setM({ name: v })} />
            </div>
            <div className="f"><span className="flab">Icon</span><div className="mo-ics" role="group" aria-label="Icon">{Object.entries(OWN_ICONS).map(([k, Icon]) => <button key={k} type="button" aria-pressed={b.m.icon === k} aria-label={`Icon ${k}`} onClick={() => setM({ icon: k })}><Icon size={18} /></button>)}</div></div>
            <div className="mo-g2">
              <div className="f"><span className="flab">Colour</span><div className="mo-ics dots" role="group" aria-label="Colour">{OWN_COLORS.map((c, i) => <button key={c} type="button" style={{ ['--c' as string]: c }} aria-pressed={b.m.color === c} aria-label={`Colour ${i + 1}`} onClick={() => setM({ color: c })} />)}</div></div>
              <Pick id="mb-group" label="Side menu group" value={b.m.group} options={MODULE_GROUPS.map((g) => [g, g])} onChange={(v) => setM({ group: v as ModuleGroup })} />
            </div>
          </Step>

          <Step n={2} title="What each record is called" text="Shown in lists, search and links.">
            <label className="mo-opt"><input type="radio" name="mb-by" checked={b.m.by === 'number'} disabled={published} onChange={() => setM({ by: 'number', label: !b.m.label || b.m.label === 'Name' ? `${b.m.one || 'Record'} number` : b.m.label, format: b.m.format || `${(b.m.one.match(/[a-z]/gi) ?? ['A']).slice(0, 2).join('').toUpperCase()}-0000` })} data-testid="module-by-number" /><span><b>A number given by the CRM</b><small>Each new record gets the next one. Numbers are never used twice.</small></span></label>
            <label className="mo-opt"><input type="radio" name="mb-by" checked={b.m.by === 'name'} disabled={published} onChange={() => setM({ by: 'name', label: /number$/i.test(b.m.label) || !b.m.label ? 'Name' : b.m.label })} data-testid="module-by-name" /><span><b>A name people type</b></span></label>
            {published && <p className="mo-hint">Records already have theirs, so this stays as it is.</p>}
            <div className="mo-g2">
              <Text id="mb-label" label="Label" value={b.m.label} max={40} onChange={(v) => setM({ label: v })} />
              {b.m.by === 'number' && <Text id="mb-format" label="Pattern" note={`first: ${numbered(b.m.format, 1)}`} value={b.m.format} max={20} placeholder="LK-0000" onChange={(v) => setM({ format: v })} />}
            </div>
          </Step>

          <Step n={3} title="Fields" text="The main ones. Formulas, shared lists and more field types are added later in Setup › Modules & fields.">
            {b.fields.map((f, i) => <FieldRow key={f.def.id} f={f} i={i} count={b.fields.length} fixed={fixed.has(f.def.key)} set={(n) => put((x) => ({ ...x, fields: at(x.fields, i, n) }))} remove={() => put((x) => ({ ...x, fields: without(x.fields, i), m: forget(x.m, f.def.key) }))} move={(d) => put((x) => ({ ...x, fields: swap(x.fields, i, d) }))} />)}
            <button type="button" className="btn btn-small" disabled={b.fields.length + b.links.length >= OWN_LIMITS.fields} onClick={() => put((x) => ({ ...x, fields: [...x.fields, blankField()] }))} data-testid="module-add-field"><Plus size={14} aria-hidden="true" />Add field</button>
            {fixed.size > 0 && <p className="mo-hint">A published field keeps its type, so old records stay readable.</p>}
          </Step>

          <Step n={4} title="Links to other modules" text={`Each ${one} can point to one record in each. That record then lists its ${many}.`}>
            {b.links.map((l, i) => {
              const target = moduleName(l.def.target ?? '');
              const set = (n: BField) => put((x) => ({ ...x, links: at(x.links, i, n) }));
              return (
                <div className="mo-fr" key={l.def.id}>
                  <input type="text" maxLength={40} value={l.def.label} aria-label={`Name of the link to ${target}`} onChange={(e) => set({ ...l, def: { ...l.def, label: e.target.value } })} />
                  <select value={l.meta.onDelete ?? 'clear'} aria-label={`When the ${l.def.label} is deleted`} onChange={(e) => set({ ...l, meta: { ...l.meta, onDelete: e.target.value as 'block' | 'clear' } })}><option value="block">Stop it being deleted</option><option value="clear">Clear the link</option></select>
                  <label className="mo-ck"><input type="checkbox" checked={l.def.required} onChange={(e) => set({ ...l, def: { ...l.def, required: e.target.checked } })} />Needed</label>
                  <button type="button" className="btn btn-ghost" aria-label={`Remove the link to ${target}`} onClick={() => put((x) => ({ ...x, links: without(x.links, i), m: forget(x.m, l.def.key) }))}><X size={15} /></button>
                  <span className="mo-hint full">Points to {target}. If someone deletes the {lowFirst(l.def.label) || 'record'}: {l.meta.onDelete === 'block' ? `it is refused while a ${one} uses it` : `the ${one} stays, without the link`}.</span>
                </div>
              );
            })}
            {b.links.length < OWN_LIMITS.links && <div className="mo-chips">{linkTargets(settings, b).map((m) => <button key={m.id} type="button" className="mo-chip add" onClick={() => put((x) => ({ ...x, links: [...x.links, blankLink(m.id)] }))} data-testid={`module-link-${m.id}`}><Plus size={13} aria-hidden="true" />{m.one.replace(/^./, (c) => c.toUpperCase())}</button>)}</div>}
          </Step>

          <Step n={5} title="Stages" text="Optional. Stages give the module a board and a path on each record.">
            {b.m.stages.map((s, i) => <StageRow key={i} s={s} i={i} b={b} here={inStage(s.name)} set={(n) => setM({ stages: at(b.m.stages, i, n) })} remove={() => setM({ stages: without(b.m.stages, i) })} move={(d) => setM({ stages: swap(b.m.stages, i, d) })} />)}
            <button type="button" className="btn btn-small" disabled={b.m.stages.length >= OWN_LIMITS.stages} onClick={() => setM({ stages: [...b.m.stages, ...(b.m.stages.length ? [{ name: '', kind: 'open' as StageKind, who: '' as const, need: '' }] : [{ name: 'New', kind: 'open' as StageKind, who: '' as const, need: '' }, { name: 'Done', kind: 'good' as StageKind, who: '' as const, need: '' }])] })} data-testid="module-add-stage"><Plus size={14} aria-hidden="true" />Add stage</button>
          </Step>

          <Step n={6} title="Who can use it" text="The same grid as every module. You can change it later in ToolBox › Who can do what.">
            <div className="mo-tw">
              <table className="mo-acc">
                <thead><tr><th>Role</th>{ACTIONS.map((a) => <th key={a}>{a.replace(/^./, (c) => c.toUpperCase())}</th>)}</tr></thead>
                <tbody>
                  {settings.roleDefs.map((r) => (
                    <tr key={r.id}>
                      <td><b>{r.name}</b></td>
                      {ACTIONS.map((a) => (
                        <td key={a}>
                          <select value={b.access[r.id]?.[a] ?? 'none'} aria-label={`${r.name}: ${a}`} disabled={a === 'view' ? cellLocked(r, 'view') : cellLocked(r, a)} onChange={(e) => put((x) => ({ ...x, access: { ...x.access, [r.id]: setLevel(x.access[r.id], a as ScopeAction, e.target.value as ScopeLevel) } }))} data-testid={`module-access-${r.id}-${a}`}>
                            {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_NAME[l]}</option>)}
                          </select>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mo-hint">Page layouts, rules, picklists, import and the rest are set from the module’s ToolBox, as for every module.</p>
          </Step>

          <Features b={b} setC={setC} one={one} many={many} people={users.filter((u) => u.active !== false).map((u) => [u.id, u.name])} />
          <ToolBoxStep c={b.m.cfg} setC={setC} />

          {(tried || !!b.m.name || !!id) && problems.length > 0 && <div className="su-probs" role="alert" data-testid="module-problems"><b>Before you save</b>{problems.map((p) => <span key={p}>{p}</span>)}</div>}
          <div className="mo-foot"><button type="button" className="btn" onClick={() => navigate('/setup/modules')}>Cancel</button><button type="button" className="btn btn-primary" onClick={save} disabled={tried && problems.length > 0} data-testid="module-save"><Check size={15} aria-hidden="true" />Save as draft</button></div>
        </div>
        <BuilderPreview b={b} />
      </div>
    </div>
  );
}

/** Nothing may point at a field that was just taken away. */
function forget(m: OwnModule, key: string): OwnModule {
  const c = m.cfg, x = (k: string) => (k === key ? '' : k);
  return { ...m, stages: m.stages.map((s) => ({ ...s, need: x(s.need) })), cfg: { ...c, sum: x(c.sum), sortKey: x(c.sortKey), tellDate: x(c.tellDate), calendar: x(c.calendar), top: c.top.filter((k) => k !== key), under: c.under.filter((k) => k !== key) } };
}

/* ---------- small parts ---------- */

function Step({ n, title, text, children }: { n: number; title: string; text: string; children: ReactNode }) {
  return <section className="su-card mo-step" aria-labelledby={`mb-s${n}`} data-testid={`module-step-${n}`}><h3 id={`mb-s${n}`}><i>{n}</i>{title}</h3><p>{text}</p>{children}</section>;
}
function Text({ id, label, value, onChange, max, placeholder, note, type = 'text' }: { id: string; label: string; value: string; onChange: (v: string) => void; max?: number; placeholder?: string; note?: string; type?: string }) {
  return <div className="f"><label htmlFor={id}>{label}{note && <small>{note}</small>}</label><input id={id} type={type} value={value} maxLength={max} placeholder={placeholder} autoComplete="off" onChange={(e) => onChange(e.target.value)} data-testid={id} /></div>;
}
type Options = readonly (readonly [string, string])[];
function Pick({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: Options; onChange: (v: string) => void }) {
  return <div className="f"><label htmlFor={id}>{label}</label><select id={id} value={value} onChange={(e) => onChange(e.target.value)} data-testid={id}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>;
}
function More({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className="link mo-more full" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Fewer options' : 'More options'}</button>{open && <div className="full mo-mob">{children}</div>}</>;
}
function MoveButtons({ i, count, what, move }: { i: number; count: number; what: string; move: (d: -1 | 1) => void }) {
  return <span className="mo-mv"><button type="button" className="btn btn-ghost" disabled={!i} aria-label={`Move ${what} up`} onClick={() => move(-1)}><ArrowUp size={14} /></button><button type="button" className="btn btn-ghost" disabled={i === count - 1} aria-label={`Move ${what} down`} onClick={() => move(1)}><ArrowDown size={14} /></button></span>;
}

/* ---------- 3: one field ---------- */

function FieldRow({ f, i, count, fixed, set, remove, move }: { f: BField; i: number; count: number; fixed: boolean; set: (f: BField) => void; remove: () => void; move: (d: -1 | 1) => void }) {
  const kind = kindOfField(f), what = f.def.label || `field ${i + 1}`;
  const meta = (patch: BField['meta']) => set({ ...f, meta: { ...f.meta, ...patch } });
  const type = f.def.type, options = f.def.options ?? [];
  const computed = type === 'formula' || type === 'rollup' || type === 'auto';
  return (
    <div className="mo-fr" data-testid={`module-field-${i}`}>
      <input type="text" maxLength={40} value={f.def.label} placeholder="Field name" aria-label={`Field ${i + 1} name`} onChange={(e) => set({ ...f, def: { ...f.def, label: e.target.value } })} />
      <select value={kind ?? 'other'} disabled={!kind || fixed} title={!kind ? 'Change it in Setup › Modules & fields' : fixed ? 'Published fields keep their type' : undefined} aria-label={`Field ${i + 1} type`} onChange={(e) => set(setKind(f, e.target.value as BuilderKind))}>
        {!kind && <option value="other">{kindName(type).name}</option>}{BUILDER_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <label className="mo-ck"><input type="checkbox" checked={f.def.required} disabled={kind === 'checkbox' || computed} onChange={(e) => set({ ...f, def: { ...f.def, required: e.target.checked } })} />Needed</label>
      <button type="button" className="btn btn-ghost" aria-label={`Remove ${what}`} onClick={remove}><X size={15} /></button>
      {kind === 'dropdown' && (f.def.listId
        ? <span className="mo-hint full">Its choices come from a shared picklist.</span>
        : <input className="full" type="text" value={f.raw ?? options.join(', ')} placeholder="Choices, with a comma between them" aria-label={`Choices for ${what}`} onChange={(e) => set({ ...f, raw: e.target.value, def: { ...f.def, options: choicesFrom(e.target.value) } })} onBlur={() => set({ ...f, raw: undefined })} />)}
      <span className="full mo-line"><label className="mo-ck"><input type="checkbox" checked={!!f.meta.list} onChange={(e) => meta({ list: e.target.checked })} />Show in the list</label><MoveButtons i={i} count={count} what={what} move={move} /></span>
      <More>
        {!computed && type !== 'file' && type !== 'multi' && type !== 'lookup' && (
          <div className="f"><label htmlFor={`mb-def-${i}`}>Default value</label>
            {type === 'dropdown' ? <select id={`mb-def-${i}`} value={f.meta.def ?? ''} onChange={(e) => meta({ def: e.target.value })}><option value="">None</option>{options.map((o) => <option key={o}>{o}</option>)}</select>
              : type === 'checkbox' ? <select id={`mb-def-${i}`} value={f.meta.def ?? ''} onChange={(e) => meta({ def: e.target.value })}><option value="">No</option><option value="true">Yes</option></select>
                : type === 'date' ? <select id={`mb-def-${i}`} value={f.meta.def ?? ''} onChange={(e) => meta({ def: e.target.value })}><option value="">None</option><option value="today">The day it is made</option></select>
                  : <input id={`mb-def-${i}`} type={isMoney(type) ? 'number' : 'text'} maxLength={200} value={f.meta.def ?? ''} onChange={(e) => meta({ def: e.target.value })} />}
          </div>
        )}
        <div className="f"><label htmlFor={`mb-sec-${i}`}>Section or tab</label><input id={`mb-sec-${i}`} type="text" maxLength={30} value={f.meta.section ?? ''} placeholder="Basics" onChange={(e) => meta({ section: e.target.value })} /></div>
        {!computed && <><label className="mo-ck"><input type="checkbox" checked={!!f.meta.uniq} disabled={type === 'checkbox'} onChange={(e) => meta({ uniq: e.target.checked })} />No duplicates</label>
          <label className="mo-ck"><input type="checkbox" checked={!!f.meta.lock} onChange={(e) => meta({ lock: e.target.checked })} />Lock after saving</label></>}
      </More>
    </div>
  );
}

/* ---------- 5: one stage ---------- */

function StageRow({ s, i, b, here, set, remove, move }: { s: OwnStage; i: number; b: Builder; here: number; set: (s: OwnStage) => void; remove: () => void; move: (d: -1 | 1) => void }) {
  const what = s.name || `stage ${i + 1}`;
  return (
    <div className="mo-fr st" data-testid={`module-stage-${i}`}>
      <input type="text" maxLength={40} value={s.name} placeholder="Stage name" aria-label={`Stage ${i + 1} name`} disabled={here > 0} title={here ? 'Rename it in Setup › Picklists & stages: records use it' : undefined} onChange={(e) => set({ ...s, name: e.target.value })} />
      <select value={s.kind} aria-label={`Stage ${i + 1} means`} onChange={(e) => set({ ...s, kind: e.target.value as StageKind })}><option value="open">Still open</option><option value="good">Ended well</option><option value="bad">Closed</option></select>
      <button type="button" className="btn btn-ghost" disabled={here > 0} title={here ? `${plural(here, 'record')} ${here === 1 ? 'is' : 'are'} here` : undefined} aria-label={`Remove ${what}`} onClick={remove}><X size={15} /></button>
      <span className="full mo-line"><span className="mo-hint">{here ? `${plural(here, 'record')} here` : ''}</span><MoveButtons i={i} count={b.m.stages.length} what={what} move={move} /></span>
      <More>
        <Pick id={`mb-who-${i}`} label="Who can move here" value={s.who} options={[['', 'Everyone who can edit'], ['managers', 'Managers and admins']]} onChange={(v) => set({ ...s, who: v as OwnStage['who'] })} />
        <Pick id={`mb-need-${i}`} label="Must be filled in first" value={s.need} options={[['', 'Nothing'], ...[...b.fields, ...b.links].filter((f) => f.def.label.trim() && f.def.type !== 'checkbox').map((f) => [f.def.key, f.def.label] as const)]} onChange={(v) => set({ ...s, need: v })} />
      </More>
    </div>
  );
}

/* ---------- 7: features ---------- */

function Row({ label, help, on, disabled, onChange, id }: { label: string; help?: string; on: boolean; disabled?: boolean; onChange: (v: boolean) => void; id: string }) {
  return <div className="mo-sw"><span><b>{label}</b>{help && <small>{help}</small>}</span><Switch label={label} on={on} disabled={disabled} onChange={onChange} testId={`module-sw-${id}`} /></div>;
}
function Choose({ label, help, value, options, onChange, id }: { label: string; help?: string; value: string; options: Options; onChange: (v: string) => void; id: string }) {
  return <div className="mo-sw"><span><b>{label}</b>{help && <small>{help}</small>}</span><select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} data-testid={`module-pick-${id}`}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>;
}
function Chips({ label, help, list, value, max, onChange }: { label: string; help: string; list: Options; value: string[]; max: number; onChange: (v: string[]) => void }) {
  return (
    <div className="mo-sw col"><span><b>{label}</b><small>{help}</small></span>
      <div className="mo-chips">{list.length ? list.map(([k, l]) => { const on = value.includes(k); return <button key={k} type="button" className="mo-chip" aria-pressed={on} disabled={!on && value.length >= max} onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}>{on && <Check size={13} aria-hidden="true" />}{l}</button>; }) : <span className="mo-hint">Add fields first.</span>}</div>
    </div>
  );
}

function Features({ b, setC, one, many, people }: { b: Builder; setC: (p: Partial<OwnConfig>) => void; one: string; many: string; people: [string, string][] }) {
  const [open, setOpen] = useState('page');
  const { m } = b, c = m.cfg;
  const all = [...b.fields, ...b.links].filter((f) => f.def.label.trim());
  const pairs = (l: BField[]) => l.map((f) => [f.def.key, f.def.label] as const);
  const nums = all.filter((f) => isMoney(f.def.type)), dates = all.filter((f) => f.def.type === 'date');
  const shows = showsAs(m), names = { page: 'Page', table: 'Table', board: 'Board' } as const;
  const on = (l: [boolean | string, string][]) => l.filter(([v]) => v).map(([, n]) => n).join(', ') || 'All off';
  const stages = m.stages.length > 0;
  const groups: [string, string, string, ReactNode][] = [
    ['page', 'Module page', `${shows.map((k) => names[k]).join(', ')}. Opens on ${names[opensAs(m)]}`, <>
      <Row id="views" label="Saved views" help="People save their own filters and columns, and share them" on={c.views} onChange={(v) => setC({ views: v })} />
      {([['page', 'Page', 'Key figures, search and a board or list'], ['table', 'Table', 'Rows and columns'], ['board', 'Board', stages ? 'A column for each stage' : 'Needs stages (step 5)']] as const).map(([k, l, h]) => (
        <Row key={k} id={`mode-${k}`} label={`Show as ${l.toLowerCase()}`} help={h} on={c.modes[k] && (k !== 'board' || stages)} disabled={(k === 'board' && !stages) || (shows.length === 1 && shows[0] === k)} onChange={(v) => setC({ modes: { ...c.modes, [k]: v } })} />
      ))}
      <Choose id="first" label="Opens on" value={opensAs(m)} options={shows.map((k) => [k, names[k]])} onChange={(v) => setC({ first: v as OwnConfig['first'] })} />
      <Row id="figures" label="Key figures at the top" help="Totals above the records" on={c.figures} onChange={(v) => setC({ figures: v })} />
      {nums.length > 0 && <Choose id="sum" label="Add up" help="Used in the totals and on each board column" value={sumField(m, all.map((f) => f.def))?.key ?? nums[0].def.key} options={pairs(nums)} onChange={(v) => setC({ sum: v })} />}
      <Choose id="sort" label="Sort by" value={c.sortKey} options={[['', 'Newest first'], ...ownCoreFields(m).filter((f) => f.key !== 'createdAt').map((f) => [f.key, f.label] as const), ...pairs(all)]} onChange={(v) => setC({ sortKey: v })} />
      {c.sortKey && <Choose id="order" label="Order" value={c.sortDir} options={[['asc', 'Lowest or A first'], ['desc', 'Highest or Z first']]} onChange={(v) => setC({ sortDir: v as 'asc' | 'desc' })} />}
      <Row id="filter" label="Filter" on={c.filter} onChange={(v) => setC({ filter: v })} />
      <Row id="bulk" label="Change many at once" help="Tick records, then change owner or stage" on={c.bulk} onChange={(v) => setC({ bulk: v })} />
      <Row id="export" label="Export" help="For roles that may export (step 6)" on={c.export} onChange={(v) => setC({ export: v })} />
      <p className="mo-hint">Columns: tick “Show in the list” on each field in step 3.</p></>],
    ['form', 'New and Edit form', `${c.form === 'page' ? 'Full page' : 'Side panel'}, ${{ one: 'one part', sections: 'sections', tabs: 'tabs' }[c.split]}`, <>
      <Choose id="form" label="Opens as" help="A side panel suits short forms" value={c.form} options={[['page', 'A full page'], ['panel', 'A quick side panel']]} onChange={(v) => setC({ form: v as OwnConfig['form'] })} />
      <Choose id="split" label="Fields shown" help="Name each field’s section under More options in step 3" value={c.split} options={[['one', 'All together'], ['sections', 'In sections'], ['tabs', 'In tabs']]} onChange={(v) => setC({ split: v as OwnConfig['split'] })} />
      <p className="mo-hint">Default values, no duplicates and locking after saving are set on each field: step 3, More options.</p></>],
    ['record', 'Record page', on([[c.next, 'Next step'], [c.tasks, 'Tasks'], [c.notes, 'Notes'], [c.docs, 'Documents']]), <>
      <Row id="next" label="Next step" help="What happens next, in one line" on={c.next} onChange={(v) => setC({ next: v })} />
      <Row id="tasks" label="Tasks, calls and meetings" on={c.tasks} onChange={(v) => setC({ tasks: v })} />
      <Row id="notes" label="Notes with @mentions" on={c.notes} onChange={(v) => setC({ notes: v })} />
      <Row id="docs" label="Documents" on={c.docs} onChange={(v) => setC({ docs: v })} />
      <Chips label="Figures at the top" help="Up to 4. With none picked, the first numbers and dates show" list={pairs([...nums, ...dates])} value={c.top} max={OWN_LIMITS.top} onChange={(v) => setC({ top: v })} />
      <Chips label="Shown under the name" help="Up to 3" list={pairs(all.filter((f) => !f.meta.long))} value={c.under} max={OWN_LIMITS.under} onChange={(v) => setC({ under: v })} /></>],
    ...(stages ? [['stages', 'Stages', `${c.back ? 'Forward and back' : 'Forward only'}${c.reason ? ', ask why when closing' : ''}${c.warn ? `, warn after ${plural(c.warn, 'day')}` : ''}`, <>
      <Row id="back" label="Can move back" help={`Off: a ${one} only moves forward`} on={c.back} onChange={(v) => setC({ back: v })} />
      <Row id="reason" label="Ask for a reason when closing" help="For stages marked Ended well or Closed" on={c.reason} onChange={(v) => setC({ reason: v })} />
      <div className="mo-sw"><span><b>Warn when stuck</b><small>Days in one open stage. Empty means no warning</small></span><input type="number" min={0} max={365} className="mo-nb" value={c.warn || ''} aria-label="Days before a warning" onChange={(e) => setC({ warn: Math.min(365, Math.max(0, Math.floor(Number(e.target.value) || 0))) })} data-testid="module-warn" /></div>
      <p className="mo-hint">Who may move to a stage, and what must be filled in first: step 5, More options.</p></>] as [string, string, string, ReactNode]] : []),
    ['owner', 'Ownership', `${{ one: 'One owner', team: 'A team queue', none: 'No owner' }[c.owner]}${c.branch ? ', in a branch' : ', shared by all branches'}`, <>
      <Choose id="owner" label={`Who owns a ${one}`} value={c.owner} options={[['one', 'One person'], ['team', 'A team queue first, then a person'], ['none', 'Nobody']]} onChange={(v) => setC({ owner: v as OwnConfig['owner'] })} />
      {c.owner === 'one' && <Choose id="give" label="New ones go to" help="An assignment rule can still decide first" value={c.give} options={[['maker', 'Whoever makes it'], ['turns', 'Staff in turn'], ...people]} onChange={(v) => setC({ give: v })} />}
      <Row id="branch" label="Belongs to a branch" help={`Off: ${many} are shared by all branches`} on={c.branch} onChange={(v) => setC({ branch: v })} /></>],
    ['bell', 'Notifications', c.owner === 'none' ? 'All off' : on([[c.tellNew, 'New'], [stages && c.tellStage, 'Stage changes'], [c.tellDate, 'Dates']]), c.owner === 'none' ? <p className="mo-hint">Notifications go to the owner, and this module has none.</p> : <>
      <Row id="tell-new" label={`A new ${one} is given to someone`} on={c.tellNew} onChange={(v) => setC({ tellNew: v })} />
      {stages && <Row id="tell-stage" label="Someone moves it to another stage" on={c.tellStage} onChange={(v) => setC({ tellStage: v })} />}
      <Choose id="tell-date" label="A date is coming up" help={dates.length ? undefined : 'Needs a date field'} value={c.tellDate} options={[['', 'Off'], ...pairs(dates)]} onChange={(v) => setC({ tellDate: v })} />
      {c.tellDate && <div className="mo-sw"><span><b>Days before</b></span><input type="number" min={1} max={OWN_LIMITS.dateDays} className="mo-nb" value={c.tellDays} aria-label="Days before" onChange={(e) => setC({ tellDays: Math.min(OWN_LIMITS.dateDays, Math.max(1, Math.floor(Number(e.target.value) || 1))) })} /></div>}</>],
    ['crm', 'Rest of the CRM', on([[c.search, 'Search'], [c.reports, 'Reports'], [c.cards, 'Cards'], [c.flow, 'AutoFlow'], [c.studio, 'Data Studio'], [c.calendar, 'Calendar']]), <>
      <Row id="search" label="Top-bar search" on={c.search} onChange={(v) => setC({ search: v })} />
      <Row id="reports" label="Reports" on={c.reports} onChange={(v) => setC({ reports: v })} />
      <Row id="cards" label="Dashboard cards" on={c.cards} onChange={(v) => setC({ cards: v })} />
      <Row id="flow" label="AutoFlow" help="Guided, step-by-step forms" on={c.flow} onChange={(v) => setC({ flow: v })} />
      <Row id="studio" label="Data Studio" on={c.studio} onChange={(v) => setC({ studio: v })} />
      <Choose id="calendar" label="Calendar" help="Shows each record on the date you pick" value={c.calendar} options={[['', 'Not shown'], ...pairs(dates)]} onChange={(v) => setC({ calendar: v })} /></>],
  ];
  return (
    <Step n={7} title="Features" text="Optional. Everything useful is already on. Switching something off hides it and keeps the data.">
      <div className="mo-pre"><button type="button" className="btn btn-small" onClick={() => setC(preset(c, 'full'))} data-testid="module-preset-full">Full module</button><button type="button" className="btn btn-small" onClick={() => setC(preset(c, 'simple'))} data-testid="module-preset-simple">Simple list</button><span className="mo-hint">Quick starts: they set the switches below.</span></div>
      <div className="mo-acd">
        {groups.map(([k, t, s, body]) => (
          <div key={k} className={`mo-ac${open === k ? ' op' : ''}`}>
            <button type="button" aria-expanded={open === k} onClick={() => setOpen(open === k ? '' : k)} data-testid={`module-group-${k}`}><span><b>{t}</b><small>{s}</small></span>{open === k ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</button>
            {open === k && <div className="mo-acb">{body}</div>}
          </div>
        ))}
      </div>
      <p className="mo-hint" style={{ marginTop: 10 }}>Always on, for safety: role access, history, audit log and Recycle bin.</p>
    </Step>
  );
}

/* ---------- 8: ToolBox ---------- */

function ToolBoxStep({ c, setC }: { c: OwnConfig; setC: (p: Partial<OwnConfig>) => void }) {
  return (
    <Step n={8} title="ToolBox" text="The shortcuts menu on the module page. Setup always keeps every option, so nobody is locked out.">
      <Row id="toolbox" label="Show the ToolBox" help="Setup options show to admins only" on={c.toolbox} onChange={(v) => setC({ toolbox: v })} />
      {c.toolbox && <>
        <div className="mo-tbg">{TOOLS.map(([k, l]) => <label className="mo-ck" key={k}><input type="checkbox" checked={c.tools[k]} onChange={(e) => setC({ tools: { ...c.tools, [k]: e.target.checked } as Record<ToolKey, boolean> })} />{l}</label>)}</div>
        <h4>Your own links</h4>
        <p className="mo-hint">For example your locker policy. Everyone who can open the module sees these.</p>
        {c.links.map((l, i) => (
          <div className="mo-fr lk" key={i}>
            <input type="text" maxLength={40} value={l.label} placeholder="Name" aria-label={`Link ${i + 1} name`} onChange={(e) => setC({ links: at(c.links, i, { ...l, label: e.target.value }) })} />
            <input type="url" maxLength={500} value={l.url} placeholder="https://…" aria-label={`Link ${i + 1} address`} onChange={(e) => setC({ links: at(c.links, i, { ...l, url: e.target.value }) })} />
            <button type="button" className="btn btn-ghost" aria-label="Remove link" onClick={() => setC({ links: without(c.links, i) })}><X size={15} /></button>
          </div>
        ))}
        {c.links.length < OWN_LIMITS.toolLinks && <button type="button" className="btn btn-small" onClick={() => setC({ links: [...c.links, { label: '', url: '' }] })} data-testid="module-add-link"><Plus size={14} aria-hidden="true" />Add link</button>}
      </>}
    </Step>
  );
}
