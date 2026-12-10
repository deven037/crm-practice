/** Setup › Users & roles: what each role may do in every module (None / Own / Branch / All), sensitive fields, and the people. */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Copy, Plus, Trash2 } from 'lucide-react';
import type { FieldAccess, Role, RoleDef, ScopeAction, User } from '../../types';
import { useToast } from '../../components/Toast';
import { useSetup } from './SetupContext';
import { Avatar, CommitInput, Dialog, LevelCell, ScreenHead } from './setupBits';
import { ACTIONS, cappedBy, defaultAccess, readOnlyRole, cellLocked, MATRIX_ROWS, MODULES, moduleName, newSetupId, nextLevel, plural, rawScopesOf, roleOfUser, scopesOf, maskPreview } from './setupLogic';
import { createUser, inviteLink, inviteUser, placeUser, toggleUser } from './setupApi';
import { SwitchOffDialog } from './SwitchOffDialog';

const ACT_NAME: Record<ScopeAction, string> = { view: 'View', create: 'Create', edit: 'Edit', delete: 'Delete', export: 'Export' };
const ACCESS: { v: FieldAccess; name: string }[] = [{ v: 'edit', name: 'Edit' }, { v: 'read', name: 'Read' }, { v: 'masked', name: 'Masked' }, { v: 'hidden', name: 'Hidden' }];
const TIER_NAME: Record<Role, string> = { admin: 'Admin (everything, Setup too)', rep: 'Works with records', viewer: 'Looks only' };

export function Access() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') === 'people' ? 'people' : 'roles';
  const { settings, users } = useSetup();
  const setTab = (t: string) => { sp.set('tab', t); setSp(sp, { replace: true }); };
  return (
    <>
      <ScreenHead eyebrow="People" title="Users & roles" text="Who works in the CRM, and what each role may do in every module, down to single fields." />
      <div className="ltabs" role="tablist" style={{ padding: 0, marginBottom: 12 }}>
        <button type="button" role="tab" aria-selected={tab === 'roles'} onClick={() => setTab('roles')}>Roles · {settings.roleDefs.length}</button>
        <button type="button" role="tab" aria-selected={tab === 'people'} onClick={() => setTab('people')}>People · {users.length}</button>
      </div>
      {tab === 'people' ? <People /> : <Roles />}
    </>
  );
}

/* ---------- roles ---------- */

function Roles() {
  const { settings, users, edit } = useSetup();
  const [sp, setSp] = useSearchParams();
  const role = settings.roleDefs.find((r) => r.id === sp.get('role')) ?? settings.roleDefs.find((r) => !r.isSystem) ?? settings.roleDefs[0];
  const [making, setMaking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  if (!role) return null;
  const pick = (id: string) => { sp.set('role', id); setSp(sp, { replace: true }); };
  const put = (fn: (r: RoleDef) => RoleDef) => edit((s) => ({ ...s, roleDefs: s.roleDefs.map((x) => (x.id === role.id ? fn(x) : x)) }));
  const people = (id: string) => users.filter((u) => roleOfUser(u, settings.roleDefs)?.id === id).length;
  const step = (module: string, a: ScopeAction) => {
    put((r) => {
      const cur = rawScopesOf(r, module);
      const all = Object.fromEntries(MATRIX_ROWS.map((m) => [m.key, { ...rawScopesOf(r, m.key), ...(r.scopes?.[m.key] ?? {}) }]));
      all[module] = { ...cur, [a]: nextLevel(cur[a]) };
      return { ...r, scopes: all };
    });
    setFlash(`${module}-${a}`);
    setTimeout(() => setFlash(null), 450);
  };
  // Fields limited for some role, plus any with a value people might want to hide.
  const sensitive = settings.customFieldDefs.filter((f) => f.access && Object.keys(f.access).length);
  const others = settings.customFieldDefs.filter((f) => !sensitive.includes(f));

  return (
    <>
      <div className="roles" role="group" aria-label="Role">
        {settings.roleDefs.map((r) => (
          <button key={r.id} type="button" aria-pressed={r.id === role.id} onClick={() => pick(r.id)} data-testid={`setup-role-${r.id}`}>
            <Avatar name={r.name} />{r.name}<small>{people(r.id)}</small>
          </button>
        ))}
        <button type="button" className="fchip" style={{ height: 38 }} onClick={() => setMaking(true)} data-testid="setup-new-role"><Plus size={14} aria-hidden="true" />New role</button>
      </div>
      <section className="su-card panel" style={{ marginBottom: 14 }}>
        <div className="su-role-h">
          {role.isSystem ? <b style={{ fontSize: 16 }}>{role.name}</b> : (
            <CommitInput label="Role name" className="su-title-in" value={role.name}
              check={(v) => (!v.trim() ? 'A role needs a name.' : settings.roleDefs.some((x) => x.id !== role.id && x.name.toLowerCase() === v.trim().toLowerCase()) ? 'Another role has that name.' : null)}
              onCommit={(v) => put((r) => ({ ...r, name: v }))} />
          )}
          <span className="muted" style={{ fontSize: 12.5 }}>Signs in as</span>
          <select aria-label="Sign-in tier" value={role.baseRole ?? 'rep'} disabled={role.isSystem} onChange={(e) => put((r) => ({ ...r, baseRole: e.target.value as Role }))}>
            {(['admin', 'rep', 'viewer'] as Role[]).map((t) => <option key={t} value={t}>{TIER_NAME[t]}</option>)}
          </select>
          {!role.isSystem && <button type="button" className="btn btn-ghost danger" disabled={people(role.id) > 0} title={people(role.id) ? 'Give its people another role first' : undefined} onClick={() => setDeleting(true)}><Trash2 size={14} aria-hidden="true" />Delete role</button>}
        </div>
        {!role.isSystem && <CommitInput label="What the role is for" value={role.description} placeholder="What the role is for" onCommit={(v) => put((r) => ({ ...r, description: v }))} />}
      </section>
      <section className="su-card" style={{ overflowX: 'auto' }}>
        <table className="perm" data-testid="setup-perm">
          <thead><tr><th>{role.name} can</th>{ACTIONS.map((a) => <th key={a}>{ACT_NAME[a]}</th>)}</tr></thead>
          <tbody>
            {MATRIX_ROWS.map((m) => {
              const sc = scopesOf(role, m.key);
              return (
                <tr key={m.key}>
                  <td style={{ fontWeight: 550 }}>{m.name}{m.note && <small className="muted su-perm-note">{m.note}</small>}</td>
                  {ACTIONS.map((a) => {
                    const capped = cappedBy(role, m.key, a);
                    return (
                      <td key={a} title={capped ?? undefined} className={capped ? 'su-capped' : undefined}>
                        <span className={flash === `${m.key}-${a}` ? 'su-flash' : ''}>
                          <LevelCell level={sc[a]} label={`${m.name} ${ACT_NAME[a]}`} disabled={cellLocked(role, a)} onClick={() => step(m.key, a)} testId={`setup-perm-${m.key}-${a}`} />
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="muted" style={{ fontSize: 12.5, padding: '10px 14px' }}>
          {role.baseRole === 'admin' || role.id === 'role-admin' ? 'Admins can do everything. ' : 'Click a cell to step it: None → Own → Branch → All. Own = records they own; Branch = records of anyone in their branch. '}
          Greyed cells are not possible for how the role signs in.
        </div>
      </section>
      <section className="su-card panel" style={{ marginTop: 14 }}>
        <div className="sec"><b>Sensitive fields</b> for {role.name}</div>
        <div className="vis">
          {sensitive.map((f) => {
            const set = f.access?.[role.id];
            const cur: FieldAccess = set === 'edit' && readOnlyRole(role) ? 'read' : set ?? defaultAccess(role, false);
            return (
              <div className="vis-row" key={f.id}>
                <span>{f.label} <span className="muted" style={{ fontSize: 12 }}>· {moduleName(f.module)}{cur === 'masked' ? <> · shows <span className="mono">{maskPreview('AAKPK4471M')}</span></> : null}</span></span>
                <div className="vseg" role="radiogroup" aria-label={`${f.label} for ${role.name}`}>
                  {ACCESS.map((a) => (
                    <button key={a.v} type="button" role="radio" aria-checked={cur === a.v} aria-pressed={cur === a.v} data-v={a.name} disabled={a.v === 'edit' && readOnlyRole(role)}
                      onClick={() => edit((s) => ({ ...s, customFieldDefs: s.customFieldDefs.map((x) => (x.id === f.id ? { ...x, access: { ...(x.access ?? {}), [role.id]: a.v } } : x)) }))}>{a.name}</button>
                  ))}
                </div>
              </div>
            );
          })}
          {!sensitive.length && <div className="muted" style={{ fontSize: 12.5 }}>No field is limited yet. Pick one, such as a PAN number, to mask or hide it for some roles.</div>}
          {others.length > 0 && (
            <div className="su-addval">
              <select aria-label="Limit another field" value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">Limit another field…</option>
                {others.map((f) => <option key={f.id} value={f.id}>{moduleName(f.module)} › {f.label}</option>)}
              </select>
              <button type="button" className="btn" disabled={!adding} onClick={() => { edit((s) => ({ ...s, customFieldDefs: s.customFieldDefs.map((x) => (x.id === adding ? { ...x, access: { ...(x.access ?? {}), [role.id]: 'read' } } : x)) })); setAdding(''); }}>Limit it</button>
            </div>
          )}
        </div>
      </section>
      {making && <NewRole onClose={() => setMaking(false)} onMade={pick} />}
      {deleting && (
        <Dialog title={`Delete ${role.name}?`} onClose={() => setDeleting(false)}
          foot={<><button className="btn btn-ghost" onClick={() => setDeleting(false)}>Keep it</button><span className="sp" /><button className="btn btn-danger" onClick={() => {
            const id = role.id; setDeleting(false);
            edit((s) => ({
              ...s, roleDefs: s.roleDefs.filter((x) => x.id !== id),
              customFieldDefs: s.customFieldDefs.map((f) => (f.access && id in f.access ? { ...f, access: Object.fromEntries(Object.entries(f.access).filter(([k]) => k !== id)) } : f)),
            }));
            pick('role-admin');
          }}>Delete in the draft</button></>}>
          Rules that name this role must be changed too; Review &amp; publish lists them.
        </Dialog>
      )}
    </>
  );
}

function NewRole({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const { settings, edit } = useSetup();
  const [name, setName] = useState('');
  const [from, setFrom] = useState(settings.roleDefs.find((r) => r.id === 'role-rep')?.id ?? settings.roleDefs[0]?.id ?? '');
  const taken = settings.roleDefs.some((r) => r.name.toLowerCase() === name.trim().toLowerCase());
  const make = () => {
    if (!name.trim() || taken) return;
    const base = settings.roleDefs.find((r) => r.id === from);
    const id = newSetupId('role');
    const scopes = Object.fromEntries(MATRIX_ROWS.map((m) => [m.key, base ? rawScopesOf(base, m.key) : rawScopesOf({ id, name, description: '', isSystem: false, baseRole: 'rep' }, m.key)]));
    edit((s) => ({ ...s, roleDefs: [...s.roleDefs, { id, name: name.trim(), description: '', isSystem: false, baseRole: base?.baseRole ?? (base?.id === 'role-viewer' ? 'viewer' : base?.id === 'role-admin' ? 'admin' : 'rep'), scopes }] }));
    onClose();
    onMade(id);
  };
  return (
    <Dialog title="New role" onClose={onClose} foot={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><span className="sp" /><button className="btn btn-primary" disabled={!name.trim() || taken} onClick={make} data-testid="setup-role-create">Create</button></>}>
      <div className="f"><label htmlFor="rname">Name</label><input id="rname" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && make()} placeholder="For example Relationship manager" /></div>
      {taken && <div className="err">Another role has that name.</div>}
      <div className="f" style={{ marginTop: 10 }}><label htmlFor="rfrom">Starts as a copy of</label>
        <select id="rfrom" value={from} onChange={(e) => setFrom(e.target.value)}>{settings.roleDefs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
      </div>
      <p style={{ marginTop: 10 }}>People can be given the role once Setup is published.</p>
    </Dialog>
  );
}

/* ---------- people ---------- */

function People() {
  const { users, refreshUsers, settings, state } = useSetup();
  const { push } = useToast();
  const [inviting, setInviting] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', roleId: 'role-rep', branchId: '' });
  const [link, setLink] = useState<{ name: string; link: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [switching, setSwitching] = useState<User | null>(null);
  const live = state?.live ?? settings;
  // Placement uses what is published: a role or branch still in the draft cannot be given yet.
  const roles = live.roleDefs;
  const branches = live.orgUnits.filter((u) => u.kind === 'branch');
  const teams = live.orgUnits.filter((u) => u.kind === 'team');
  const unit = (id?: string | null) => live.orgUnits.find((u) => u.id === id);
  const sorted = useMemo(() => [...users].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)), [users]);

  const place = async (u: User, patch: Partial<{ roleId: string; branchId: string | null; teamId: string | null }>) => {
    const body = { roleId: u.roleId ?? `role-${u.role}`, branchId: u.branchId ?? null, teamId: u.teamId ?? null, ...patch };
    if ('branchId' in patch && body.teamId && unit(body.teamId)?.parentId !== body.branchId) body.teamId = null;
    try { await placeUser(u.id, body); await refreshUsers(); push('success', `${u.name} updated.`); } catch (e) { push('error', e instanceof Error ? e.message : 'Could not change that.'); }
  };
  const invite = async () => {
    if (!form.name.trim() || !/^\S+@\S+\.\S+$/.test(form.email)) return;
    setBusy(true);
    try {
      const role = roles.find((r) => r.id === form.roleId);
      const made = await createUser({ name: form.name.trim(), email: form.email.trim(), role: role?.baseRole ?? 'rep' });
      await placeUser(made.id, { roleId: form.roleId, branchId: form.branchId || null, teamId: null }).catch(() => undefined);
      let token = made.inviteToken;
      if (!token) token = (await inviteUser(made.id).catch(() => null))?.inviteToken;
      await refreshUsers();
      setInviting(false);
      setForm({ name: '', email: '', roleId: 'role-rep', branchId: '' });
      if (token) setLink({ name: made.name, link: inviteLink(token) });
      else push('success', `${made.name} added.`);
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'Could not invite them.');
    } finally { setBusy(false); }
  };
  const newLink = async (u: User) => {
    try { const r = await inviteUser(u.id); setLink({ name: u.name, link: inviteLink(r.inviteToken) }); } catch (e) { push('error', e instanceof Error ? e.message : 'Could not make a link.'); }
  };

  return (
    <section className="su-card">
      <div className="box-h" style={{ padding: '12px 14px', margin: 0, borderBottom: '1px solid var(--border)' }}>
        <h3 style={{ fontSize: 15 }}>{plural(users.length, 'person')}</h3>
        <button type="button" className="btn btn-primary" onClick={() => setInviting(!inviting)} data-testid="setup-invite"><Plus size={15} aria-hidden="true" />Invite people</button>
      </div>
      {inviting && (
        <div className="invite su-invite">
          <input aria-label="Name" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
          <input aria-label="Email" placeholder="name@yourbank.in" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <select aria-label="Role" value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          <select aria-label="Branch" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}><option value="">No branch</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          <button type="button" className="btn btn-primary" disabled={busy || !form.name.trim() || !/^\S+@\S+\.\S+$/.test(form.email)} onClick={() => void invite()} data-testid="setup-invite-send">{busy ? 'Adding…' : 'Send invite link'}</button>
        </div>
      )}
      <div className="ulist" data-testid="setup-people">
        {sorted.map((u) => {
          const role = roleOfUser(u, roles);
          return (
            <div className="urow su-urow" key={u.id}>
              <Avatar name={u.name} small />
              <span><b style={{ fontWeight: 600 }}>{u.name}</b><small>{u.email}</small></span>
              <span className="su-place">
                <select aria-label={`Role of ${u.name}`} value={role?.id ?? ''} onChange={(e) => void place(u, { roleId: e.target.value })}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
                <select aria-label={`Branch of ${u.name}`} value={u.branchId ?? ''} onChange={(e) => void place(u, { branchId: e.target.value || null })}><option value="">No branch</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
                <select aria-label={`Team of ${u.name}`} value={u.teamId ?? ''} onChange={(e) => void place(u, { teamId: e.target.value || null })}>
                  <option value="">No team</option>{teams.filter((t) => !u.branchId || t.parentId === u.branchId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </span>
              <span className={`st ${!u.active ? 'off' : u.invitePending ? 'inv' : 'on'}`}>{!u.active ? 'Switched off' : u.invitePending ? 'Invited' : 'Active'}</span>
              <span className="su-uacts">
                {u.active && <button type="button" className="link" onClick={() => void newLink(u)}>New link</button>}
                <button type="button" className="link" data-testid={`switch-${u.active ? 'off' : 'on'}-${u.id}`} onClick={() => (u.active ? setSwitching(u) : toggleUser(u.id).then(refreshUsers).catch((e) => push('error', e instanceof Error ? e.message : 'Could not change that.')))}>{u.active ? 'Switch off' : 'Switch on'}</button>
              </span>
            </div>
          );
        })}
      </div>
      {switching && (
        <SwitchOffDialog
          user={switching}
          people={users}
          onClose={() => setSwitching(null)}
          onDone={(message) => { setSwitching(null); push('success', message); void refreshUsers(); }}
        />
      )}
      {link && (
        <Dialog title={`Sign-in link for ${link.name}`} onClose={() => setLink(null)} foot={<><span className="sp" /><button className="btn btn-primary" onClick={() => setLink(null)}>Done</button></>}>
          Send this link to {link.name}. It lets them choose their own password and works once, for 7 days.
          <div className="su-addval" style={{ marginTop: 10 }}>
            <input readOnly aria-label="Sign-in link" value={link.link} onFocus={(e) => e.target.select()} data-testid="setup-invite-link" />
            <button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(link.link).then(() => push('success', 'Link copied.'))}><Copy size={14} aria-hidden="true" />Copy</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
