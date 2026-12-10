import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, Cpu, FileSpreadsheet, Inbox, Info, Link2, Play, Plus, Save, Search, ShieldCheck, Trash2, TriangleAlert, X } from 'lucide-react';
import { getAll, getAllSync } from '../../data/store';
import { useToast } from '../../components/Toast';
import type { Account, Campaign, CustomFieldDef, Deal, OrgUnit, User } from '../../types';
import { money, plural } from '../quotes/quoteLogic';
import { dsApi, errorText, PipelineConfig } from './dsApi';
import {
  byId, canSend, choicesOf, defaultFields, DS_MODULES, DsField, DsFilter, DsLookups, DsModule, DsOp, fieldsFor, isDsModule, KIND_TAG, LIMITS,
  MODULE_META, nameOk, needsValue, newFilter, opsFor, profile, sizeText,
} from './dsLogic';
import { cssVars, Dialog, ModIcon } from './dsUi';
import '../../styles/data-studio.css';
import { bankLocale } from '../../bankFormat';

interface Draft { id: string | null; name: string; module: DsModule; fields: string[]; filters: DsFilter[] }
const blank = (module: DsModule = 'deals'): Draft => ({ id: null, name: '', module, fields: defaultFields(module), filters: [] });
const same = (a: Draft, b: Draft) => JSON.stringify({ ...a, id: null }) === JSON.stringify({ ...b, id: null });

/**
 * New dataset / Edit dataset (module 13): module, fields, which records, name; live meters
 * against the pipeline's limits, the "Before you send" checks and a preview of the rows.
 */
export function DatasetBuilder() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [config, setConfig] = useState<PipelineConfig | null>(null);
  const [draft, setDraft] = useState<Draft | null>(id ? null : blank());
  const [saved, setSaved] = useState<Draft | null>(null);
  const [records, setRecords] = useState<Record<string, Record<string, unknown>[]>>({});
  const [loadError, setLoadError] = useState('');
  const [fsearch, setFsearch] = useState('');
  const [tried, setTried] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState<'save' | 'send' | 'delete' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const autoSend = useRef(params.get('send') === '1');
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    dsApi.config().then(setConfig).catch(() => setConfig({ ready: false } as PipelineConfig));
  }, []);

  // An existing dataset: load it.
  useEffect(() => {
    if (!id) return;
    let live = true;
    dsApi.dataset(id)
      .then((d) => {
        if (!live) return;
        const loaded: Draft = { id: d.id, name: d.name, module: isDsModule(d.module) ? d.module : 'deals', fields: d.fields, filters: d.filters };
        setDraft(loaded);
        setSaved(loaded);
      })
      .catch((e) => live && setLoadError(errorText(e, 'This dataset could not be found.')));
    return () => { live = false; };
  }, [id]);

  // The module's records, as this person may see them (the server leaves out the rest).
  const module = draft?.module;
  useEffect(() => {
    if (!module || records[module]) return;
    let live = true;
    getAll<Record<string, unknown>>(module)
      .then((rows) => live && setRecords((r) => ({ ...r, [module]: rows })))
      .catch((e) => live && setLoadError(errorText(e, 'The records could not be loaded.')));
    return () => { live = false; };
  }, [module, records]);

  const customDefs = getAllSync<CustomFieldDef>('customFieldDefs');
  const lookups = useMemo<DsLookups>(() => ({
    users: byId(getAllSync<User>('users')),
    accounts: byId(getAllSync<Account>('accounts')),
    deals: byId(getAllSync<Deal>('deals')),
    campaigns: byId(getAllSync<Campaign>('campaigns')),
    units: byId(getAllSync<OrgUnit>('orgUnits')),
  }), []);

  const rows = module ? records[module] : undefined;
  const all = useMemo(() => (module ? fieldsFor(module, customDefs) : []), [module, customDefs]);
  const p = useMemo(() => (draft && rows ? profile(draft.module, draft.fields, draft.filters, rows, lookups, customDefs) : null), [draft, rows, lookups, customDefs]);

  // Opened with ?send=1 (Run on a saved dataset): show the send dialog once the rows are in.
  useEffect(() => {
    if (!autoSend.current || !p || !draft || !config) return;
    autoSend.current = false;
    params.delete('send');
    setParams(params, { replace: true });
    if (canSend(p) && nameOk(draft.name)) setSendOpen(true);
  }, [p, draft, config, params, setParams]);

  if (loadError && !draft) {
    return (
      <div className="ds3" data-testid="ds-builder-page">
        <Link className="back" to="/data-studio"><ArrowLeft size={15} aria-hidden="true" />Data Studio</Link>
        <div className="ds-card empty"><b>Dataset not found</b>{loadError}</div>
      </div>
    );
  }
  if (!draft) return <div className="ds3"><div className="page-load">Loading…</div></div>;

  const set = (change: Partial<Draft>) => setDraft({ ...draft, ...change });
  const meta = MODULE_META[draft.module];
  const q = fsearch.trim().toLowerCase();
  const ownFields = all.filter((f) => !f.via && (!q || f.label.toLowerCase().includes(q)));
  const vias = [...new Set(all.filter((f) => f.via).map((f) => f.via))];
  const nameBad = Boolean(draft.name) && !nameOk(draft.name);
  const nameMissing = tried && !draft.name;
  const dirty = !saved || !same(draft, saved);

  const toggleField = (key: string) => set({ fields: draft.fields.includes(key) ? draft.fields.filter((k) => k !== key) : [...draft.fields, key] });
  const allOwnOn = ownFields.length > 0 && ownFields.every((f) => draft.fields.includes(f.key));
  const toggleAll = () => {
    const keys = ownFields.map((f) => f.key);
    set({ fields: allOwnOn ? draft.fields.filter((k) => !keys.includes(k)) : [...draft.fields, ...keys.filter((k) => !draft.fields.includes(k))] });
  };
  const pickModule = (m: DsModule) => { if (m !== draft.module) { set({ module: m, fields: defaultFields(m), filters: [] }); setFsearch(''); } };

  const fieldOf = (key: string) => all.find((f) => f.key === key);
  const setFilter = (i: number, change: Partial<DsFilter>) => {
    const filters = draft.filters.map((f, j) => {
      if (j !== i) return f;
      const next = { ...f, ...change };
      if (change.field && change.field !== f.field) {
        const field = fieldOf(change.field)!;
        return newFilter(field, choicesOf(field, rows ?? [], lookups));
      }
      if (change.op && !needsValue(change.op)) next.value = '';
      return next;
    });
    set({ filters });
  };
  const addFilter = () => {
    const field = all.find((f) => f.kind === 'p') ?? all[0];
    set({ filters: [...draft.filters, newFilter(field, choicesOf(field, rows ?? [], lookups))] });
  };

  const valid = () => {
    if (!draft.name || !nameOk(draft.name)) {
      setTried(true);
      nameRef.current?.focus();
      return false;
    }
    if (!draft.fields.length) {
      toast.push('error', 'Choose at least one field.');
      return false;
    }
    return true;
  };

  const save = async () => {
    if (!valid()) return;
    setBusy('save');
    try {
      const row = await dsApi.saveDataset({ name: draft.name, module: draft.module, fields: draft.fields, filters: draft.filters }, draft.id);
      const next = { ...draft, id: row.id };
      setDraft(next);
      setSaved(next);
      toast.push('success', `Saved ${row.name}.`);
      if (!id) navigate(`/data-studio/datasets/${row.id}`, { replace: true });
    } catch (e) {
      toast.push('error', errorText(e, 'The dataset could not be saved.'));
    } finally {
      setBusy(null);
    }
  };

  const openSend = () => {
    if (!valid() || !p) return;
    if (!canSend(p)) {
      toast.push('error', p.checks.find((c) => c.level === 'bad')?.title ?? 'This dataset cannot be sent yet.');
      return;
    }
    setSendOpen(true);
  };

  const send = async () => {
    if (!p) return;
    setBusy('send');
    try {
      // A saved dataset with unsaved edits: save them first so the run belongs to the dataset.
      let datasetId: string | null = null;
      if (draft.id) {
        if (dirty) {
          await dsApi.saveDataset({ name: draft.name, module: draft.module, fields: draft.fields, filters: draft.filters }, draft.id);
          setSaved(draft);
        }
        datasetId = draft.id;
      }
      const run = await dsApi.send({
        name: draft.name,
        category: draft.module,
        fields: p.fields.map((f) => f.label),
        rows: p.table,
        money_columns: p.fields.filter((f) => f.kind === 'm').map((f) => f.label),
        keep,
        dataset_id: datasetId,
      });
      navigate(`/data-studio/runs/${run.id}`);
    } catch (e) {
      toast.push('error', errorText(e, 'The dataset could not be sent.'));
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!draft.id) return;
    setBusy('delete');
    try {
      await dsApi.deleteDataset(draft.id);
      toast.push('success', `Deleted ${draft.name}.`);
      navigate('/data-studio');
    } catch (e) {
      toast.push('error', errorText(e, 'The dataset could not be deleted.'));
      setBusy(null);
    }
  };

  const fieldButton = (f: DsField) => {
    const on = draft.fields.includes(f.key);
    return (
      <button key={f.key} type="button" className="fi" role="checkbox" aria-checked={on} onClick={() => toggleField(f.key)} data-testid={`ds-field-${f.key}`}>
        <span className="bx"><Check size={11} aria-hidden="true" /></span>{f.label}
        {f.via && <span className="via">via {f.via.toLowerCase()}</span>}
        <span className="ty">{KIND_TAG[f.kind]}</span>
      </button>
    );
  };

  const filterRow = (f: DsFilter, i: number) => {
    const field = fieldOf(f.field) ?? all[0];
    const ops = opsFor(field.kind);
    const choices = field.kind === 'p' ? choicesOf(field, rows ?? [], lookups) : [];
    return (
      <div className="frow" key={i} data-testid={`ds-filter-${i}`}>
        <select aria-label={`Filter ${i + 1} field`} value={field.key} onChange={(e) => setFilter(i, { field: e.target.value })}>
          {all.map((x) => <option key={x.key} value={x.key}>{x.label}{x.via ? ` (${x.via.toLowerCase()})` : ''}</option>)}
        </select>
        <select aria-label={`Filter ${i + 1} test`} value={f.op} onChange={(e) => setFilter(i, { op: e.target.value as DsOp })}>
          {ops.map((o) => <option key={o}>{o}</option>)}
        </select>
        {!needsValue(f.op) ? <span className="muted v" style={{ fontSize: 12 }}>No value</span>
          : field.kind === 'p' ? (
            <select className="v" aria-label={`Filter ${i + 1} value`} value={f.value} onChange={(e) => setFilter(i, { value: e.target.value })}>
              {!choices.includes(f.value) && <option value={f.value}>{f.value || 'Choose'}</option>}
              {choices.map((o) => <option key={o}>{o}</option>)}
            </select>
          ) : (
            <input className="v" aria-label={`Filter ${i + 1} value`} type={field.kind === 'd' ? 'date' : 'text'} value={f.value}
              placeholder={field.kind === 'm' ? 'e.g. 50 lakh' : field.kind === 'n' ? 'A number' : 'Value'} onChange={(e) => setFilter(i, { value: e.target.value })} />
          )}
        <button type="button" className="btn btn-ghost" aria-label={`Remove filter ${i + 1}`} onClick={() => set({ filters: draft.filters.filter((_, j) => j !== i) })}><X size={14} aria-hidden="true" /></button>
      </div>
    );
  };

  const rowsPct = p ? Math.min(100, (p.rows.length / LIMITS.rows) * 100) : 0;
  const mbPct = p ? Math.min(100, (p.bytes / LIMITS.bytes) * 100) : 0;
  const preview = p ? p.table.slice(0, 8) : [];
  const show = (f: DsField, v: string | number | null) => (v === null ? null : f.kind === 'm' && typeof v === 'number' ? money(v) : f.kind === 'n' && typeof v === 'number' ? v.toLocaleString(bankLocale(), { maximumFractionDigits: 2 }) : String(v));

  return (
    <div className="ds3" data-testid="ds-builder-page">
      <Link className="back" to="/data-studio"><ArrowLeft size={15} aria-hidden="true" />Data Studio</Link>
      <div className="ph">
        <div><span className="eyebrow">{draft.id ? 'Edit dataset' : 'New dataset'}</span><h2>{draft.name || 'Untitled dataset'}</h2><p>Choose what goes to the pipeline. Only records you are allowed to see are included.</p></div>
        {draft.id && <div className="acts"><button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(true)} data-testid="ds-delete"><Trash2 size={15} aria-hidden="true" />Delete</button></div>}
      </div>
      {loadError && <div className="alert" role="alert">{loadError}</div>}
      <div className="bld">
        <div className="recipe">
          <section className="ds-card step" style={cssVars({ '--d': '0ms' })}>
            <div className="step-h"><span className="n">1</span><h3>Module</h3></div>
            <div className="mods" role="radiogroup" aria-label="Module">
              {DS_MODULES.map((m) => (
                <button key={m} type="button" className="mod" role="radio" aria-checked={m === draft.module} aria-pressed={m === draft.module} style={cssVars({ '--c': MODULE_META[m].color })} onClick={() => pickModule(m)} data-testid={`ds-module-${m}`}>
                  <ModIcon module={m} size={15} />{MODULE_META[m].name}
                </button>
              ))}
            </div>
          </section>
          <section className="ds-card step" style={cssVars({ '--d': '40ms' })}>
            <div className="step-h"><span className="n">2</span><h3>Fields</h3><span className="muted">{draft.fields.length} chosen</span></div>
            <label className="fsearch"><Search size={14} aria-hidden="true" /><input placeholder="Find a field" aria-label="Find a field" value={fsearch} onChange={(e) => setFsearch(e.target.value)} /></label>
            <div className="fgroup">
              <div className="gl">{meta.name}<button type="button" onClick={toggleAll} disabled={!ownFields.length}>{allOwnOn ? 'Clear' : 'Select all'}</button></div>
              <div className="fl">{ownFields.length ? ownFields.map(fieldButton) : <span className="muted" style={{ fontSize: 12.5, padding: 4 }}>No field matches.</span>}</div>
            </div>
            {vias.map((via) => {
              const fs = all.filter((f) => f.via === via && (!q || f.label.toLowerCase().includes(q)));
              return fs.length ? (
                <div className="fgroup" key={via}>
                  <div className="gl"><Link2 size={11} aria-hidden="true" />From the {via.toLowerCase()}</div>
                  <div className="fl">{fs.map(fieldButton)}</div>
                </div>
              ) : null;
            })}
          </section>
          <section className="ds-card step" style={cssVars({ '--d': '80ms' })}>
            <div className="step-h"><span className="n">3</span><h3>Which records</h3><span className="muted">{draft.filters.length ? plural(draft.filters.length, 'filter') : 'All'}</span></div>
            <div className="filters">{draft.filters.map(filterRow)}</div>
            <button type="button" className="addf" onClick={addFilter} disabled={draft.filters.length >= 20} data-testid="ds-add-filter"><Plus size={13} aria-hidden="true" />Add a filter</button>
            <div className="scope"><ShieldCheck size={14} aria-hidden="true" style={{ flex: 'none' }} /><span>Your role decides which records you can see; the dataset never includes more than that, and masked fields stay masked.</span></div>
          </section>
          <section className="ds-card step" style={cssVars({ '--d': '120ms' })}>
            <div className="step-h"><span className="n">4</span><h3>Name</h3></div>
            <input ref={nameRef} className={`nm-in${nameBad || nameMissing ? ' bad' : ''}`} value={draft.name} placeholder="e.g. home-loan-pipeline" aria-label="Dataset name" aria-invalid={nameBad || nameMissing}
              onChange={(e) => set({ name: e.target.value.replace(/\s/g, '-') })} data-testid="ds-name" />
            <div className={`hint${nameBad || nameMissing ? ' bad' : ''}`}>
              {nameBad ? 'Use letters, numbers, - and _ only, starting with a letter or number.' : nameMissing ? 'Give the dataset a name.' : <>The pipeline saves it as <span className="mono">{draft.name || 'name'}-cleaned.csv</span>.</>}
            </div>
          </section>
        </div>

        <div className="prev">
          <div className="ds-card meters" data-testid="ds-meters">
            <div className="meter"><span>Rows</span><b>{p ? p.rows.length.toLocaleString(bankLocale()) : '…'}</b><i style={cssVars({ '--w': `${rowsPct}%`, '--c': rowsPct >= 100 ? 'var(--danger-text)' : 'var(--bank-primary)' })} /><small>of {LIMITS.rows.toLocaleString(bankLocale())}</small></div>
            <div className="meter"><span>Columns</span><b>{p ? p.fields.length : '…'}</b><i style={cssVars({ '--w': `${Math.min(100, ((p?.fields.length ?? 0) / LIMITS.cols) * 100)}%` })} /><small>of {LIMITS.cols}</small></div>
            <div className="meter"><span>Size</span><b>{p ? sizeText(p.bytes) : '…'}</b><i style={cssVars({ '--w': `${Math.max(1, mbPct)}%`, '--c': mbPct >= 100 ? 'var(--danger-text)' : 'var(--bank-primary)' })} /><small>of 20 MB</small></div>
          </div>
          <div className="ds-card qual" data-testid="ds-checks">
            <div className="qual-h"><ShieldCheck size={16} aria-hidden="true" /><h3>Before you send</h3><span className="muted" style={{ fontSize: 12 }}>Checked in the CRM</span></div>
            <div className="ql">
              {!p ? <div className="q"><span>Reading the records…</span></div>
                : p.checks.length ? p.checks.map((c, i) => (
                  <div key={i} className={`q ${c.level === 'info' ? 'warn' : c.level}`} style={cssVars({ '--d': `${i * 50}ms` })}>
                    <span className="s">{c.level === 'info' ? <Info size={12} aria-hidden="true" /> : <TriangleAlert size={12} aria-hidden="true" />}</span>
                    <span>{c.title}<small>{c.sub}</small></span>
                  </div>
                )) : (
                  <div className="q ok"><span className="s"><Check size={12} aria-hidden="true" /></span><span>Looks ready<small>No empty fields or duplicates found.</small></span></div>
                )}
            </div>
          </div>
          <div className="ds-card" data-testid="ds-preview">
            <div className="prev-h"><h3>Preview</h3><span className="muted" style={{ fontSize: 12 }}>{p ? `First ${Math.min(8, p.rows.length)} of ${p.rows.length.toLocaleString(bankLocale())} rows` : ''}</span></div>
            {!p ? <div className="empty-prev">Loading the records…</div>
              : !p.fields.length ? <div className="empty-prev"><b>No fields yet</b>Choose fields on the left to see the rows.</div>
              : !p.rows.length ? <div className="empty-prev"><b>No records match</b>Change the filters to include some rows.</div>
              : (
                <div className="tw">
                  <table className="tbl ptbl">
                    <thead><tr>{p.fields.map((f, j) => {
                      const pct = Math.round(p.filled[j] * 100);
                      const num = f.kind === 'm' || f.kind === 'n';
                      return <th key={f.key} className={num ? 'n' : undefined}><span className="ct">{f.label}</span><span className="fill" style={cssVars({ '--w': `${pct}%`, '--c': pct < 100 ? 'var(--amber)' : 'var(--ok-text)' })} title={`${pct}% filled`} /></th>;
                    })}</tr></thead>
                    <tbody>
                      {preview.map((r, i) => (
                        <tr key={i} style={cssVars({ '--d': `${i * 25}ms` })}>
                          {r.map((v, j) => v === null ? <td key={j} className="miss">empty</td> : <td key={j} className={p.fields[j].kind === 'm' || p.fields[j].kind === 'n' ? 'n' : undefined}>{show(p.fields[j], v)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </div>
        </div>
      </div>

      <div className="actbar">
        <Link className="btn cancel" to="/data-studio" data-testid="ds-cancel">Cancel</Link>
        <span className="sp" />
        <span className="note">{dirty ? 'Saving keeps the recipe; sending runs it now.' : 'Saved. Sending runs it now.'}</span>
        <button type="button" className="btn" onClick={save} disabled={busy !== null || (!dirty && Boolean(draft.id))} data-testid="ds-save"><Save size={15} aria-hidden="true" />{busy === 'save' ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn btn-primary" onClick={openSend} disabled={busy !== null || !p} data-testid="ds-send"><Play size={14} aria-hidden="true" />Send to pipeline</button>
      </div>

      {sendOpen && p && (
        <Dialog title={`Send ${draft.name} to the pipeline?`} onClose={() => busy !== 'send' && setSendOpen(false)} testId="ds-send-dialog"
          foot={<>
            <button type="button" className="btn btn-ghost" onClick={() => setSendOpen(false)} disabled={busy === 'send'}>Cancel</button><span className="sp" />
            <button type="button" className="btn btn-primary" onClick={send} disabled={busy === 'send'} data-testid="ds-go"><Play size={14} aria-hidden="true" />{busy === 'send' ? 'Sending…' : 'Send and run'}</button>
          </>}>
          <div className="send-list">
            <div><span><FileSpreadsheet size={14} aria-hidden="true" /></span><span>{plural(p.rows.length, 'row')} and {plural(p.fields.length, 'column')} leave the CRM<small>{config?.repository ? <>Fetched once over HTTPS by the GitHub Actions runner in <b>{config.repository}</b>; the CRM deletes its copy straight after.</> : 'Fetched once over HTTPS by the secure analysis service; the CRM deletes its copy straight after.'}</small></span></div>
            <div><span><Cpu size={14} aria-hidden="true" /></span><span>{config?.script ?? 'The analysis'} cleans and analyses it<small>Trims text, removes duplicates, then counts, averages, spread, outliers and missing values. At most {Math.round((config?.script_seconds ?? 120) / 60)} minutes.</small></span></div>
            <div><span><Inbox size={14} aria-hidden="true" /></span><span>The report comes back to you<small>Only you (and your bank's admins) see it until you pin a chart to your Dashboard.</small></span></div>
          </div>
          <button type="button" className="tick" role="checkbox" aria-checked={keep} onClick={() => setKeep(!keep)} data-testid="ds-keep">
            <span className="bx"><Check size={12} aria-hidden="true" /></span>
            <span>Keep the cleaned dataset in analysis storage for {config?.artifact_days ?? 90} days<small className="muted" style={{ display: 'block', fontWeight: 400, fontSize: 12 }}>So it can be analysed again without sending CRM data a second time.</small></span>
          </button>
        </Dialog>
      )}
      {confirmDelete && (
        <Dialog title={`Delete ${draft.name}?`} onClose={() => setConfirmDelete(false)} width={420} testId="ds-delete-dialog"
          foot={<>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>Cancel</button><span className="sp" />
            <button type="button" className="btn btn-danger" onClick={remove} disabled={busy === 'delete'} data-testid="ds-delete-confirm"><Trash2 size={14} aria-hidden="true" />Delete dataset</button>
          </>}>
          The saved recipe goes. Its runs, reports and any saved cleaned file stay.
        </Dialog>
      )}
    </div>
  );
}
