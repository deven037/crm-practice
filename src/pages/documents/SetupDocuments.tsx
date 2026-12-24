/** Setup › Documents (design/v3/documents.html): file space, limits, file kinds, categories, largest files and recently deleted. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Lock, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useToast } from '../../components/Toast';
import { getAllSync } from '../../data/store';
import type { RoleDef } from '../../types';
import { formatDate } from '../../utils';
import { recordPath } from '../../utils/recordPath';
import { moduleName } from '../setup/setupLogic';
import { Dialog, ScreenHead } from '../setup/setupBits';
import {
  docModules, DocCategory, KIND_GROUPS, OTHER_ID, listText, sizeText, whoOpens,
} from './docLogic';
import { CategoryBody, Space, addCategory, editCategory, getSpace, purgeDoc, removeCategory, restoreDoc, saveSettings } from './docApi';

const MODC: Record<string, string> = { leads: '#8a5cd6', contacts: '#3e6fd8', accounts: '#c2477a', deals: '#1d9a6c', tickets: '#d9822b', quotes: '#7a4fd6', products: '#b8860b', campaigns: '#d9467a' };
const MAX_CHOICES = [1, 2, 5, 10];

function roles(): RoleDef[] {
  try { return getAllSync<RoleDef>('roleDefs'); } catch { return []; }
}

export function SetupDocuments() {
  const { push } = useToast();
  const [space, setSpace] = useState<Space | null>(null);
  const [err, setErr] = useState('');
  const [limits, setLimits] = useState<{ maxFileMb: number; shrinkPhotos: boolean; types: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<DocCategory | 'new' | null>(null);
  const [dropping, setDropping] = useState<DocCategory | null>(null);
  const [purging, setPurging] = useState<Space['deleted'][number] | null>(null);

  const load = () => getSpace().then((s) => {
    setSpace(s);
    setLimits({ maxFileMb: s.settings.maxFileMb, shrinkPhotos: s.settings.shrinkPhotos, types: s.settings.types });
    setErr('');
  }, (e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);

  if (err) return <><Head /><section className="su-card"><div className="empty" role="alert"><b>Documents unavailable</b>{err}</div></section></>;
  if (!space || !limits) return <><Head /><section className="su-card"><div className="empty" aria-busy="true"><b>Opening Documents…</b></div></section></>;

  const s = space.settings;
  const changed = limits.maxFileMb !== s.maxFileMb || limits.shrinkPhotos !== s.shrinkPhotos || limits.types.slice().sort().join() !== s.types.slice().sort().join();
  const pct = Math.min(100, Math.round((space.usedBytes / Math.max(1, space.allowanceBytes)) * 100));
  const modules = Object.entries(space.byModule).sort((a, b) => b[1] - a[1]);
  const share = (b: number) => `${Math.max(0.6, (b / Math.max(1, space.allowanceBytes)) * 100)}%`;

  const toggleGroup = (kinds: string[]) => {
    const on = kinds.every((k) => limits.types.includes(k));
    const next = on ? limits.types.filter((t) => !kinds.includes(t)) : [...new Set([...limits.types, ...kinds])];
    setLimits({ ...limits, types: next });
  };
  const saveLimits = async () => {
    setSaving(true);
    try {
      const next = await saveSettings(limits);
      setSpace({ ...space, settings: next });
      push('success', 'Limits saved.');
    } catch (e) { push('error', (e as Error).message); } finally { setSaving(false); }
  };

  const restore = async (id: string, name: string) => {
    try { await restoreDoc(id); push('success', `“${name}” is back on its record.`); void load(); } catch (e) { push('error', (e as Error).message); }
  };
  const purge = async (id: string, name: string) => {
    try { await purgeDoc(id); push('success', `“${name}” is gone for good.`); void load(); } catch (e) { push('error', (e as Error).message); }
  };
  const dropCategory = async (c: DocCategory) => {
    try {
      const r = await removeCategory(c.id);
      push('success', r.moved ? `${c.name} deleted; ${r.moved} file${r.moved === 1 ? '' : 's'} moved to Other.` : `${c.name} deleted.`);
      void load();
    } catch (e) { push('error', (e as Error).message); }
  };

  return (
    <div data-testid="setup-documents">
      <Head />
      <div className="ds-grid">
        <section className="su-card ds-card" aria-labelledby="ds-space">
          <div className="ds-head">
            <div><h2 id="ds-space">File space</h2><p>Files are kept in the bank’s database. The platform owner sets how much space the bank has.</p></div>
            <div className="ds-stat" data-testid="ds-used">{sizeText(space.usedBytes)} <small>of {sizeText(space.allowanceBytes)}</small></div>
          </div>
          <div className="ds-meter" role="img" aria-label={`${pct}% of the file space is used`}>
            {modules.map(([m, b]) => <i key={m} style={{ width: share(b), ['--c' as string]: MODC[m] ?? '#5a6272' }} />)}
            {space.deletedBytes > 0 && <i style={{ width: share(space.deletedBytes), ['--c' as string]: '#9aa3b2' }} />}
          </div>
          <div className="ds-legend">
            {modules.map(([m, b]) => <span key={m}><i style={{ ['--c' as string]: MODC[m] ?? '#5a6272' }} />{moduleName(m)} {sizeText(b)}</span>)}
            {space.deletedBytes > 0 && <span><i style={{ ['--c' as string]: '#9aa3b2' }} />Recently deleted {sizeText(space.deletedBytes)}</span>}
            {!modules.length && !space.deletedBytes && <span>No files yet.</span>}
          </div>
          {pct >= 80 && (
            <p className="ds-warn" role="status"><AlertTriangle size={15} aria-hidden="true" />
              {pct >= 100 ? 'The file space is full: new files are refused.' : `${pct}% used.`} Remove large or deleted files below, or ask the platform owner for more space.</p>
          )}
        </section>

        <section className="su-card ds-card" aria-labelledby="ds-limits">
          <h2 id="ds-limits">Limits</h2>
          <p>What people can add, on every record.</p>
          <div className="ds-field">
            <label htmlFor="ds-max">Largest file</label>
            <select id="ds-max" value={limits.maxFileMb} onChange={(e) => setLimits({ ...limits, maxFileMb: Number(e.target.value) })} data-testid="ds-max">
              {MAX_CHOICES.map((n) => <option key={n} value={n}>{n} MB</option>)}
            </select>
          </div>
          <label className="ds-check ds-field">
            <input type="checkbox" checked={limits.shrinkPhotos} onChange={(e) => setLimits({ ...limits, shrinkPhotos: e.target.checked })} data-testid="ds-shrink" />
            <span>Shrink phone photos before they go up<small>A 4 MB photo becomes about 1 MB and stays readable.</small></span>
          </label>
          <div className="ds-field">
            <span id="ds-kinds-l">File kinds allowed</span>
            <div className="ds-kinds" role="group" aria-labelledby="ds-kinds-l">
              {KIND_GROUPS.map((g) => {
                const on = g.kinds.every((k) => limits.types.includes(k));
                return (
                  <button key={g.key} type="button" className={`chip chip-filter${on ? ' active' : ''}`} aria-pressed={on} onClick={() => toggleGroup(g.kinds)} data-testid={`ds-kind-${g.key}`}>
                    <i style={{ ['--c' as string]: g.color }} />{g.name}{g.sub && <small>{g.sub}</small>}
                  </button>
                );
              })}
            </div>
            <p className="ds-never">Never allowed: programs, zip files and Office files that can carry macros.</p>
          </div>
          {!limits.types.length && <p className="ds-probs" role="alert">Allow at least one kind of file.</p>}
          <div className="ds-acts">
            <button type="button" className="btn btn-primary" disabled={!changed || saving || !limits.types.length} onClick={saveLimits} data-testid="ds-save">Save limits</button>
            {changed && <button type="button" className="btn btn-ghost" onClick={() => setLimits({ maxFileMb: s.maxFileMb, shrinkPhotos: s.shrinkPhotos, types: s.types })}>Undo changes</button>}
          </div>
        </section>
      </div>

      <section className="su-card ds-card" aria-labelledby="ds-cats" style={{ marginBottom: 14 }}>
        <div className="ds-head">
          <div><h2 id="ds-cats">Categories</h2><p>Each file gets one. Restricted categories open only for the roles you pick, admins and whoever added the file; everyone else sees a locked row.</p></div>
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')} data-testid="ds-add-category"><Plus size={15} aria-hidden="true" /> Add category</button>
        </div>
        <div className="ds-scroll">
          <table className="ds-table ds-stack">
            <thead><tr><th>Category</th><th>Who can open</th><th>Files</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {s.categories.map((c) => (
                <tr key={c.id} data-testid={`ds-cat-${c.id}`}>
                  <td className="wide"><div className="ds-tt">{c.restricted && <Lock size={13} aria-hidden="true" />} {c.name}<small>{docModules().every((m) => c.modules.includes(m)) ? 'Every module' : listText(c.modules.map((m) => moduleName(m)))}</small></div></td>
                  <td>{c.restricted ? <div className="ds-rl">{c.roleNames.map((r) => <span key={r} className="dk-pill lk">{r}</span>)}</div> : <span className="muted">Everyone</span>}</td>
                  <td>{space.categoryCounts[c.id] ?? 0}</td>
                  <td>
                    {c.id === OTHER_ID ? <span className="muted" style={{ fontSize: 12.5 }}>Fixed</span> : (
                      <span className="ds-acts" style={{ marginTop: 0, justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-ghost sq" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}><Pencil size={15} /></button>
                        <button type="button" className="btn btn-ghost sq danger" aria-label={`Delete ${c.name}`} onClick={() => setDropping(c)}><Trash2 size={15} /></button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="ds-grid">
        <section className="su-card ds-card" aria-labelledby="ds-big">
          <h2 id="ds-big">Largest files</h2>
          <p>Removing a few large files frees the most space.</p>
          {space.largest.length ? (
            <table className="ds-table ds-stack"><tbody>
              {space.largest.map((d) => (
                <tr key={d.id}>
                  <td className="wide"><div className="ds-tt">{d.name}<small>{d.recordGone ? d.recordLabel : <Link className="link" to={recordPath(d.recordModule, d.recordId)}>{d.recordLabel}</Link>} · {d.recordKind} · {d.addedByName}, {formatDate(d.createdAt)}</small></div></td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>{sizeText(d.size)}</td>
                </tr>
              ))}
            </tbody></table>
          ) : <p className="muted">No files yet.</p>}
        </section>

        <section className="su-card ds-card" aria-labelledby="ds-del" data-testid="ds-deleted">
          <h2 id="ds-del">Recently deleted</h2>
          <p>Deleted files wait here for 30 days, still taking space, then go for good.</p>
          {space.deleted.length ? (
            <table className="ds-table ds-stack"><tbody>
              {space.deleted.map((d) => (
                <tr key={d.id}>
                  <td className="wide"><div className="ds-tt">{d.name}<small>{d.recordLabel} · {d.recordKind} · deleted by {d.deletedByName ?? 'someone'} · {d.daysLeft} {d.daysLeft === 1 ? 'day' : 'days'} left · {sizeText(d.size)}</small></div></td>
                  <td style={{ textAlign: 'right' }}>
                    <span className="ds-acts" style={{ marginTop: 0, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                      <button type="button" className="btn" disabled={d.recordGone} title={d.recordGone ? 'Its record was deleted: restore the record first.' : undefined} onClick={() => void restore(d.id, d.name)} data-testid={`ds-restore-${d.id}`}><RotateCcw size={15} aria-hidden="true" /> Restore</button>
                      <button type="button" className="btn btn-ghost sq danger" aria-label={`Remove ${d.name} for good`} onClick={() => setPurging(d)}><Trash2 size={15} /></button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody></table>
          ) : <p className="muted">Nothing deleted in the last 30 days.</p>}
        </section>
      </div>

      {editing && (
        <CategoryDialog
          category={editing === 'new' ? null : editing}
          taken={s.categories.filter((c) => editing === 'new' || c.id !== editing.id).map((c) => c.name.toLowerCase())}
          onClose={() => setEditing(null)}
          onSaved={(name) => { setEditing(null); push('success', `${name} saved.`); void load(); }}
        />
      )}
      {dropping && (
        <Dialog title={`Delete ${dropping.name}?`} onClose={() => setDropping(null)}
          foot={<><button className="btn btn-ghost" onClick={() => setDropping(null)}>Keep it</button><span className="sp" /><button className="btn btn-danger" onClick={() => { const c = dropping; setDropping(null); void dropCategory(c); }} data-testid="ds-delete-category">Delete category</button></>}>
          {space.categoryCounts[dropping.id] ? `Its ${space.categoryCounts[dropping.id]} file${space.categoryCounts[dropping.id] === 1 ? '' : 's'} move to Other, where everyone who can open the record can open them.` : 'No files use it.'}
        </Dialog>
      )}
      {purging && (
        <Dialog title={`Remove ${purging.name} for good?`} onClose={() => setPurging(null)}
          foot={<><button className="btn btn-ghost" onClick={() => setPurging(null)}>Keep it</button><span className="sp" /><button className="btn btn-danger" onClick={() => { const d = purging; setPurging(null); void purge(d.id, d.name); }}>Remove for good</button></>}>
          It frees {sizeText(purging.size)} and cannot be restored after this.
        </Dialog>
      )}
    </div>
  );
}

function Head() {
  return <ScreenHead eyebrow="Data" title="Documents" text="Files people add to records: how large they may be, which kinds are allowed, and who can open each category." />;
}

function CategoryDialog({ category, taken, onClose, onSaved }: { category: DocCategory | null; taken: string[]; onClose: () => void; onSaved: (name: string) => void }) {
  const all = roles();
  const [b, setB] = useState<CategoryBody>(() => category
    ? { name: category.name, modules: category.modules, restricted: category.restricted, roleIds: category.roleIds }
    : { name: '', modules: docModules(), restricted: false, roleIds: ['role-admin'] });
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverErr, setServerErr] = useState('');

  const problems: string[] = [];
  if (!b.name.trim()) problems.push('Give the category a name.');
  else if (taken.includes(b.name.trim().toLowerCase())) problems.push(`There is already a category called “${b.name.trim()}”.`);
  if (!b.modules.length) problems.push('Pick at least one module.');
  if (b.restricted && !b.roleIds.some((r) => r !== 'role-admin')) problems.push('Pick at least one role besides Admin that can open these files.');

  const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const save = async () => {
    setShown(true);
    if (problems.length) return;
    setBusy(true);
    try {
      const body = { ...b, name: b.name.trim() };
      if (category) await editCategory(category.id, body); else await addCategory(body);
      onSaved(body.name);
    } catch (e) { setServerErr((e as Error).message); setBusy(false); }
  };

  return (
    <Dialog title={category ? `Edit ${category.name}` : 'Add a category'} onClose={onClose} testId="ds-category-dialog"
      foot={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><span className="sp" /><button className="btn btn-primary" disabled={busy} onClick={save} data-testid="ds-category-save">Save</button></>}>
      <form className="dk-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {(shown && problems.length > 0) || serverErr ? <div className="ds-probs" role="alert">{(serverErr ? [serverErr] : problems).map((p) => <span key={p}>{p}</span>)}</div> : null}
        <label htmlFor="ds-cat-name">Name</label>
        <input id="ds-cat-name" autoFocus maxLength={60} value={b.name} onChange={(e) => { setB({ ...b, name: e.target.value }); setServerErr(''); }} placeholder="For example Valuation reports" data-testid="ds-category-name" />
        <label>Used on</label>
        <div className="ds-mods">
          {docModules().map((m) => <label key={m}><input type="checkbox" checked={b.modules.includes(m)} onChange={() => setB({ ...b, modules: flip(b.modules, m) })} />{moduleName(m)}</label>)}
        </div>
        <label>Who can open these files</label>
        <div className="ds-radio">
          <label className="ds-check"><input type="radio" name="ds-open" checked={!b.restricted} onChange={() => setB({ ...b, restricted: false })} /><span>Everyone who can open the record</span></label>
          <label className="ds-check"><input type="radio" name="ds-open" checked={b.restricted} onChange={() => setB({ ...b, restricted: true })} data-testid="ds-category-restricted" /><span>Only these roles, admins and whoever added the file<small>Others see a locked row. Each time someone opens one, it is written in its history.</small></span></label>
        </div>
        {b.restricted && (
          <div className="ds-roles">
            {all.map((r) => (
              <label key={r.id}><input type="checkbox" disabled={r.id === 'role-admin'} checked={r.id === 'role-admin' || b.roleIds.includes(r.id)} onChange={() => setB({ ...b, roleIds: flip(b.roleIds, r.id) })} />{r.name}</label>
            ))}
          </div>
        )}
        <p className="dk-hint">{whoOpens({ restricted: b.restricted, roleNames: all.filter((r) => b.roleIds.includes(r.id) || r.id === 'role-admin').map((r) => r.name) })} can open them.</p>
        {category && <p className="dk-hint">Changing who can open it applies to the files already in it too.</p>}
      </form>
    </Dialog>
  );
}

