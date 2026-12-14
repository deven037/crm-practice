/** The condition builder, shared by the list's filter panel and the New view form. */
import { Plus, X } from 'lucide-react';
import { getAllSync } from '../../data/store';
import type { User } from '../../types';
import { Cond, DAY_OPS, LIST_OPS, NO_VALUE, Op, VField, VIEW_LIMITS, ViewBody, fieldIn, newCond, opsFor, parseLogic, valueFor } from './viewLogic';

const fieldName = (f: VField) => (f.layouts ? `${f.label} (${f.layouts.join(', ')})` : f.label);

function ValueInput({ f, c, n, onChange }: { f: VField | undefined; c: Cond; n: number; onChange: (v: Cond['v']) => void }) {
  if (!f || NO_VALUE.includes(c.op)) return <span className="sv-hint sv-noval">No value needed</span>;
  const label = `Condition ${n} value`;
  const vals = Array.isArray(c.v) ? c.v.map(String) : [String(c.v)];
  if (c.op === 'btw') {
    return (
      <span className="sv-btw">
        <input className="input" inputMode="decimal" aria-label={`${label}, from`} value={vals[0] ?? ''} onChange={(e) => onChange([e.target.value, vals[1] ?? ''])} />
        <span>and</span>
        <input className="input" inputMode="decimal" aria-label={`${label}, to`} value={vals[1] ?? ''} onChange={(e) => onChange([vals[0] ?? '', e.target.value])} />
      </span>
    );
  }
  if (LIST_OPS.includes(c.op) || (f.type === 'user' && c.op === 'in')) {
    const options = f.type === 'user'
      ? getAllSync<User>('users').filter((u) => u.active !== false).map((u) => [u.id, u.name] as const)
      : (f.options ?? []).map((o) => [o, o] as const);
    if (!options.length) return <input className="input" aria-label={label} placeholder="Values, separated by commas" value={vals.join(', ')} onChange={(e) => onChange(e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} />;
    return (
      <div className="sv-chips" role="group" aria-label={label}>
        {options.map(([v, name]) => {
          const on = vals.includes(v);
          return <button key={v} type="button" className="sv-chip" aria-pressed={on} onClick={() => onChange(on ? vals.filter((x) => x !== v) : [...vals, v])}>{name}</button>;
        })}
      </div>
    );
  }
  if (DAY_OPS.includes(c.op)) {
    return <span className="sv-days"><input className="input" type="number" min={0} inputMode="numeric" aria-label={label} value={vals[0] ?? ''} onChange={(e) => onChange(e.target.value)} /><span>days{c.op === 'older' ? ' ago' : ''}</span></span>;
  }
  if (c.op === 'before' || c.op === 'after') return <input className="input" type="date" aria-label={label} value={vals[0] ?? ''} onChange={(e) => onChange(e.target.value)} />;
  const numeric = f.type === 'number' || f.type === 'money';
  return <input className="input" inputMode={numeric ? 'decimal' : undefined} aria-label={label} value={vals[0] ?? ''} onChange={(e) => onChange(e.target.value)} />;
}

export function CondRows({ fields, view, onChange, testId = 'cond' }: {
  fields: VField[]; view: Pick<ViewBody, 'conds' | 'logic' | 'custom'>;
  onChange: (next: Pick<ViewBody, 'conds' | 'logic' | 'custom'>) => void; testId?: string;
}) {
  const { conds } = view;
  const put = (i: number, c: Cond) => onChange({ ...view, conds: conds.map((x, j) => (j === i ? c : x)) });
  const remove = (i: number) => {
    const next = conds.filter((_, j) => j !== i);
    onChange({ ...view, conds: next, logic: next.length < 2 && view.logic === 'custom' ? 'all' : view.logic });
  };
  const logic = view.logic === 'custom' && conds.length ? parseLogic(view.custom, conds.length) : null;
  return (
    <div className="sv-conds">
      {conds.map((c, i) => {
        const f = fieldIn(fields, c.f);
        return (
          <div className="sv-crow" key={i} data-testid={`${testId}-row`}>
            <span className="sv-no" aria-hidden="true">{i + 1}</span>
            <select className="input sv-cf" aria-label={`Condition ${i + 1} field`} value={f ? c.f : ''} onChange={(e) => put(i, newCond(fields, e.target.value))}>
              {!f && <option value="">Field removed</option>}
              {fields.map((x) => <option key={x.key} value={x.key}>{fieldName(x)}</option>)}
            </select>
            <select className="input sv-co" aria-label={`Condition ${i + 1} test`} value={c.op} disabled={!f} onChange={(e) => { const op = e.target.value as Op; put(i, { ...c, op, v: valueFor(op) }); }}>
              {opsFor(f).map(([op, words]) => <option key={op} value={op}>{words}</option>)}
            </select>
            <div className="sv-cv"><ValueInput f={f} c={c} n={i + 1} onChange={(v) => put(i, { ...c, v })} /></div>
            <button type="button" className="icon-btn sv-cx" aria-label={`Remove condition ${i + 1}`} onClick={() => remove(i)}><X size={16} /></button>
          </div>
        );
      })}
      {!conds.length && <p className="sv-hint">No conditions: every record you can open shows.</p>}
      <div className="sv-crow-add">
        <button type="button" className="btn" disabled={conds.length >= VIEW_LIMITS.conds || !fields.length} onClick={() => onChange({ ...view, conds: [...conds, newCond(fields)] })} data-testid={`${testId}-add`}>
          <Plus size={15} /> Add condition
        </button>
        {conds.length > 1 && (
          <div className="sv-seg" role="group" aria-label="How conditions combine">
            {(['all', 'any', 'custom'] as const).map((l) => (
              <button key={l} type="button" aria-pressed={view.logic === l} onClick={() => onChange({ ...view, logic: l, custom: l === 'custom' && !view.custom ? conds.map((_, i) => i + 1).join(' AND ') : view.custom })}>
                {l === 'all' ? 'Match all' : l === 'any' ? 'Match any' : 'Custom'}
              </button>
            ))}
          </div>
        )}
      </div>
      {view.logic === 'custom' && conds.length > 1 && (
        <div className="sv-logic">
          <label className="sv-fl" htmlFor={`${testId}-logic`}>Logic <small>numbers are conditions; use AND, OR, NOT and brackets</small></label>
          <input id={`${testId}-logic`} className="input" value={view.custom} placeholder="1 AND (2 OR 3)" onChange={(e) => onChange({ ...view, custom: e.target.value })} />
          <p className={`sv-lmsg ${logic && 'error' in logic ? 'bad' : 'ok'}`} role="status">{logic && 'error' in logic ? logic.error : 'The logic reads.'}</p>
        </div>
      )}
    </div>
  );
}
