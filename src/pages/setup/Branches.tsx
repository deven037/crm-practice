/** Setup › Branches & teams: regions, branches and teams. "Branch" in Users & roles means this. */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Map as MapIcon, Plus, Trash2 } from 'lucide-react';
import type { OrgUnit } from '../../types';
import { useSetup } from './SetupContext';
import { Avatar, CommitInput, Dialog, LevelCell, ScreenHead } from './setupBits';
import { branchTree, newSetupId, plural } from './setupLogic';

export function Branches() {
  const { settings, users, edit } = useSetup();
  const params = useParams();
  const navigate = useNavigate();
  const tree = branchTree(settings.orgUnits);
  const all = tree.flatMap((r) => r.branches);
  const b = all.find((x) => x.id === params.id) ?? all[0];
  const [del, setDel] = useState<OrgUnit | null>(null);
  const active = users.filter((u) => u.active);
  const person = (id?: string | null) => users.find((u) => u.id === id);
  const peopleIn = (id: string) => users.filter((u) => u.branchId === id || u.teamId === id);
  const put = (id: string, patch: Partial<OrgUnit>) => edit((s) => ({ ...s, orgUnits: s.orgUnits.map((u) => (u.id === id ? { ...u, ...patch } : u)) }));
  const uniqueName = (kind: string, base: string) => {
    const names = new Set(settings.orgUnits.filter((u) => u.kind === kind).map((u) => u.name.toLowerCase()));
    let n = base; let k = 2; while (names.has(n.toLowerCase())) n = `${base} ${k++}`;
    return n;
  };
  const addRegion = () => edit((s) => ({ ...s, orgUnits: [...s.orgUnits, { id: newSetupId('region'), kind: 'region', name: uniqueName('region', 'New region'), parentId: null, managerId: null }] }));
  const addBranch = (regionId: string) => {
    const id = newSetupId('branch');
    edit((s) => ({ ...s, orgUnits: [...s.orgUnits, { id, kind: 'branch', name: uniqueName('branch', 'New branch'), parentId: regionId, code: '', city: '', managerId: null }] }));
    navigate(`/setup/branches/${id}`);
  };
  const addTeam = (branchId: string) => edit((s) => ({ ...s, orgUnits: [...s.orgUnits, { id: newSetupId('team'), kind: 'team', name: 'New team', parentId: branchId, managerId: null }] }));
  const remove = (u: OrgUnit) => {
    const gone = new Set([u.id, ...settings.orgUnits.filter((x) => x.parentId === u.id).map((x) => x.id), ...settings.orgUnits.filter((x) => x.parentId && settings.orgUnits.find((p) => p.id === x.parentId)?.parentId === u.id).map((x) => x.id)]);
    edit((s) => ({ ...s, orgUnits: s.orgUnits.filter((x) => !gone.has(x.id)) }));
    if (u.id === b?.id || u.kind === 'region') navigate('/setup/branches');
  };
  const blocked = (u: OrgUnit) => {
    const inside = settings.orgUnits.filter((x) => x.id === u.id || x.parentId === u.id || settings.orgUnits.find((p) => p.id === x.parentId)?.parentId === u.id);
    return users.filter((p) => inside.some((x) => x.id === p.branchId || x.id === p.teamId)).length;
  };
  const userSelect = (value: string | null | undefined, onChange: (v: string | null) => void, label: string, empty: string) => (
    <select aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{empty}</option>{active.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>
  );

  return (
    <>
      <ScreenHead
        eyebrow="People"
        title="Branches & teams"
        text={'The bank\'s regions, branches and teams. "Branch" in Users & roles means this: people see their own branch\'s records.'}
        actions={<>
          <button type="button" className="btn" onClick={addRegion} data-testid="setup-new-region"><Plus size={15} aria-hidden="true" />Region</button>
          <button type="button" className="btn btn-primary" disabled={!tree.length} onClick={() => addBranch(b?.region?.id ?? tree[0].region.id)} data-testid="setup-new-branch"><Plus size={15} aria-hidden="true" />Branch</button>
        </>}
      />
      <div className="brs">
        <nav className="su-card reg" aria-label="Regions and branches">
          {tree.map(({ region, branches }) => (
            <div key={region.id}>
              <div className="reg-h"><MapIcon size={13} aria-hidden="true" />
                <CommitInput label="Region name" className="su-reg-in" value={region.name} check={(v) => (!v.trim() ? 'A name is needed.' : null)} onCommit={(v) => put(region.id, { name: v })} />
                <span>head {person(region.managerId)?.name ?? 'none'}</span>
              </div>
              <div className="su-reg-tools">
                {userSelect(region.managerId, (v) => put(region.id, { managerId: v }), `Head of ${region.name}`, 'No region head')}
                <button type="button" className="link" onClick={() => addBranch(region.id)}>Add branch</button>
                <button type="button" className="link danger" disabled={blocked(region) > 0} title={blocked(region) ? 'People are still in it' : undefined} onClick={() => setDel(region)}>Delete region</button>
              </div>
              {branches.map((x) => (
                <button key={x.id} type="button" className="brow" aria-current={x.id === b?.id} onClick={() => navigate(`/setup/branches/${x.id}`)} data-testid={`setup-branch-${x.id}`}>
                  <span className="code">{x.code || '—'}</span><b>{x.name}</b>
                  <small>{x.managerId ? `Manager ${person(x.managerId)?.name ?? '?'}` : <span style={{ color: 'var(--warn-text)' }}>No manager yet</span>} · {plural(x.teams.length, 'team')}</small>
                  <span className="mono">{peopleIn(x.id).length}</span>
                </button>
              ))}
              {!branches.length && <div className="muted" style={{ fontSize: 12.5, padding: '4px 10px 8px' }}>No branches yet.</div>}
            </div>
          ))}
          {!tree.length && <div className="empty"><b>No regions yet</b>Add a region, then its branches.</div>}
        </nav>
        {b ? (
          <div className="stack">
            <section className="su-card panel">
              <div className="box-h" style={{ flexWrap: 'wrap' }}>
                <CommitInput label="Branch name" className="su-title-in" value={b.name} check={(v) => (!v.trim() ? 'A name is needed.' : null)} onCommit={(v) => put(b.id, { name: v })} />
                <span className="muted" style={{ fontSize: 12.5 }}>{b.region?.name} region</span>
                <button type="button" className="btn btn-ghost danger sq" aria-label="Delete branch" disabled={blocked(b) > 0} title={blocked(b) ? 'Move its people first' : undefined} onClick={() => setDel(b)}><Trash2 size={15} /></button>
              </div>
              <dl className="kv">
                <div><dt>Code</dt><dd><CommitInput label="Branch code" mono value={b.code ?? ''} placeholder="MUM-012"
                  check={(v) => (v.trim() && settings.orgUnits.some((o) => o.id !== b.id && o.kind === 'branch' && o.code === v.trim()) ? 'Another branch has that code.' : null)}
                  onCommit={(v) => put(b.id, { code: v })} /></dd></div>
                <div><dt>City</dt><dd><CommitInput label="City" value={b.city ?? ''} placeholder="City" onCommit={(v) => put(b.id, { city: v })} /></dd></div>
                <div><dt>Manager</dt><dd>{userSelect(b.managerId, (v) => put(b.id, { managerId: v }), 'Branch manager', 'Pick a manager')}{!b.managerId && <span className="muted" style={{ fontSize: 12 }}>until then {person(b.region?.managerId)?.name ?? 'the region head'} approves</span>}</dd></div>
                <div><dt>Region</dt><dd>
                  <select aria-label="Region" value={b.parentId ?? ''} onChange={(e) => put(b.id, { parentId: e.target.value })}>{tree.map((r) => <option key={r.region.id} value={r.region.id}>{r.region.name}</option>)}</select>
                </dd></div>
                <div><dt>People</dt><dd>{peopleIn(b.id).length ? peopleIn(b.id).map((u) => <span key={u.id} title={u.name}><Avatar name={u.name} small /></span>) : <span className="muted">Nobody yet: give people this branch in Users &amp; roles once it is published.</span>}</dd></div>
              </dl>
            </section>
            <section className="su-card panel">
              <div className="sec"><b>Teams</b> in {b.name}</div>
              {b.teams.map((t) => (
                <div className="team" key={t.id}>
                  <span>
                    <CommitInput label="Team name" value={t.name} check={(v) => (!v.trim() ? 'A name is needed.' : null)} onCommit={(v) => put(t.id, { name: v })} />
                    <small>Lead {userSelect(t.managerId, (v) => put(t.id, { managerId: v }), `Lead of ${t.name}`, 'nobody yet')} · {plural(peopleIn(t.id).length, 'person')}</small>
                  </span>
                  <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span className="stack-av">{peopleIn(t.id).slice(0, 4).map((u) => <Avatar key={u.id} name={u.name} small />)}</span>
                    <button type="button" className="btn btn-ghost sq danger" aria-label={`Delete ${t.name}`} disabled={peopleIn(t.id).length > 0} onClick={() => remove(t)}><Trash2 size={14} /></button>
                  </span>
                </div>
              ))}
              <button type="button" className="newrow" style={{ borderRadius: 11, border: '1px dashed var(--border-strong)', marginTop: 8 }} onClick={() => addTeam(b.id)} data-testid="setup-new-team"><Plus size={15} aria-hidden="true" />New team</button>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Assignment rules can send new records to a team, round robin or to whoever is least busy.</div>
            </section>
            <section className="su-card panel">
              <div className="sec"><b>Who sees {b.name}&apos;s records</b></div>
              <div className="scope">
                <div><LevelCell level="all" label="All" disabled /><span>Admins, and anyone with All in Users &amp; roles</span></div>
                <div><LevelCell level="branch" label="Branch" disabled /><span>Everyone in {b.name}</span></div>
                <div><LevelCell level="own" label="Own" disabled /><span>Only the records they own, in any branch</span></div>
              </div>
            </section>
          </div>
        ) : <div className="su-card empty"><b>Pick a branch</b>Or add one to a region.</div>}
      </div>
      {del && (
        <Dialog title={`Delete ${del.name}?`} onClose={() => setDel(null)}
          foot={<><button className="btn btn-ghost" onClick={() => setDel(null)}>Keep it</button><span className="sp" /><button className="btn btn-danger" onClick={() => { const u = del; setDel(null); remove(u); }}>Delete in the draft</button></>}>
          {del.kind === 'region' ? 'Its branches and teams go too.' : 'Its teams go too.'} Rules that send work to those teams must be changed; Review &amp; publish lists them.
        </Dialog>
      )}
    </>
  );
}
