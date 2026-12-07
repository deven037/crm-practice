/** Setup › Import: a CSV into Leads, Contacts, Accounts or Products, with column matching, duplicates and row errors caught first. */
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Upload } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useToast } from '../../components/Toast';
import { getAllSync, newId, upsert } from '../../data/store';
import { ApiError } from '../../data/apiFetch';
import { COMPUTED_FIELD_TYPES } from '../../types';
import { useSetup } from './SetupContext';
import { ScreenHead } from './setupBits';
import { moduleName, plural, stagesOf } from './setupLogic';
import { autoMatch, findExisting, parseCsv, readRow, type Target } from './importLogic';

type ImportModule = 'leads' | 'contacts' | 'accounts' | 'products';
const MODULES: ImportModule[] = ['leads', 'contacts', 'accounts', 'products'];
/** The built-in fields a file can fill, per module (others are set by the CRM). */
const BUILT_IN: Record<ImportModule, Target[]> = {
  leads: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'email', label: 'Email', type: 'text', required: true }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'company', label: 'Company', type: 'text' }, { key: 'source', label: 'Source', type: 'text' }, { key: 'value', label: 'Value', type: 'currency' }],
  contacts: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'email', label: 'Email', type: 'text', required: true }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'title', label: 'Title', type: 'text' }],
  accounts: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'industry', label: 'Industry', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'website', label: 'Website', type: 'text' }, { key: 'revenue', label: 'Revenue', type: 'currency' }, { key: 'employees', label: 'Employees', type: 'number' }],
  products: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'sku', label: 'SKU', type: 'text' }, { key: 'category', label: 'Family', type: 'text' }, { key: 'price', label: 'Price', type: 'currency' }, { key: 'description', label: 'Description', type: 'text' }],
};
type Dup = 'skip' | 'update' | 'create';
const conf = (n: number) => (n >= 90 ? '#1f9d63' : n >= 60 ? '#c98a12' : '#8a93a6');

export function Importer() {
  const [sp] = useSearchParams();
  const first = MODULES.includes(sp.get('module') as ImportModule) ? (sp.get('module') as ImportModule) : 'leads';
  const [module, setModule] = useState<ImportModule>(first);
  const { settings } = useSetup();
  const { user } = useAuth();
  const { push } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; head: string[]; body: string[][] } | null>(null);
  const [mapping, setMapping] = useState<{ field: string; score: number }[]>([]);
  const [dup, setDup] = useState<Dup>('skip');
  const [busy, setBusy] = useState<{ done: number; of: number } | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const targetsFor = (m: ImportModule): Target[] => [
    ...BUILT_IN[m],
    ...settings.customFieldDefs.filter((f) => f.module === m && !COMPUTED_FIELD_TYPES.includes(f.type) && f.type !== 'file' && f.type !== 'lookup')
      .map((f) => ({ key: `cf:${f.key}`, label: f.label, type: f.type, required: f.required, custom: true })),
  ];
  const targets = useMemo(() => targetsFor(module), [module, settings.customFieldDefs]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = (f: File) => {
    setResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      const rows = parseCsv(String(reader.result ?? ''));
      const [head = [], ...body] = rows;
      setFile({ name: f.name, head, body });
      setMapping(autoMatch(head, targets));
    };
    reader.readAsText(f);
  };
  const pickModule = (m: ImportModule) => {
    setModule(m);
    if (file) setMapping(autoMatch(file.head, targetsFor(m)));
  };

  const check = useMemo(() => {
    if (!file) return null;
    const existing = getAllSync<{ id: string; email?: string; phone?: string; name?: string; company?: string }>(module);
    const fields = mapping.map((m) => m.field);
    const rows = file.body.map((cells, i) => ({ ...readRow(cells, fields, targets, i + 2), cells, row: i + 2 }));
    const bad = rows.filter((r) => r.problems.length);
    const good = rows.filter((r) => !r.problems.length).map((r) => ({ ...r, match: findExisting(r.values, existing) }));
    return { rows, bad, fresh: good.filter((r) => !r.match), already: good.filter((r) => r.match) };
  }, [file, mapping, targets, module]);

  const run = async () => {
    if (!check) return;
    const todo = [...check.fresh, ...(dup === 'skip' ? [] : check.already)];
    setBusy({ done: 0, of: todo.length });
    let made = 0, updated = 0, failed = 0;
    const now = new Date().toISOString();
    const leadStatus = stagesOf('leads', settings.statusCodeSets)[0] ?? 'New';
    for (const r of todo) {
      const custom: Record<string, string | number> = {};
      const plain: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(r.values)) (k.startsWith('cf:') ? (custom[k.slice(3)] = v) : (plain[k] = v));
      try {
        if (r.match && dup === 'update') {
          const cur = r.match as Record<string, unknown> & { id: string; customFields?: Record<string, unknown> };
          const fill = Object.fromEntries(Object.entries(plain).filter(([k]) => cur[k] === undefined || cur[k] === '' || cur[k] === 0 || cur[k] === null));
          const cf = { ...(cur.customFields ?? {}), ...Object.fromEntries(Object.entries(custom).filter(([k]) => !cur.customFields?.[k])) };
          await upsert(module, { ...cur, ...fill, customFields: cf });
          updated++;
        } else {
          const base: Record<string, unknown> = {
            leads: { status: leadStatus, source: 'Import', company: '', phone: '', value: 0, ownerId: user?.id },
            contacts: { phone: '', title: '', accountId: null, tags: ['imported'], avatar: null, notes: [], files: [] },
            accounts: { industry: '', employees: 0, revenue: 0, website: '', phone: '', ownerId: user?.id },
            products: { sku: '', category: '', price: 0, description: '', active: true },
          }[module];
          await upsert(module, { id: newId(module.replace(/s$/, '')), ...base, ...plain, createdAt: now, ...(Object.keys(custom).length ? { customFields: custom } : {}) } as { id: string });
          made++;
        }
      } catch (e) {
        failed++;
        if (failed === 1) push('error', `Row ${r.row}: ${e instanceof ApiError ? e.message : 'could not be saved'}`);
      }
      setBusy((b) => (b ? { ...b, done: b.done + 1 } : b));
    }
    setBusy(null);
    const text = `${plural(made, moduleName(module).toLowerCase().replace(/s$/, ''))} added${updated ? `, ${updated} updated` : ''}${failed ? `, ${failed} failed` : ''}.`;
    setResult(text);
    push(failed ? 'error' : 'success', text);
  };

  const step = !file ? 0 : result ? 3 : 1;
  return (
    <>
      <ScreenHead eyebrow="Data" title="Import" text="Bring customers in from a spreadsheet. Columns are matched to fields for you; duplicates and bad rows are caught before anything is saved." />
      <div className="steps">{['File', 'Match columns', 'Check', 'Import'].map((s, i) => <span key={s} className={i < step || (i === 2 && step >= 1) ? 'done' : i === step ? 'on' : ''}>{s}</span>)}</div>
      <div className="su-imp-top">
        <div className="mod-pick" role="group" aria-label="Import into">
          {MODULES.map((m) => <button key={m} type="button" aria-pressed={m === module} style={{ ['--c' as string]: 'var(--bank-ink)' }} onClick={() => pickModule(m)}>{moduleName(m)}</button>)}
        </div>
        <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} data-testid="setup-import-file" />
        <button type="button" className="btn" onClick={() => input.current?.click()}><Upload size={15} aria-hidden="true" />{file ? 'Choose another file' : 'Choose a CSV file'}</button>
      </div>
      {!file ? (
        <div className="su-card empty su-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) load(f); }}>
          <b>Drop a CSV file here</b>The first row holds the column names. Up to a few thousand rows at a time.
        </div>
      ) : (
        <div className="cols">
          <section className="su-card">
            <div className="box-h" style={{ padding: '12px 14px', margin: 0 }}><h3 style={{ fontSize: 15 }}>{file.name}</h3><span className="mono muted" style={{ fontSize: 11 }}>{plural(file.body.length, 'row')} · into {moduleName(module)}</span></div>
            <table className="map">
              <thead><tr><th>Column</th><th className="hide-s">First row</th><th /><th>Goes to</th><th /></tr></thead>
              <tbody>
                {file.head.map((col, i) => {
                  const m = mapping[i] ?? { field: '', score: 0 };
                  return (
                    <tr key={`${col}-${i}`}>
                      <td className="col">{col || `Column ${i + 1}`}</td>
                      <td className="smp">{file.body[0]?.[i] ?? ''}</td>
                      <td><span className="wire" style={{ ['--c' as string]: conf(m.score) }} /></td>
                      <td>
                        <select aria-label={`Field for ${col}`} value={m.field} onChange={(e) => setMapping((ms) => ms.map((x, j) => (j === i ? { field: e.target.value, score: e.target.value ? 100 : 0 } : x.field === e.target.value && e.target.value ? { field: '', score: 0 } : x)))}>
                          <option value="">Leave out</option>
                          {targets.map((t) => <option key={t.key} value={t.key}>{t.label}{t.required ? ' *' : ''}</option>)}
                        </select>
                      </td>
                      <td className="conf" style={{ ['--c' as string]: conf(m.score) }}>{m.score ? (m.score === 100 ? 'you' : `${m.score}%`) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="muted" style={{ fontSize: 12.5, padding: '10px 14px' }}>Each field can take one column. * must be filled. Numbers may have ₹ and commas; dates as 31/12/2026 or 2026-12-31.</div>
          </section>
          {check && (
            <section className="su-card panel chkbox" aria-label="Before importing">
              <div className="sec"><b>Before importing</b></div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, textAlign: 'center' }}>
                <div><div className="big num">{check.fresh.length}</div><small className="muted">new</small></div>
                <div><div className="big num" style={{ color: 'var(--warn-text)' }}>{check.already.length}</div><small className="muted">already here</small></div>
                <div><div className="big num" style={{ color: 'var(--danger-text)' }}>{check.bad.length}</div><small className="muted">need fixing</small></div>
              </div>
              {check.already.length > 0 && (<>
                <span className="lab">The {check.already.length} already here (same email or phone)</span>
                <div className="opt3" role="radiogroup" aria-label="What to do with them">
                  {([['skip', 'Skip them', 'Keep what the CRM has'], ['update', 'Update them', 'Fill empty fields from the file'], ['create', 'Create anyway', 'Not recommended: makes duplicates']] as [Dup, string, string][]).map(([k, b, s]) => (
                    <button key={k} type="button" role="radio" aria-checked={dup === k} onClick={() => setDup(k)}><i /><b>{b}</b><small>{s}</small></button>
                  ))}
                </div>
              </>)}
              {check.bad.length > 0 && (<>
                <span className="lab">Need fixing (left out)</span>
                <div className="used">{check.bad.slice(0, 6).flatMap((r) => r.problems.slice(0, 1)).map((p, i) => <div key={i}>Row {p.row}: {p.message}<span className="mono">{p.field}</span></div>)}
                  {check.bad.length > 6 && <div className="muted">and {check.bad.length - 6} more</div>}</div>
              </>)}
              {result ? <div className="verdict ok" role="status">{result}</div> : (
                <button type="button" className="btn btn-primary" disabled={!!busy || !(check.fresh.length + (dup === 'skip' ? 0 : check.already.length))} onClick={() => void run()} data-testid="setup-import-run">
                  {busy ? `Importing ${busy.done} of ${busy.of}…` : `Import ${plural(check.fresh.length + (dup === 'skip' ? 0 : check.already.length), moduleName(module).toLowerCase().replace(/s$/, ''))}`}
                </button>
              )}
              <div className="muted" style={{ fontSize: 12 }}>Records come in through the same checks as a form: rules, duplicate checks and who-can-do-what apply.</div>
            </section>
          )}
        </div>
      )}
    </>
  );
}
