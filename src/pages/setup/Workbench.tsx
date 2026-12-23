/** Setup › Modules & fields: a module's fields with an inspector, its record types, and what its ToolBox opens. */
import { isIn, isOwnKey, moduleOf, oneOf } from '../../modules';
import { ownModule } from '../../ownModule';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Check, Lock, Plus, Trash2 } from 'lucide-react';
import type { CustomFieldDef, CustomFieldModule, FieldAccess, FieldValueRules, LookupTarget, RecordType } from '../../types';
import { PATTERN_PRESETS } from '../../components/fieldRules';
import { useSetup } from './SetupContext';
import { CommitInput, Dialog, KindTag, ScreenHead, Switch } from './setupBits';
import { autoPreview, defaultAccess, readOnlyRole, KIND_ORDER, KINDS, keyFor, moduleName, newSetupId, plural, setupModules, STAGE_FIELD, stagesOf, withKind } from './setupLogic';
import { getFields, testFormula, type FieldRow } from './setupApi';
import { moduleIcon } from './moduleIcons';
import { bankLocale } from '../../bankFormat';

const ACCESS: { v: FieldAccess; name: string }[] = [{ v: 'edit', name: 'Edit' }, { v: 'read', name: 'Read' }, { v: 'masked', name: 'Masked' }, { v: 'hidden', name: 'Hidden' }];
/** Child modules that point at a parent, for roll-ups. */
const CHILDREN: Partial<Record<CustomFieldModule, CustomFieldModule[]>> = {
  accounts: ['contacts', 'deals', 'tickets', 'quotes'], deals: ['quotes'], campaigns: ['leads', 'deals'],
};
const isModule = (m?: string): m is CustomFieldModule => isIn('fields', m);

export function Workbench() {
  const params = useParams();
  const module: CustomFieldModule = isModule(params.module) ? params.module : 'deals';
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') ?? 'fields';
  const navigate = useNavigate();
  const { settings, state, edit, savedAt } = useSetup();
  const [usage, setUsage] = useState<FieldRow[]>([]);
  useEffect(() => { getFields(module).then(setUsage).catch(() => setUsage([])); }, [module, savedAt]);

  const core = state?.core[module] ?? [];
  const defs = settings.customFieldDefs.filter((d) => d.module === module);
  const rts = settings.recordTypes.filter((r) => r.module === module).sort((a, b) => a.order - b.order);
  const selected = sp.get('field');
  const setTab = (t: string) => { sp.set('tab', t); setSp(sp, { replace: true }); };
  const select = (key: string) => { sp.set('field', key); sp.delete('new'); setSp(sp, { replace: true }); };

  const addField = () => {
    const key = keyFor('New field', [...core.map((c) => c.key), ...defs.map((d) => d.key)]);
    const n = defs.filter((d) => d.label.startsWith('New field')).length;
    const def: CustomFieldDef = { id: newSetupId('field'), module, key, label: n ? `New field ${n + 1}` : 'New field', type: 'text', required: false, createdAt: new Date().toISOString() };
    edit((s) => ({ ...s, customFieldDefs: [...s.customFieldDefs, def] }));
    select(key);
  };
  // "New field" from the Blueprint's quick builds.
  const asked = useRef(false);
  useEffect(() => {
    if (sp.get('new') === '1' && !asked.current && state) { asked.current = true; addField(); }
  });

  const used = (key: string) => usage.find((u) => u.key === key)?.usedIn ?? [];
  const tabs: [string, string][] = [['fields', `Fields · ${core.length + defs.length}`], ['types', `Record types · ${rts.length}`], ['toolbox', 'ToolBox']];

  return (
    <>
      <ScreenHead eyebrow="Build · module" title="Modules & fields" text="What each module is made of. Fields your bank adds work exactly like the ones it came with." />
      <div className="mod-pick" role="group" aria-label="Module">
        {setupModules().map((m) => {
          const Icon = moduleIcon(m.key);
          return (
            <button key={m.key} type="button" aria-pressed={m.key === module} style={{ ['--c' as string]: m.color }} onClick={() => navigate(`/setup/fields/${m.key}${tab !== 'fields' ? `?tab=${tab}` : ''}`)} data-testid={`setup-module-${m.key}`}>
              <Icon size={14} aria-hidden="true" />{m.name}
            </button>
          );
        })}
      </div>
      <div className="ltabs" role="tablist" style={{ padding: 0, marginBottom: 12 }}>
        {tabs.map(([k, n]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{n}</button>)}
      </div>
      {tab === 'types' ? <RecordTypes module={module} rts={rts} /> : tab === 'toolbox' ? <ToolBoxTab module={module} /> : (
        <div className="wb">
          <div className="su-card">
            <table className="ftable" data-testid="setup-field-table">
              <thead><tr><th>Field</th><th className="hide-s">Key</th><th>Kind</th><th className="hide-s">Record types</th><th className="hide-s" style={{ textAlign: 'right' }}>Used</th></tr></thead>
              <tbody>
                {core.map((c, i) => (
                  <tr key={c.key} aria-selected={selected === c.key} tabIndex={0} onClick={() => select(c.key)} onKeyDown={(e) => e.key === 'Enter' && select(c.key)} style={{ animationDelay: `${i * 18}ms` }}>
                    <td><b style={{ fontWeight: 600 }}>{c.label}</b> <Lock size={11} className="muted" aria-label="Built in" /></td>
                    <td className="k hide-s">{c.key}</td>
                    <td><KindTag type={c.type} /></td>
                    <td className="hide-s"><RtDots rts={rts} on={rts.map((r) => r.id)} /></td>
                    <td className="hide-s mono" style={{ textAlign: 'right' }}>{used(c.key).length}</td>
                  </tr>
                ))}
                {defs.map((d, i) => (
                  <tr key={d.id} aria-selected={selected === d.key} tabIndex={0} onClick={() => select(d.key)} onKeyDown={(e) => e.key === 'Enter' && select(d.key)} style={{ animationDelay: `${(core.length + i) * 18}ms` }} data-testid={`setup-field-${d.key}`}>
                    <td><b style={{ fontWeight: 600 }}>{d.label}</b>{d.required && <span className="req" title="Required">*</span>}</td>
                    <td className="k hide-s">{d.key}</td>
                    <td><KindTag type={d.type} /></td>
                    <td className="hide-s"><RtDots rts={rts} on={d.recordTypes ?? rts.map((r) => r.id)} /></td>
                    <td className="hide-s mono" style={{ textAlign: 'right' }}>{used(d.key).length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" className="newrow" onClick={addField} data-testid="setup-new-field"><Plus size={15} aria-hidden="true" />New field</button>
          </div>
          <Inspector module={module} fieldKey={selected} used={selected ? used(selected) : []} onDeleted={() => { sp.delete('field'); setSp(sp, { replace: true }); }} onRekey={select} />
        </div>
      )}
    </>
  );
}

function RtDots({ rts, on }: { rts: RecordType[]; on: string[] }) {
  if (!rts.length) return <span className="muted mono" style={{ fontSize: 11 }}>—</span>;
  return <span className="rt">{rts.map((r) => <span key={r.id} className={on.includes(r.id) ? 'on' : ''} title={r.name}>{r.code.slice(0, 2)}</span>)}</span>;
}

/* ---------- inspector ---------- */

function Inspector({ module, fieldKey, used, onDeleted, onRekey }: { module: CustomFieldModule; fieldKey: string | null; used: { kind: string; name: string }[]; onDeleted: () => void; onRekey: (key: string) => void }) {
  const { settings, state, edit } = useSetup();
  const [ask, setAsk] = useState(false);
  const core = state?.core[module]?.find((c) => c.key === fieldKey);
  const def = settings.customFieldDefs.find((d) => d.module === module && d.key === fieldKey);
  if (!fieldKey || (!core && !def)) {
    return <aside className="su-card insp"><div className="insp-b"><div className="empty"><b>Pick a field</b>Its settings open here.</div></div></aside>;
  }
  if (core) {
    return (
      <aside className="su-card insp" aria-label="Field settings" data-testid="setup-inspector">
        <div className="insp-h"><KindTag type={core.type} showName={false} /><h3>{core.label}</h3><span className="mono muted" style={{ fontSize: 11 }}>{core.key}</span></div>
        <div className="insp-b">
          <div className="muted" style={{ fontSize: 13 }}><Lock size={13} aria-hidden="true" /> Every {oneOf(module)} has this field; its kind is fixed. Where it shows is set in {moduleName(module)} › ToolBox › Customise page layout.</div>
          <UsedIn used={used} />
        </div>
      </aside>
    );
  }
  const d = def!;
  const put = (patch: Partial<CustomFieldDef> | ((x: CustomFieldDef) => CustomFieldDef)) =>
    edit((s) => ({ ...s, customFieldDefs: s.customFieldDefs.map((x) => (x.id === d.id ? (typeof patch === 'function' ? patch(x) : withoutBlanks({ ...x, ...patch })) : x)) }));
  const computed = d.type === 'formula' || d.type === 'rollup' || d.type === 'auto';
  const rts = settings.recordTypes.filter((r) => r.module === module);
  const blockers = used.filter((u) => u.kind !== 'Layout');
  const labels = [...(state?.core[module] ?? []).map((c) => c.label.toLowerCase()), ...settings.customFieldDefs.filter((x) => x.module === module && x.id !== d.id).map((x) => x.label.toLowerCase())];

  return (
    <aside className="su-card insp" aria-label="Field settings" data-testid="setup-inspector">
      <div className="insp-h"><KindTag type={d.type} showName={false} /><h3>{d.label}</h3><span className="mono muted" style={{ fontSize: 11 }}>{d.key}</span></div>
      <div className="insp-b">
        {!used.some((u) => u.kind === 'Layout') && (
          // A new field shows on forms only once a layout places it (fix batch 4, S3).
          <div className="su-hint" data-testid="setup-field-place">
            <b>Not on any layout yet.</b> People can fill it in once a layout places it. Publish, then <Link to={`/setup/layouts/${module}`}>place it in the {moduleName(module)} layouts</Link>.
          </div>
        )}
        <div className="f">
          <label htmlFor="flabel">Label</label>
          <CommitInput key={d.id} live label="Label" value={d.label} testId="setup-field-label"
            check={(v) => (!v.trim() ? 'A field needs a label.' : labels.includes(v.trim().toLowerCase()) ? `${moduleName(module)} already has a field called that.` : null)}
            onCommit={(v) => {
              // A field nobody has seen yet takes its key from its name; a published key never changes (records store values by it).
              const published = state?.live ? state.live.customFieldDefs.some((x) => x.id === d.id) : true;
              if (published) { put({ label: v }); return; }
              const key = keyFor(v, [...(state?.core[module] ?? []).map((c) => c.key), ...settings.customFieldDefs.filter((x) => x.module === module && x.id !== d.id).map((x) => x.key)]);
              put({ label: v, key });
              onRekey(key);
            }} />
          <span className="muted" style={{ fontSize: 11.5 }}>Key <span className="mono">{d.key}</span>{state?.live && !state.live.customFieldDefs.some((x) => x.id === d.id) ? ' · follows the label until published' : ''}</span>
        </div>
        <div>
          <span className="lab">Kind</span>
          <div className="tgrid" style={{ marginTop: 6 }} role="radiogroup" aria-label="Kind">
            {KIND_ORDER.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={d.type === k} aria-pressed={d.type === k} style={{ ['--c' as string]: KINDS[k].color }} onClick={() => d.type !== k && put((x) => withKind(x, k))} data-testid={`setup-kind-${k}`}>
                <i>{KINDS[k].glyph}</i>{KINDS[k].name}
              </button>
            ))}
          </div>
        </div>
        <KindSettings def={d} module={module} put={put} />
        <div className="f">
          <label htmlFor="fhelp">Help text</label>
          <CommitInput label="Help text" value={d.help ?? ''} placeholder="Shown under the field on forms" onCommit={(v) => put({ help: v || undefined })} />
        </div>
        <div className="sw-row"><span>Required{computed ? <span className="muted" style={{ fontSize: 12 }}> · worked out, never typed</span> : null}</span><Switch label="Required" on={d.required} disabled={computed} onChange={(v) => put({ required: v })} testId="setup-field-required" /></div>
        <div>
          <span className="lab">On record types</span>
          <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            {rts.length ? rts.map((r) => {
              const on = !d.recordTypes || d.recordTypes.includes(r.id);
              return (
                <button key={r.id} type="button" className={`fchip${on ? ' set' : ''}`} style={{ height: 30 }} aria-pressed={on}
                  onClick={() => put((x) => {
                    const all = rts.map((t) => t.id);
                    const cur = x.recordTypes ?? all;
                    const next = cur.includes(r.id) ? cur.filter((y) => y !== r.id) : [...cur, r.id];
                    return { ...x, recordTypes: next.length === all.length ? undefined : next.length ? next : cur };
                  })}>
                  {on && <Check size={13} aria-hidden="true" />}{r.name}
                </button>
              );
            }) : <span className="muted" style={{ fontSize: 12.5 }}>{moduleName(module)} has no record types. <Link className="link" to={`/setup/fields/${module}?tab=types`}>Add one</Link></span>}
          </div>
        </div>
        <div>
          <span className="lab">Who can see it</span>
          <div className="vis" style={{ marginTop: 6 }}>
            {settings.roleDefs.map((r) => {
              const set = d.access?.[r.id];
              const cur: FieldAccess = set === 'edit' && readOnlyRole(r) ? 'read' : set ?? defaultAccess(r, computed);
              return (
                <div className="vis-row" key={r.id}>
                  <span>{r.name}</span>
                  <div className="vseg" role="radiogroup" aria-label={`${r.name} can`}>
                    {ACCESS.map((a) => (
                      <button key={a.v} type="button" role="radio" aria-checked={cur === a.v} aria-pressed={cur === a.v} data-v={a.name} disabled={(computed || readOnlyRole(r)) && a.v === 'edit'} title={readOnlyRole(r) && a.v === 'edit' ? `${r.name} signs in read-only` : undefined}
                        onClick={() => put((x) => ({ ...x, access: { ...(x.access ?? {}), [r.id]: a.v } }))}>{a.name}</button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <UsedIn used={used} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn danger" disabled={blockers.length > 0} onClick={() => setAsk(true)} data-testid="setup-field-delete"><Trash2 size={15} aria-hidden="true" />Delete field</button>
          {blockers.length > 0 && <span className="muted" style={{ fontSize: 12 }}>Used by {blockers.map((b) => b.name).join(', ')}: change those first.</span>}
        </div>
      </div>
      {ask && (
        <Dialog title={`Delete ${d.label}?`} onClose={() => setAsk(false)}
          foot={<><button className="btn btn-ghost" onClick={() => setAsk(false)}>Keep it</button><span className="sp" /><button className="btn btn-danger" data-testid="setup-field-delete-confirm" onClick={() => { setAsk(false); edit((s) => ({ ...s, customFieldDefs: s.customFieldDefs.filter((x) => x.id !== d.id) })); onDeleted(); }}>Delete in the draft</button></>}>
          When this is published, the field and every value in it go from all {moduleName(module).toLowerCase()}.{used.length ? ` It is also taken off ${plural(used.length, 'layout')}.` : ''} Until then you can drop the change in Review &amp; publish.
        </Dialog>
      )}
    </aside>
  );
}

function UsedIn({ used }: { used: { kind: string; name: string }[] }) {
  return (
    <div>
      <span className="lab">Used in {used.length}</span>
      <div className="used" style={{ marginTop: 6 }}>
        {used.length ? used.map((u, i) => <div key={i}>{u.name}<span className="mono">{u.kind}</span></div>) : <div className="muted">Nothing uses it yet.</div>}
      </div>
    </div>
  );
}

/** A setting set back to nothing leaves no key behind, so undoing an edit is no change at all. */
function withoutBlanks<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/* ---------- settings that depend on the kind ---------- */

function KindSettings({ def, module, put }: { def: CustomFieldDef; module: CustomFieldModule; put: (p: Partial<CustomFieldDef>) => void }) {
  const { settings, state } = useSetup();
  if (def.type === 'formula') return <FormulaEditor def={def} module={module} put={put} />;
  if (def.type === 'dropdown' || def.type === 'multi') {
    const shared = settings.statusCodeSets;
    return (
      <div className="f">
        <span className="flab">Values</span>
        <select aria-label="Values from" value={def.listId ?? ''} onChange={(e) => put(e.target.value ? { listId: e.target.value, options: undefined } : { listId: undefined, options: def.options?.length ? def.options : ['Option 1', 'Option 2'] })}>
          <option value="">Its own values</option>
          {shared.map((l) => <option key={l.id} value={l.id}>Shared picklist: {l.name}</option>)}
        </select>
        {def.listId ? (
          <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>From <Link className="link" to={`/setup/picklists/${encodeURIComponent(def.listId)}`}>{shared.find((l) => l.id === def.listId)?.name ?? 'a picklist'}</Link>, shared with every field that uses it.</div>
        ) : (
          <OptionChips options={def.options ?? []} onChange={(options) => put({ options })} />
        )}
      </div>
    );
  }
  if (def.type === 'auto') {
    const code = settings.recordTypes.find((r) => r.module === module)?.code ?? '';
    return (
      <div className="f">
        <label>Number pattern</label>
        <CommitInput label="Number pattern" mono value={def.autoFormat ?? ''} check={(v) => (/\{0+\}/.test(v) ? null : 'Add a counter such as {0000}.')} onCommit={(v) => put({ autoFormat: v })} />
        <div className="muted" style={{ fontSize: 12.5, marginTop: 5 }}>Next: <span className="mono" style={{ color: 'var(--text)' }}>{autoPreview(def.autoFormat ?? '', code)}</span> · {'{RT}'} record type code, {'{YYYY}'} year, {'{MM}'} month</div>
      </div>
    );
  }
  if (def.type === 'rollup') {
    // Modules the bank made count through their link field.
    const linked = settings.customFieldDefs.filter((d) => d.type === 'lookup' && d.target === module && isOwnKey(d.module)).map((d) => d.module);
    const kids = [...new Set([...(CHILDREN[module] ?? []), ...linked])];
    const r = def.rollup ?? { module: kids[0] ?? 'quotes', op: 'count' as const };
    const numeric = (state?.core[r.module] ?? []).filter((f) => f.type === 'number' || f.type === 'currency').map((f) => ({ key: f.key, label: f.label }))
      .concat(settings.customFieldDefs.filter((f) => f.module === r.module && (f.type === 'number' || f.type === 'currency')).map((f) => ({ key: f.key, label: f.label })));
    if (!kids.length) return <div className="muted" style={{ fontSize: 12.5 }}>Nothing points at {moduleName(module).toLowerCase()}, so there is nothing to add up. Choose another kind.</div>;
    return (
      <div className="f">
        <span className="flab">Adds up</span>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <select aria-label="How" value={r.op} onChange={(e) => put({ rollup: { ...r, op: e.target.value as typeof r.op, field: e.target.value === 'count' ? undefined : r.field ?? numeric[0]?.key } })}>
            {(['count', 'sum', 'min', 'max', 'avg'] as const).map((o) => <option key={o} value={o}>{{ count: 'Count of', sum: 'Sum of', min: 'Lowest', max: 'Highest', avg: 'Average' }[o]}</option>)}
          </select>
          <select aria-label="Of" value={r.module} onChange={(e) => put({ rollup: { module: e.target.value as CustomFieldModule, op: 'count' } })}>
            {kids.map((k) => <option key={k} value={k}>{moduleName(k)}</option>)}
          </select>
        </div>
        {r.op !== 'count' && (
          <select aria-label="Field" style={{ marginTop: 6 }} value={r.field ?? ''} onChange={(e) => put({ rollup: { ...r, field: e.target.value } })}>
            <option value="" disabled>Pick a number field</option>
            {numeric.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        )}
        <RollupFilter r={r} put={put} />
        <div className="muted" style={{ fontSize: 12.5, marginTop: 5 }}>Worked out when a record opens; nothing extra is stored.</div>
      </div>
    );
  }
  if (def.type === 'lookup') {
    return (
      <div className="f">
        <span className="flab">Points to</span>
        <select aria-label="Points to" value={def.target ?? 'accounts'} onChange={(e) => put({ target: e.target.value as LookupTarget })}>
          {setupModules().filter((m) => m.key !== module).map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
          <option value="users">People (users), e.g. a relationship manager</option>
        </select>
      </div>
    );
  }
  if (def.type === 'text' || def.type === 'number' || def.type === 'currency') return <ValueRules def={def} put={put} />;
  return null;
}

/** Only some child records, e.g. open deals only (fix batch 3, F8). */
function RollupFilter({ r, put }: { r: NonNullable<CustomFieldDef['rollup']>; put: (p: Partial<CustomFieldDef>) => void }) {
  const { settings, state } = useSetup();
  const lists = [
    ...(state?.core[r.module] ?? []).filter((f) => f.type === 'dropdown').map((f) => ({ key: f.key, label: f.label, values: settings.statusCodeSets.find((s) => s.module === r.module && s.field === f.key)?.options ?? [] })),
    ...settings.customFieldDefs.filter((f) => f.module === r.module && (f.type === 'dropdown' || f.type === 'multi')).map((f) => ({ key: f.key, label: f.label, values: f.listId ? settings.statusCodeSets.find((s) => s.id === f.listId)?.options ?? [] : f.options ?? [] })),
  ].filter((l) => l.values.length);
  const where = r.where ?? null;
  const field = lists.find((l) => l.key === where?.field);
  return (
    <div style={{ marginTop: 6, display: 'grid', gap: 6 }}>
      <select aria-label="Only when" value={where?.field ?? ''} data-testid="setup-rollup-where" onChange={(e) => {
        const l = lists.find((x) => x.key === e.target.value);
        put({ rollup: { ...r, where: l ? { field: l.key, values: [l.values[0]] } : null } });
      }}>
        <option value="">Every {oneOf(r.module)}</option>
        {lists.map((l) => <option key={l.key} value={l.key}>Only when {l.label} is…</option>)}
      </select>
      {where && field && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {field.values.map((v) => {
            const on = where.values.includes(v);
            return (
              <button key={v} type="button" className={on ? 'cf-chip on' : 'cf-chip'} aria-pressed={on}
                onClick={() => {
                  const values = on ? where.values.filter((x) => x !== v) : [...where.values, v];
                  if (values.length) put({ rollup: { ...r, where: { field: where.field, values } } });
                }}>{v}</button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------- what a text, number or money field takes (fix batch 3, F10) ---------- */

function ValueRules({ def, put }: { def: CustomFieldDef; put: (p: Partial<CustomFieldDef>) => void }) {
  const r = def.rules ?? {};
  const set = (p: Partial<FieldValueRules>) => {
    const next = { ...r, ...p };
    for (const k of Object.keys(next) as (keyof FieldValueRules)[]) if (next[k] === undefined || next[k] === '') delete next[k];
    // No rules left: drop the key, so setting a field back is no change at all.
    put({ rules: Object.keys(next).length ? next : undefined });
  };
  const num = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
  const whole = (v: string) => { const n = num(v); return n === undefined ? undefined : Math.max(0, Math.round(n)); };
  const preset = PATTERN_PRESETS.find((p) => p.pattern === r.pattern)?.id ?? (r.pattern ? 'custom' : '');
  const box = (label: string, value: number | undefined, on: (v: string) => void, testId: string) => (
    <label style={{ display: 'grid', gap: 3, fontSize: 12.5 }}>
      <span className="muted">{label}</span>
      <input inputMode="decimal" value={value ?? ''} onChange={(e) => on(e.target.value)} data-testid={testId} />
    </label>
  );
  if (def.type === 'text') {
    return (
      <div className="f">
        <span className="flab">What it takes</span>
        <select aria-label="Format" value={preset} data-testid="setup-field-format" onChange={(e) => {
          const p = PATTERN_PRESETS.find((x) => x.id === e.target.value);
          if (p) set({ pattern: p.pattern, patternLabel: p.label });
          else if (e.target.value === 'custom') set({ pattern: r.pattern || '^.*$', patternLabel: r.patternLabel || 'in the set format' });
          else set({ pattern: undefined, patternLabel: undefined });
        }}>
          <option value="">Any text</option>
          {PATTERN_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="custom">My own pattern</option>
        </select>
        {preset === 'custom' && (
          <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
            <CommitInput label="Pattern" mono value={r.pattern ?? ''} check={(v) => { try { new RegExp(v); return null; } catch { return 'This is not a valid pattern.'; } }} onCommit={(v) => set({ pattern: v || undefined })} />
            <CommitInput label="Told as" value={r.patternLabel ?? ''} placeholder="e.g. a customer ID like C-12345" onCommit={(v) => set({ patternLabel: v || undefined })} />
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 6 }}>
          {box('Shortest', r.minLength, (v) => set({ minLength: whole(v) }), 'setup-field-minlength')}
          {box('Longest', r.maxLength, (v) => set({ maxLength: whole(v) }), 'setup-field-maxlength')}
        </div>
        {r.pattern && <div className="muted" style={{ fontSize: 12.5, marginTop: 5 }}>People see: “{def.label} must be {r.patternLabel || 'in the set format'}.”</div>}
      </div>
    );
  }
  return (
    <div className="f">
      <span className="flab">What it takes</span>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
        {box('Lowest', r.min, (v) => set({ min: num(v) }), 'setup-field-min')}
        {box('Highest', r.max, (v) => set({ max: num(v) }), 'setup-field-max')}
        {box('Decimals', r.decimals, (v) => set({ decimals: whole(v) === undefined ? undefined : Math.min(6, whole(v)!) }), 'setup-field-decimals')}
      </div>
      <div className="muted" style={{ fontSize: 12.5, marginTop: 5 }}>Leave a box empty for no limit. Decimals 0 means whole numbers only.</div>
    </div>
  );
}

function OptionChips({ options, onChange }: { options: string[]; onChange: (o: string[]) => void }) {
  const [text, setText] = useState('');
  const add = () => {
    const v = text.trim();
    if (!v || options.some((o) => o.toLowerCase() === v.toLowerCase())) return;
    onChange([...options, v]);
    setText('');
  };
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        {options.map((o) => (
          <span key={o} className="pill su-opt" style={{ ['--c' as string]: '#6d4fd6' }}><i />{o}
            <button type="button" aria-label={`Remove ${o}`} disabled={options.length <= 1} onClick={() => onChange(options.filter((x) => x !== o))}>×</button>
          </span>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        <input aria-label="New value" placeholder="Add a value" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button type="button" className="btn" onClick={add}>Add</button>
      </div>
    </div>
  );
}

/* ---------- formula editor with a live tester ---------- */

function FormulaEditor({ def, module, put }: { def: CustomFieldDef; module: CustomFieldModule; put: (p: Partial<CustomFieldDef>) => void }) {
  const { settings, state } = useSetup();
  const [text, setText] = useState(def.formula ?? '');
  const [tries, setTries] = useState<Record<string, string>>({});
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setText(def.formula ?? ''); }, [def.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const names = useMemo(() => [
    ...(state?.core[module] ?? []).filter((f) => ['number', 'currency', 'date', 'text', 'dropdown', 'checkbox'].includes(f.type)).map((f) => ({ key: f.key, label: f.label })),
    ...settings.customFieldDefs.filter((f) => f.module === module && f.id !== def.id).map((f) => ({ key: f.key, label: f.label })),
  ], [state?.core, settings.customFieldDefs, module, def.id]);
  /** "Close date" -> CloseDate: how a field is written in a formula (case and spaces do not matter to the server). */
  const token = (label: string) => label.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('').replace(/^(\d)/, '_$1');
  const refs = useMemo(() => {
    const words = new Set((text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).map((w) => w.toLowerCase()));
    return names.filter((n) => words.has(n.key.toLowerCase().replace(/_/g, '')) || words.has(n.key.toLowerCase()) || words.has(token(n.label).toLowerCase()));
  }, [text, names]);

  // Save the formula into the draft a moment after typing stops; test it on every change.
  useEffect(() => {
    const t = setTimeout(() => {
      if (text !== (def.formula ?? '')) put({ formula: text });
      if (!text.trim()) { setOut({ ok: false, text: 'Write a formula, for example Amount / 12' }); return; }
      const values: Record<string, string | number | null> = {};
      for (const r of refs) { const v = tries[r.key]; values[r.key] = v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : v; }
      testFormula({ module, formula: text, values, fieldKey: def.key })
        .then((res) => setOut('error' in res ? { ok: false, text: res.error } : { ok: true, text: res.value === null ? '(blank: fill in the values below)' : typeof res.value === 'number' ? res.value.toLocaleString(bankLocale()) : String(res.value) }))
        .catch((e) => setOut({ ok: false, text: e instanceof Error ? e.message : 'Could not test it' }));
    }, 450);
    return () => clearTimeout(t);
  }, [text, tries, refs, module, def.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const insert = (v: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? text.length;
    const next = text.slice(0, at) + v + text.slice(el?.selectionEnd ?? at);
    setText(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + v.length, at + v.length); });
  };
  return (
    <>
      <div className="f">
        <span className="flab">Formula</span>
        <div className="fx">
          <textarea ref={area} spellCheck={false} aria-label="Formula" value={text} onChange={(e) => setText(e.target.value)} data-testid="setup-formula" />
          <div className="fx-tools">
            {names.slice(0, 12).map((n) => <button key={n.key} type="button" onClick={() => insert(token(n.label))} title={n.label}>{token(n.label)}</button>)}
            {['ROUND(', 'IF(', 'MIN(', 'MAX(', 'AND(', 'DAYS('].map((f) => <button key={f} type="button" className="fn" onClick={() => insert(f)}>{f.replace('(', '')}</button>)}
          </div>
          <div className={`fx-out ${out?.ok ? 'ok' : 'bad'}`} aria-live="polite" data-testid="setup-formula-out">
            {out ? (out.ok ? <><Check size={13} aria-hidden="true" />= {out.text}</> : <><AlertTriangle size={13} aria-hidden="true" />{out.text}</>) : '…'}
          </div>
        </div>
      </div>
      {refs.length > 0 && (
        <div>
          <span className="lab">Try it with</span>
          <div className="tester" style={{ marginTop: 6 }}>
            {refs.map((r) => (
              <label key={r.key}>{r.label}<input inputMode="decimal" value={tries[r.key] ?? ''} placeholder="value" onChange={(e) => setTries((t) => ({ ...t, [r.key]: e.target.value }))} data-testid={`setup-try-${r.key}`} /></label>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/* ---------- record types ---------- */

function RecordTypes({ module, rts }: { module: CustomFieldModule; rts: RecordType[] }) {
  const { settings, edit } = useSetup();
  const [del, setDel] = useState<RecordType | null>(null);
  const color = moduleOf(module)?.color ?? '#5a6272';
  const stages = stagesOf(module, settings.statusCodeSets);
  const stageSet = settings.statusCodeSets.find((s) => s.module === (module as string) && s.field === STAGE_FIELD[module]);
  const put = (id: string, patch: Partial<RecordType>) => edit((s) => ({ ...s, recordTypes: s.recordTypes.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const add = () => {
    const codes = new Set(settings.recordTypes.filter((r) => r.module === module).map((r) => r.code));
    let n = 1; while (codes.has(`RT${n}`)) n++;
    const names = new Set(rts.map((r) => r.name.toLowerCase()));
    let name = 'New record type'; let k = 2; while (names.has(name.toLowerCase())) name = `New record type ${k++}`;
    edit((s) => ({ ...s, recordTypes: [...s.recordTypes, { id: newSetupId('rt'), module, name, code: `RT${n}`, description: '', active: true, order: rts.length }] }));
  };
  const others = (id: string) => rts.filter((r) => r.id !== id);
  return (
    <div className="su-card">
      <div className="rtcards">
        {rts.map((r, i) => {
          const st = stages.filter((v) => { const lim = stageSet?.recordTypes?.[v]; return !lim || lim.includes(r.id); }).length;
          const fields = settings.customFieldDefs.filter((f) => f.module === module && (!f.recordTypes || f.recordTypes.includes(r.id))).length;
          return (
            <div className="rtc" key={r.id} style={{ ['--c' as string]: color, animationDelay: `${i * 50}ms` }} data-testid={`setup-rt-${r.code}`}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="ab">{r.code.slice(0, 3)}</span>
                <span style={{ marginLeft: 'auto' }}><Switch label={`${r.name} in use`} on={r.active} onChange={(v) => put(r.id, { active: v })} /></span>
              </div>
              <CommitInput label="Record type name" className="su-rt-name" value={r.name}
                check={(v) => (!v.trim() ? 'A name is needed.' : others(r.id).some((o) => o.name.toLowerCase() === v.trim().toLowerCase()) ? 'Another record type has that name.' : null)}
                onCommit={(v) => put(r.id, { name: v })} />
              <CommitInput label="Description" value={r.description} placeholder="What it is for" onCommit={(v) => put(r.id, { description: v })} />
              <dl>
                <div><dt>Code</dt><dd><CommitInput label="Code" mono className="su-rt-code" value={r.code}
                  check={(v) => (!/^[A-Z0-9]{1,6}$/.test(v.trim()) ? '1 to 6 capital letters or digits.' : others(r.id).some((o) => o.code === v.trim()) ? 'Another record type has that code.' : null)}
                  onCommit={(v) => put(r.id, { code: v })} /></dd></div>
                <div><dt>Stages</dt><dd>{stages.length ? st : '—'}</dd></div>
                <div><dt>Fields of its own</dt><dd>{fields}</dd></div>
              </dl>
              <button type="button" className="btn btn-ghost danger" style={{ justifySelf: 'start' }} onClick={() => setDel(r)}><Trash2 size={14} aria-hidden="true" />Delete</button>
            </div>
          );
        })}
        <button type="button" className="rtc add" onClick={add} data-testid="setup-new-rt"><Plus size={20} aria-hidden="true" /><b style={{ fontSize: 13.5 }}>New record type</b><small>Like Gold Loan inside Deals</small></button>
      </div>
      {del && (
        <Dialog title={`Delete ${del.name}?`} onClose={() => setDel(null)}
          foot={<><button className="btn btn-ghost" onClick={() => setDel(null)}>Keep it</button><span className="sp" /><button className="btn btn-danger" onClick={() => {
            const id = del.id; setDel(null);
            edit((s) => ({
              ...s,
              recordTypes: s.recordTypes.filter((r) => r.id !== id),
              customFieldDefs: s.customFieldDefs.map((f) => (f.recordTypes?.includes(id) ? { ...f, recordTypes: f.recordTypes.filter((x) => x !== id).length ? f.recordTypes.filter((x) => x !== id) : undefined } : f)),
              statusCodeSets: s.statusCodeSets.map((l) => (l.recordTypes ? { ...l, recordTypes: Object.fromEntries(Object.entries(l.recordTypes).map(([v, ids]) => [v, ids.filter((x) => x !== id)])) } : l)),
            }));
          }}>Delete in the draft</button></>}>
          Fields and stages limited to {del.name} are opened to every record type again. Records already of this type keep it until you change them; switching the record type off instead keeps it from being chosen.
        </Dialog>
      )}
    </div>
  );
}

/* ---------- ToolBox ---------- */

function ToolBoxTab({ module }: { module: CustomFieldModule }) {
  const name = moduleName(module);
  const links: [string, string, string][] = [
    ['Customise page layout', `/setup/layouts/${module}`, `Its layouts and pages`],
    ['Fields', `/setup/fields/${module}`, name],
    ['Picklists & stages', `/setup/picklists`, name],
    ['Rules', `/setup/rules/${module}`, name],
    ['Import', `/setup/import?module=${module}`, name],
    ['Who can do what', `/setup/access`, 'Users & roles'],
  ];
  return (
    <div className="su-card panel">
      <div className="sec"><b>ToolBox in {name}</b></div>
      <p className="muted" style={{ margin: '0 0 12px' }}>The ToolBox button on the {name} page opens these, so people who set things up can jump here from their work.</p>
      <div className="qa">{links.map(([t, to, s]) => <Link key={t} to={to} className="su-qa-link"><b>{t}</b><small>{s}</small></Link>)}</div>
    </div>
  );
}
