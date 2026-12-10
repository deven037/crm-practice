/** Setup › Picklists & stages: every list of choices, a colour per value, drag to reorder, won/lost, per record type, dependent lists. */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { GripVertical, Plus, Trash2, X } from 'lucide-react';
import type { StatusCodeModule, StatusCodeSet } from '../../types';
import { useSetup } from './SetupContext';
import { CommitInput, Dialog, ScreenHead } from './setupBits';
import { keyFor, moduleName, newSetupId, plural, STAGE_FIELD } from './setupLogic';
import { getAllSync } from '../../data/store';

const COLOURS = ['#2f6fe0', '#0f97a8', '#1f9d63', '#6d4fd6', '#d9467a', '#d33a3a', '#c98a12', '#b8860b', '#0e7c8a', '#8a93a6'];
const LIST_MODULES: StatusCodeModule[] = ['leads', 'deals', 'campaigns', 'activities', 'tickets', 'products', 'quotes', 'accounts', 'tasks'];

/**
 * Notes a rename for publishing (fix batch 3, P7): the live name it started as, the newest name, and
 * whether records move (yes unless the admin says no). Renaming back drops the note.
 */
export function noteRename(renames: StatusCodeSet['renames'], from: string, to: string): StatusCodeSet['renames'] {
  const out = { ...(renames ?? {}) };
  const original = Object.keys(out).find((k) => out[k].to === from) ?? from;
  if (original === to) delete out[original];
  else out[original] = { to, move: out[original]?.move ?? true };
  return Object.keys(out).length ? out : undefined;
}

/** How many records hold a value of a list, from what this browser has loaded. */
export function recordsWith(module: string, field: string, value: string): number {
  try { return getAllSync<Record<string, unknown>>(module).filter((r) => r[field] === value).length; } catch { return 0; }
}

/** Renames a value everywhere a list keeps it by name (colours, meanings, record types, dependency maps). */
function renameValue(sets: StatusCodeSet[], setId: string, from: string, to: string): StatusCodeSet[] {
  const rekey = <T,>(o: Record<string, T> | undefined) => (o && from in o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v])) : o);
  return sets.map((s) => {
    if (s.id === setId) {
      return {
        ...s, renames: noteRename(s.renames, from, to),
        options: s.options.map((o) => (o === from ? to : o)), colors: rekey(s.colors), meanings: rekey(s.meanings), recordTypes: rekey(s.recordTypes),
        dependsOn: s.dependsOn ? { ...s.dependsOn, map: Object.fromEntries(Object.entries(s.dependsOn.map).map(([k, v]) => [k, v.map((x) => (x === from ? to : x))])) } : s.dependsOn,
      };
    }
    // Lists that depend on this one keep this value as a heading.
    if (s.dependsOn?.setId === setId) return { ...s, dependsOn: { ...s.dependsOn, map: rekey(s.dependsOn.map)! } };
    return s;
  });
}

function removeValue(sets: StatusCodeSet[], setId: string, v: string): StatusCodeSet[] {
  const drop = <T,>(o: Record<string, T> | undefined) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== v)) : o);
  return sets.map((s) => {
    if (s.id === setId) {
      return {
        ...s, options: s.options.filter((o) => o !== v), colors: drop(s.colors), meanings: drop(s.meanings), recordTypes: drop(s.recordTypes),
        dependsOn: s.dependsOn ? { ...s.dependsOn, map: Object.fromEntries(Object.entries(s.dependsOn.map).map(([k, xs]) => [k, xs.filter((x) => x !== v)])) } : s.dependsOn,
      };
    }
    if (s.dependsOn?.setId === setId) return { ...s, dependsOn: { ...s.dependsOn, map: drop(s.dependsOn.map)! } };
    return s;
  });
}

export function Picklists() {
  const { settings, edit } = useSetup();
  const params = useParams();
  const navigate = useNavigate();
  const lists = settings.statusCodeSets;
  const list = lists.find((l) => l.id === params.id) ?? lists[0];
  const [palette, setPalette] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [order, setOrder] = useState<string[] | null>(null);
  const [lift, setLift] = useState<number | null>(null);
  const valsRef = useRef<HTMLDivElement>(null);
  const [newVal, setNewVal] = useState('');
  useEffect(() => { setPalette(null); setNewVal(''); }, [list?.id]);

  if (!list) {
    return <><ScreenHead eyebrow="Build · lists" title="Picklists & stages" text="Every list of choices in one place." /><div className="su-card empty"><b>No picklists yet</b></div></>;
  }
  const put = (fn: (s: StatusCodeSet) => StatusCodeSet) => edit((s) => ({ ...s, statusCodeSets: s.statusCodeSets.map((x) => (x.id === list.id ? fn(x) : x)) }));
  const isTicketStatus = list.module === 'tickets' && list.field === 'status';
  const isStage = !isTicketStatus && STAGE_FIELD[list.module as keyof typeof STAGE_FIELD] === list.field;
  const renamed = Object.entries(list.renames ?? {});
  const rts = settings.recordTypes.filter((r) => (r.module as string) === list.module);
  const usedBy = settings.customFieldDefs.filter((f) => f.listId === list.id);
  const parent = list.dependsOn ? lists.find((l) => l.id === list.dependsOn!.setId) : undefined;
  const shown = order ?? list.options;

  /* drag to reorder: pointer events on the handle, window listeners so the row can move under the pointer */
  const startDrag = (i: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    let current = [...list.options];
    let at = i;
    setOrder(current);
    setLift(i);
    const move = (ev: PointerEvent) => {
      const rows = [...(valsRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
      const over = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return ev.clientY >= b.top && ev.clientY <= b.bottom; });
      if (over >= 0 && over !== at) {
        const [it] = current.splice(at, 1);
        current.splice(over, 0, it);
        current = [...current];
        at = over;
        setOrder(current);
        setLift(over);
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setLift(null);
      setOrder(null);
      if (current.join('\u0000') !== list.options.join('\u0000')) put((x) => ({ ...x, options: current }));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const moveBy = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= list.options.length) return;
    const next = [...list.options];
    [next[i], next[j]] = [next[j], next[i]];
    put((x) => ({ ...x, options: next }));
  };

  const addValue = () => {
    const v = newVal.trim();
    if (!v || list.options.some((o) => o.toLowerCase() === v.toLowerCase())) return;
    put((x) => ({ ...x, options: [...x.options, v], colors: x.colors ? { ...x.colors, [v]: COLOURS[x.options.length % COLOURS.length] } : x.colors }));
    setNewVal('');
  };

  return (
    <>
      <ScreenHead
        eyebrow="Build · lists"
        title="Picklists & stages"
        text="Every list of choices in one place: stages, statuses, sources, categories. A list can be shared by several fields, and a list can depend on another."
        actions={<button type="button" className="btn" onClick={() => setMaking(true)} data-testid="setup-new-picklist"><Plus size={15} aria-hidden="true" />New picklist</button>}
      />
      <div className="pk">
        <div className="su-card pk-list" role="list">
          {lists.map((x) => (
            <button key={x.id} type="button" role="listitem" aria-current={x.id === list.id} onClick={() => navigate(`/setup/picklists/${encodeURIComponent(x.id)}`)}>
              <b>{x.name}</b><small>{moduleName(x.module)}{x.dependsOn ? ` · depends on ${lists.find((y) => y.id === x.dependsOn!.setId)?.name ?? '?'}` : ''}</small><span className="mono">{x.options.length}</span>
            </button>
          ))}
        </div>
        <div>
          <div className="su-card">
            <div className="box-h" style={{ padding: '14px 16px 0', flexWrap: 'wrap' }}>
              <CommitInput label="Picklist name" className="su-title-in" value={list.name}
                check={(v) => (!v.trim() ? 'A name is needed.' : lists.some((l) => l.id !== list.id && l.name.toLowerCase() === v.trim().toLowerCase()) ? 'Another picklist has that name.' : null)}
                onCommit={(v) => put((x) => ({ ...x, name: v }))} />
              <span className="mono muted" style={{ fontSize: 11.5 }}>{moduleName(list.module)} · {list.field} · used by {plural(usedBy.length + (list.isSystem ? 1 : 0), 'field')}</span>
              {!list.isSystem && (
                <button type="button" className="btn btn-ghost danger" disabled={usedBy.length > 0} title={usedBy.length ? `Used by ${usedBy.map((f) => f.label).join(', ')}` : undefined} onClick={() => setDeleting(true)}>
                  <Trash2 size={14} aria-hidden="true" />Delete
                </button>
              )}
            </div>
            <div className="vals" ref={valsRef} data-testid="setup-values">
              {shown.map((v, i) => {
                const c = list.colors?.[v];
                const mean = list.meanings?.[v];
                const lim = list.recordTypes?.[v];
                return (
                  <div className={`vrow2${lift === i ? ' lift' : ''}`} key={v} data-row={i}>
                    <span className="grab" role="button" tabIndex={0} aria-label={`Move ${v} (arrow keys)`} onPointerDown={startDrag(i)}
                      onKeyDown={(e) => { if (e.key === 'ArrowUp') { e.preventDefault(); moveBy(i, -1); } if (e.key === 'ArrowDown') { e.preventDefault(); moveBy(i, 1); } }}>
                      <GripVertical size={15} aria-hidden="true" />
                    </span>
                    <span style={{ position: 'relative' }}>
                      <button type="button" className={`swatch${c ? '' : ' none'}`} style={{ ['--c' as string]: c ?? 'transparent' }} aria-label={`Colour of ${v}${c ? '' : ' (none yet)'}`} aria-expanded={palette === i} onClick={() => setPalette(palette === i ? null : i)} />
                      {palette === i && (
                        <div className="palette" role="listbox" aria-label={`Colours for ${v}`}>
                          {COLOURS.map((cc) => <button key={cc} type="button" role="option" aria-selected={c === cc} style={{ ['--c' as string]: cc }} aria-label={cc} onClick={() => { put((x) => ({ ...x, colors: { ...(x.colors ?? {}), [v]: cc } })); setPalette(null); }} />)}
                        </div>
                      )}
                    </span>
                    <CommitInput label={`Value ${i + 1}`} value={v} disabled={list.locked?.includes(v)} title={list.locked?.includes(v) ? "The CRM's own steps use this value, so its name stays. You can change its colour." : undefined}
                      check={(t) => (!t.trim() ? 'A value cannot be empty.' : list.options.some((o) => o !== v && o.toLowerCase() === t.trim().toLowerCase()) ? 'That value is already in the list.' : null)}
                      onCommit={(t) => edit((s) => ({ ...s, statusCodeSets: renameValue(s.statusCodeSets, list.id, v, t) }))} />
                    <span className="rt su-rtsw">
                      {rts.map((r) => {
                        const on = !lim || lim.includes(r.id);
                        return (
                          <button key={r.id} type="button" className={on ? 'on' : ''} aria-pressed={on} title={`${v} on ${r.name}`} aria-label={`${v} on ${r.name}`}
                            onClick={() => put((x) => {
                              const all = rts.map((t) => t.id);
                              const cur = x.recordTypes?.[v] ?? all;
                              const next = cur.includes(r.id) ? cur.filter((y) => y !== r.id) : [...cur, r.id];
                              const map = { ...(x.recordTypes ?? {}) };
                              if (next.length === all.length) delete map[v]; else map[v] = next;
                              return { ...x, recordTypes: map };
                            })}>{r.code.slice(0, 2)}</button>
                        );
                      })}
                    </span>
                    {isTicketStatus ? (
                      <button type="button" className={`meaning ${mean === 'closed' ? 'won' : ''}`} title="Whether this status closes the ticket" disabled={list.locked?.includes(v)} onClick={() => put((x) => {
                        const m = { ...(x.meanings ?? {}) };
                        if (mean === 'closed') delete m[v]; else m[v] = 'closed';
                        return { ...x, meanings: m };
                      })}>{mean === 'closed' ? 'Closes' : 'Open'}</button>
                    ) : isStage ? (
                      <button type="button" className={`meaning ${mean ?? ''}`} title="Open, Won or Lost" onClick={() => put((x) => {
                        const m = { ...(x.meanings ?? {}) };
                        const nextM = !mean ? 'won' : mean === 'won' ? 'lost' : undefined;
                        if (nextM) m[v] = nextM; else delete m[v];
                        return { ...x, meanings: m };
                      })}>{mean === 'won' ? 'Won' : mean === 'lost' ? 'Lost' : 'Open'}</button>
                    ) : <span />}
                    <button type="button" className="btn btn-ghost sq su-x" aria-label={`Remove ${v}`} disabled={list.options.length <= 1 || list.locked?.includes(v)} title={list.locked?.includes(v) ? "The CRM's own steps use this value." : undefined} onClick={() => edit((s) => ({ ...s, statusCodeSets: removeValue(s.statusCodeSets, list.id, v) }))}><X size={14} /></button>
                  </div>
                );
              })}
              <div className="su-addval">
                <input aria-label="New value" placeholder="Add a value" value={newVal} onChange={(e) => setNewVal(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addValue()} data-testid="setup-new-value" />
                <button type="button" className="btn" onClick={addValue} disabled={!newVal.trim()}><Plus size={14} aria-hidden="true" />Add</button>
              </div>
            </div>
            <div className="muted" style={{ fontSize: 12.5, padding: '0 16px 14px' }}>
              Drag to reorder (or use the arrow keys on the handle). {rts.length ? 'The small codes switch a value on or off per record type. ' : ''}{isStage ? 'Won and Lost close the record. ' : ''}{isTicketStatus ? 'Statuses marked Closes stop the SLA clock, like Resolved. ' : ''}{list.locked?.length ? 'Greyed names are used by the CRM\'s own steps. ' : ''}Renaming a value offers to move the records that have it.
            </div>
            {renamed.length > 0 && (
              <div className="su-renames" data-testid="setup-renames">
                {renamed.map(([from, r]) => {
                  const n = recordsWith(list.module, list.field, from);
                  return (
                    <label key={from} className="su-rename">
                      <input type="checkbox" checked={r.move} onChange={(e) => put((x) => ({ ...x, renames: { ...(x.renames ?? {}), [from]: { ...r, move: e.target.checked } } }))} />
                      <span><b>{from}</b> → <b>{r.to}</b>: move {n ? plural(n, moduleName(list.module).toLowerCase().replace(/s$/, '')) : 'the records'} that {n === 1 ? 'has' : 'have'} {from} to {r.to} when Setup is published.{!r.move && ' They keep the old name, which is no longer in the list.'}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
          <Dependent list={list} parent={parent} />
        </div>
      </div>
      {making && <NewPicklist onClose={() => setMaking(false)} />}
      {deleting && (
        <Dialog title={`Delete ${list.name}?`} onClose={() => setDeleting(false)}
          foot={<><button className="btn btn-ghost" onClick={() => setDeleting(false)}>Keep it</button><span className="sp" /><button className="btn btn-danger" onClick={() => {
            const id = list.id; setDeleting(false);
            edit((s) => ({ ...s, statusCodeSets: s.statusCodeSets.filter((x) => x.id !== id).map((x) => (x.dependsOn?.setId === id ? { ...x, dependsOn: null } : x)) }));
            navigate('/setup/picklists');
          }}>Delete in the draft</button></>}>
          Lists that depend on it stop depending on anything. This goes live when you publish.
        </Dialog>
      )}
    </>
  );
}

function Dependent({ list, parent }: { list: StatusCodeSet; parent?: StatusCodeSet }) {
  const { settings, edit } = useSetup();
  const put = (fn: (s: StatusCodeSet) => StatusCodeSet) => edit((s) => ({ ...s, statusCodeSets: s.statusCodeSets.map((x) => (x.id === list.id ? fn(x) : x)) }));
  const candidates = settings.statusCodeSets.filter((l) => l.id !== list.id && l.dependsOn?.setId !== list.id);
  return (
    <div className="su-card" style={{ marginTop: 14 }}>
      <div className="box-h" style={{ padding: '14px 16px 0', flexWrap: 'wrap' }}>
        <h3 style={{ fontSize: 15 }}>{parent ? `Which ${list.name.toLowerCase()} goes with which ${parent.name.toLowerCase()}` : 'Depends on another list'}</h3>
        <select aria-label="Depends on" value={parent?.id ?? ''} onChange={(e) => put((x) => ({ ...x, dependsOn: e.target.value ? { setId: e.target.value, map: {} } : null }))} data-testid="setup-depends-on">
          <option value="">Does not depend on a list</option>
          {candidates.map((c) => <option key={c.id} value={c.id}>Depends on {c.name}</option>)}
        </select>
      </div>
      {parent ? (
        <div className="matrix">
          <table>
            <thead><tr><th />{list.options.map((v) => <th key={v} scope="col">{v}</th>)}</tr></thead>
            <tbody>
              {parent.options.map((p) => (
                <tr key={p}>
                  <th scope="row">{p}</th>
                  {list.options.map((v) => {
                    const on = (list.dependsOn?.map[p] ?? []).includes(v);
                    return (
                      <td key={v}>
                        <button type="button" className="mx" role="checkbox" aria-checked={on} aria-label={`${p}: ${v}`}
                          onClick={() => put((x) => {
                            const cur = x.dependsOn!.map[p] ?? [];
                            return { ...x, dependsOn: { ...x.dependsOn!, map: { ...x.dependsOn!.map, [p]: on ? cur.filter((y) => y !== v) : [...cur, v] } } };
                          })}>✓</button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>A {parent.name.toLowerCase()} with no ticks offers every {list.name.toLowerCase()} value.</div>
        </div>
      ) : <div className="muted" style={{ fontSize: 12.5, padding: '8px 16px 14px' }}>For example Sub-product depends on Product: pick Product here, then tick which sub-products go with each product.</div>}
    </div>
  );
}

function NewPicklist({ onClose }: { onClose: () => void }) {
  const { settings, edit } = useSetup();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [module, setModule] = useState<StatusCodeModule>('deals');
  const taken = settings.statusCodeSets.some((l) => l.name.toLowerCase() === name.trim().toLowerCase());
  const ok = name.trim() && !taken;
  const make = () => {
    if (!ok) return;
    const id = newSetupId('list');
    const field = keyFor(name, settings.statusCodeSets.filter((l) => l.module === module).map((l) => l.field));
    edit((s) => ({ ...s, statusCodeSets: [...s.statusCodeSets, { id, module, field, name: name.trim(), options: ['First value'], isSystem: false, colors: { 'First value': COLOURS[0] } }] }));
    onClose();
    navigate(`/setup/picklists/${encodeURIComponent(id)}`);
  };
  return (
    <Dialog title="New picklist" onClose={onClose}
      foot={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><span className="sp" /><button className="btn btn-primary" disabled={!ok} onClick={make} data-testid="setup-picklist-create">Create</button></>}>
      <div className="f"><label htmlFor="pkname">Name</label><input id="pkname" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && make()} placeholder="For example Loan sub-product" /></div>
      {taken && <div className="err">Another picklist has that name.</div>}
      <div className="f" style={{ marginTop: 10 }}><label htmlFor="pkmod">Module</label>
        <select id="pkmod" value={module} onChange={(e) => setModule(e.target.value as StatusCodeModule)}>{LIST_MODULES.map((m) => <option key={m} value={m}>{moduleName(m)}</option>)}</select>
      </div>
      <p style={{ marginTop: 10 }}>Fields of the kind Picklist can then use it in Modules &amp; fields.</p>
    </Dialog>
  );
}
