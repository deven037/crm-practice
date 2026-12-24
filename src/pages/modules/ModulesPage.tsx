/**
 * Setup › Modules (design/v3/modules.html): everything in the side menu, by group. Rename or move a module,
 * hide what the bank does not use, and make or delete modules of the bank's own. Every change goes to the
 * Setup draft: staff see nothing until it is published.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { type ModuleDef, MODULE_GROUPS, type ModuleGroup, NEVER_HIDDEN, OWN_LIMITS, allModuleDefs } from '../../ownModule';
import { moduleOf } from '../../modules';
import { useSetup } from '../setup/SetupContext';
import { Dialog, ScreenHead } from '../setup/setupBits';
import { moduleIcon, ownIcon } from '../setup/moduleIcons';
import { moduleName, plural } from '../setup/setupLogic';
import { canAddModule, lowFirst, moveModule, nameProblem, ownCount, pointedAtBy, putModule, renameModule, titled, withoutModule } from './builderLogic';

export function Crest({ def, big }: { def: { id: string; own: boolean; icon?: string; color?: string }; big?: boolean }) {
  const Icon = def.own ? ownIcon(def.icon ?? 'box') : moduleIcon(def.id);
  return <span className={`mo-ic${big ? ' big' : ''}`} style={{ ['--c' as string]: def.color ?? moduleOf(def.id)?.color ?? '#5a6272' }} aria-hidden="true"><Icon size={big ? 24 : 20} /></span>;
}

export function ModulesPage() {
  const { settings, state, edit } = useSetup();
  const navigate = useNavigate();
  const [rename, setRename] = useState<ModuleDef | null>(null);
  const [del, setDel] = useState<ModuleDef | null>(null);
  const defs = settings.modules ?? [];
  const facts = state?.facts;
  const set = (next: ModuleDef[]) => edit((s) => ({ ...s, modules: next }));

  return (
    <div className="mo" data-testid="setup-modules">
      <ScreenHead
        eyebrow="Build" title="Modules"
        text="Everything in the side menu. Rename it, move it, hide what your bank does not use, or add a module of your own."
        actions={<button type="button" className="btn btn-primary" disabled={!canAddModule(defs)} title={canAddModule(defs) ? undefined : `A bank can have up to ${OWN_LIMITS.modules} modules of its own`} onClick={() => navigate('/setup/modules/new')} data-testid="modules-new"><Plus size={16} aria-hidden="true" />New module</button>}
      />
      {MODULE_GROUPS.map((group) => {
        const list = allModuleDefs(defs).filter((d) => d.group === group);
        return (
          <section className="mo-group" key={group} aria-label={group}>
            <h3>{group}</h3>
            <div className="su-card">
              {!list.length && <div className="empty">Nothing in this group. The side menu leaves it out.</div>}
              {list.map((d, i) => {
                const keep = NEVER_HIDDEN.includes(d.id);
                const records = facts?.records[d.id] ?? 0;
                return (
                  <div className={`mo-row${d.hidden ? ' off' : ''}`} key={d.id} data-testid={`module-row-${d.id}`}>
                    <Crest def={d} />
                    <div className="mo-name"><b>{d.name}</b><small>One record: {lowFirst(d.one)}{d.hidden ? '. Hidden from the side menu' : ''}</small></div>
                    <small className="mo-facts">
                      {d.own && <>{plural(settings.customFieldDefs.filter((f) => (f.module as string) === d.id).length, 'field')}, {plural(records, 'record')}{facts && !facts.published.includes(d.id) && <><br />Not published yet</>}</>}
                    </small>
                    <div className="mo-acts">
                      <button type="button" className="btn btn-ghost sq" disabled={!i} aria-label={`Move ${d.name} up`} title="Move up" onClick={() => set(moveModule(defs, d.id, -1))}><ChevronUp size={17} /></button>
                      <button type="button" className="btn btn-ghost sq" disabled={i === list.length - 1} aria-label={`Move ${d.name} down`} title="Move down" onClick={() => set(moveModule(defs, d.id, 1))}><ChevronDown size={17} /></button>
                      <button type="button" className="btn btn-ghost sq" disabled={keep} title={keep ? 'Other modules depend on this one' : d.hidden ? 'Show' : 'Hide'} aria-label={`${d.hidden ? 'Show' : 'Hide'} ${d.name}`} aria-pressed={d.hidden} onClick={() => set(putModule(defs, { ...d, hidden: !d.hidden }))} data-testid={`module-hide-${d.id}`}>{d.hidden ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                      <button type="button" className="btn btn-ghost sq" title={d.own ? 'Edit' : 'Rename or move'} aria-label={`${d.own ? 'Edit' : 'Rename'} ${d.name}`} onClick={() => (d.own ? navigate(`/setup/modules/${d.id}`) : setRename(d))} data-testid={`module-edit-${d.id}`}><Pencil size={16} /></button>
                      {d.own && <button type="button" className="btn btn-ghost sq" title="Delete" aria-label={`Delete ${d.name}`} onClick={() => setDel(d)} data-testid={`module-delete-${d.id}`}><Trash2 size={16} /></button>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
      <p className="mo-hint">{ownCount(defs)} of {OWN_LIMITS.modules} modules of your own used. Fields, page layouts, rules and cards of every module stay where they are in Setup.</p>
      {rename && <Rename def={rename} onClose={() => setRename(null)} />}
      {del && <Delete def={del} records={facts?.records[del.id] ?? 0} onClose={() => setDel(null)} onDelete={() => { edit((s) => withoutModule(s, del.id)); setDel(null); }} />}
    </div>
  );
}

function Rename({ def, onClose }: { def: ModuleDef; onClose: () => void }) {
  const { settings, edit } = useSetup();
  const defs = settings.modules ?? [];
  const [one, setOne] = useState(titled(def.one));
  const [name, setName] = useState(def.name);
  const [group, setGroup] = useState<ModuleGroup>(def.group);
  const problem = nameProblem(defs, def.id, one, name);
  const save = () => { if (problem) return; edit((s) => ({ ...s, modules: renameModule(s.modules ?? [], def.id, { one: lowFirst(one.trim()), name: name.trim(), group }) })); onClose(); };
  return (
    <Dialog title={`Rename ${def.name}`} onClose={onClose} testId="module-rename"
      foot={<><button type="button" className="btn" onClick={onClose}>Cancel</button><span className="sp" /><button type="button" className="btn btn-primary" disabled={!!problem} onClick={save} data-testid="module-rename-save">Save as draft</button></>}>
      <p style={{ marginTop: 0 }}>The new name shows in menus, buttons, forms and reports. Links people saved keep working.</p>
      <div className="mo-g2">
        <div className="f"><label htmlFor="mr-one">One record</label><input id="mr-one" maxLength={40} value={one} onChange={(e) => setOne(e.target.value)} /></div>
        <div className="f"><label htmlFor="mr-many">Many records</label><input id="mr-many" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></div>
      </div>
      <div className="f"><label htmlFor="mr-group">Side menu group</label><select id="mr-group" value={group} onChange={(e) => setGroup(e.target.value as ModuleGroup)}>{MODULE_GROUPS.map((g) => <option key={g}>{g}</option>)}</select></div>
      {problem && <span className="err" role="alert">{problem}</span>}
    </Dialog>
  );
}

function Delete({ def, records, onClose, onDelete }: { def: ModuleDef; records: number; onClose: () => void; onDelete: () => void }) {
  const { settings, state } = useSetup();
  const [typed, setTyped] = useState('');
  const users = pointedAtBy(settings, def.id);
  const published = state?.facts.published.includes(def.id);
  if (users.length) {
    return (
      <Dialog title={`${def.name} is linked from other modules`} onClose={onClose} foot={<><span className="sp" /><button type="button" className="btn btn-primary" onClick={onClose}>OK</button></>}>
        Delete these fields first, or hide the module instead: {users.map((f) => `${f.label} in ${moduleName(f.module)}`).join(', ')}.
      </Dialog>
    );
  }
  return (
    <Dialog title={`Delete ${def.name}?`} onClose={onClose} testId="module-delete"
      foot={<><button type="button" className="btn" onClick={onClose}>Keep it</button><span className="sp" /><button type="button" className="btn btn-danger" disabled={typed.trim() !== def.name} onClick={onDelete} data-testid="module-delete-confirm">Delete module</button></>}>
      <p style={{ marginTop: 0 }}>{published
        ? <>{records ? `Its ${plural(records, 'record')} ${records === 1 ? 'goes' : 'go'} with it. ` : ''}Once you publish, it stays in the Recycle bin for 30 days. To keep the records out of sight instead, hide the module.</>
        : 'It was never published, so it goes from the draft for good.'}</p>
      <div className="f"><label htmlFor="md-name">Type {def.name} to confirm</label><input id="md-name" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} /></div>
    </Dialog>
  );
}
