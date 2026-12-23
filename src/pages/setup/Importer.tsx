/** Setup › Import: a CSV into any module that takes one (the bank's own included), with column matching, duplicates and row errors caught first. */
import { isIn, isOwnKey, type ModuleIn, modulesNow, oneOf } from '../../modules';
import { ownCoreFields, ownModule } from '../../ownModule';
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Upload } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useToast } from '../../components/Toast';
import { getAllSync, newId, removeEach, upsert } from '../../data/store';
import { apiFetch, ApiError } from '../../data/apiFetch';
import { choicesOf, lookupChoices } from '../../components/customFieldValue';
import { getStatusOptions, industries, leadSources } from '../../utils/rules';
import { COMPUTED_FIELD_TYPES } from '../../types';
import { useSetup } from './SetupContext';
import { ScreenHead } from './setupBits';
import { moduleName, plural, stagesOf } from './setupLogic';
import { autoMatch, findExisting, matchedBy, parseCsv, readRow, repeatsInFile, type ImportValue, type Target } from './importLogic';

type ImportModule = ModuleIn<'import'>;
/** The built-in fields a file can fill, per module (others are set by the CRM). */
const BUILT_IN: Record<ImportModule, Target[]> = {
  leads: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'email', label: 'Email', type: 'text', required: true }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'company', label: 'Company', type: 'text' }, { key: 'source', label: 'Source', type: 'text' }, { key: 'value', label: 'Value', type: 'currency' }],
  contacts: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'email', label: 'Email', type: 'text', required: true }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'title', label: 'Title', type: 'text' }],
  accounts: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'industry', label: 'Industry', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'website', label: 'Website', type: 'text' }, { key: 'revenue', label: 'Revenue', type: 'currency' }, { key: 'employees', label: 'Employees', type: 'number' }],
  products: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'sku', label: 'SKU', type: 'text' }, { key: 'category', label: 'Family', type: 'text' }, { key: 'price', label: 'Price', type: 'currency' }, { key: 'description', label: 'Description', type: 'text' }],
  deals: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'amount', label: 'Amount', type: 'currency' }, { key: 'stage', label: 'Stage', type: 'text' }, { key: 'probability', label: 'Probability', type: 'number' }, { key: 'closeDate', label: 'Close date', type: 'date' }, { key: 'nextStep', label: 'Next step', type: 'text' }],
  tickets: [{ key: 'subject', label: 'Subject', type: 'text', required: true }, { key: 'requester', label: 'Requester', type: 'text', required: true }, { key: 'description', label: 'Description', type: 'text' }, { key: 'priority', label: 'Priority', type: 'text' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'channel', label: 'Channel', type: 'text' }],
};
/** A module the bank made: its name (when people type it), stage and next step. */
const builtIn = (m: ImportModule): Target[] => {
  const own = ownModule(m);
  return own ? ownCoreFields(own).filter((f) => (f.key === 'name' ? own.by === 'name' : f.key === 'stage' || f.key === 'nextStep')).map((f) => ({ key: f.key, label: f.label, type: 'text', ...(f.key === 'name' ? { required: true } : {}) })) : BUILT_IN[m];
};
/** The Setup list each built-in list field takes its values from (fix batch 3, U4). */
const listOf = (m: ImportModule, key: string, stages: string[]): string[] | undefined => {
  if (m === 'leads' && key === 'source') return leadSources();
  if (m === 'accounts' && key === 'industry') return industries();
  if (key === 'stage') return stages;
  if (m === 'tickets' && ['priority', 'category', 'channel'].includes(key)) return getStatusOptions('tickets', key, []);
  return undefined;
};
/** How two rows of one file are the same record, per module (fix batch 3, U5). */
const sameKey = (m: ImportModule) => (v: Record<string, ImportValue>) => {
  const s = (k: string) => String(v[k] ?? '').trim().toLowerCase();
  if (isOwnKey(m)) return s('name');
  if (m === 'accounts' || m === 'products' || m === 'deals') return s('name');
  if (m === 'tickets') return s('subject') && `${s('subject')}|${s('requester')}`;
  return s('email') || s('phone').replace(/\D/g, '') || (s('name') && `${s('name')}|${s('company')}`);
};
type Failure = { row: number; reason: string };
type Dup = 'skip' | 'update' | 'create';
const conf = (n: number) => (n >= 90 ? '#1f9d63' : n >= 60 ? '#c98a12' : '#8a93a6');

export function Importer() {
  const [sp] = useSearchParams();
  const asked = sp.get('module');
  const first: ImportModule = isIn('import', asked) ? asked : 'leads';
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
  const [failures, setFailures] = useState<Failure[]>([]);
  const [made, setMade] = useState<string[]>([]);

  const targetsFor = (m: ImportModule): Target[] => {
    const stages = stagesOf(isOwnKey(m) ? m : 'deals', settings.statusCodeSets);
    return [
      ...builtIn(m).map((t) => {
        const choices = listOf(m, t.key, stages);
        return choices?.length ? { ...t, choices } : t;
      }),
      ...settings.customFieldDefs.filter((f) => f.module === m && !COMPUTED_FIELD_TYPES.includes(f.type) && f.type !== 'file' && (f.type !== 'lookup' || (isOwnKey(m) && !!f.target)))
        .map((f) => ({ key: `cf:${f.key}`, label: f.label, type: f.type, required: f.required, custom: true, ...(f.type === 'dropdown' || f.type === 'multi' ? { choices: choicesOf(f) } : f.type === 'lookup' ? { choices: lookupChoices(f).map((c) => c.label) } : {}) })),
    ];
  };
  const targets = useMemo(() => targetsFor(module), [module, settings.customFieldDefs]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = (f: File) => {
    setResult(null);
    setFailures([]);
    setMade([]);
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
    const clean = rows.filter((r) => !r.problems.length);
    const repeats = repeatsInFile(clean, sameKey(module));
    const twice = clean.filter((r) => repeats.has(r.row)).map((r) => ({ row: r.row, of: repeats.get(r.row)! }));
    const good = clean.filter((r) => !repeats.has(r.row)).map((r) => ({ ...r, match: module === 'tickets' ? undefined : findExisting(r.values as Record<string, string | number>, existing) }));
    return { rows, bad, twice, fresh: good.filter((r) => !r.match), already: good.filter((r) => r.match) };
  }, [file, mapping, targets, module]);

  const run = async () => {
    if (!check) return;
    const todo = [...check.fresh, ...(dup === 'skip' ? [] : check.already)];
    setBusy({ done: 0, of: todo.length });
    let updated = 0, flagged = 0;
    const created: string[] = [];
    const failedRows: Failure[] = [];
    const now = new Date().toISOString();
    const leadStatus = stagesOf('leads', settings.statusCodeSets)[0] ?? 'New';
    const dealStage = stagesOf('deals', settings.statusCodeSets)[0] ?? 'Qualification';
    // A link column holds the other record's name; the record keeps its id.
    const linkId = (key: string, v: ImportValue): ImportValue => {
      const f = settings.customFieldDefs.find((d) => d.module === module && d.key === key && d.type === 'lookup');
      return f ? lookupChoices(f).find((c) => c.label === v)?.value ?? v : v;
    };
    const inAMonth = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    for (const r of todo) {
      const custom: Record<string, ImportValue> = {};
      const plain: Record<string, ImportValue> = {};
      for (const [k, v] of Object.entries(r.values)) (k.startsWith('cf:') ? (custom[k.slice(3)] = linkId(k.slice(3), v)) : (plain[k] = v));
      try {
        if (r.match && dup === 'update') {
          const cur = r.match as Record<string, unknown> & { id: string; customFields?: Record<string, unknown> };
          const fill = Object.fromEntries(Object.entries(plain).filter(([k]) => cur[k] === undefined || cur[k] === '' || cur[k] === 0 || cur[k] === null));
          const cf = { ...(cur.customFields ?? {}), ...Object.fromEntries(Object.entries(custom).filter(([k]) => !cur.customFields?.[k])) };
          const saved = await upsert(module, { ...cur, ...fill, customFields: cf });
          if ((saved as { possibleDuplicates?: unknown }).possibleDuplicates) flagged++;
          updated++;
        } else {
          const base: Record<string, unknown> = {
            leads: { status: leadStatus, source: 'Import', company: '', phone: '', value: 0, ownerId: user?.id },
            contacts: { phone: '', title: '', accountId: null, tags: ['imported'], avatar: null },
            accounts: { industry: '', employees: 0, revenue: 0, website: '', phone: '', ownerId: user?.id },
            products: { sku: '', category: '', price: 0, description: '', active: true },
            deals: { amount: 0, stage: dealStage, probability: 20, closeDate: inAMonth, accountId: null, ownerId: user?.id, nextStep: '', lostReason: '' },
            tickets: { description: '', priority: 'Medium', channel: getStatusOptions('tickets', 'channel', ['Email'])[0], category: getStatusOptions('tickets', 'category', ['General'])[0], ownerId: null },
          }[module as string] ?? {};
          const saved = await upsert(module, { id: newId('import'), ...base, ...plain, ...(isOwnKey(module) ? {} : { createdAt: now }), ...(Object.keys(custom).length ? { customFields: custom } : {}) } as { id: string });
          if ((saved as { possibleDuplicates?: unknown }).possibleDuplicates) flagged++;
          created.push(saved.id);
        }
      } catch (e) {
        failedRows.push({ row: r.row, reason: e instanceof ApiError ? e.message : 'The server did not answer.' });
      }
      setBusy((b) => (b ? { ...b, done: b.done + 1 } : b));
    }
    setBusy(null);
    const failed = failedRows.length;
    const text = `${plural(created.length, noun)} added${updated ? `, ${updated} updated` : ''}${failed ? `, ${failed} failed` : ''}.${flagged ? ` ${flagged} look like records already here (a duplicate rule warned).` : ''}`;
    setResult(text);
    setFailures(failedRows);
    setMade(created);
    push(failed ? 'error' : 'success', text);
    apiFetch('/imports/log', { method: 'POST', body: JSON.stringify({ module, file: file?.name ?? 'file', added: created.length, updated, failed }) }).catch(() => undefined);
  };

  /** Takes back the records this run added (records it updated keep their changes). */
  const undo = async () => {
    if (!made.length) return;
    setBusy({ done: 0, of: made.length });
    const r = await removeEach(module, made);
    setBusy(null);
    setMade(r.failed.map((f) => f.id));
    const text = `Undone: ${plural(r.done.length, noun)} removed${r.failed.length ? `, ${r.failed.length} could not be (${r.failed[0].reason})` : ''}.`;
    setResult(text);
    push(r.failed.length ? 'error' : 'success', text);
    apiFetch('/imports/log', { method: 'POST', body: JSON.stringify({ module, file: file?.name ?? 'file', added: 0, updated: 0, failed: r.failed.length, undone: r.done.length }) }).catch(() => undefined);
  };

  const noun = oneOf(module);
  const step = !file ? 0 : result ? 3 : 1;
  return (
    <>
      <ScreenHead eyebrow="Data" title="Import" text="Bring customers in from a spreadsheet. Columns are matched to fields for you; duplicates and bad rows are caught before anything is saved." />
      <div className="steps">{['File', 'Match columns', 'Check', 'Import'].map((s, i) => <span key={s} className={i < step || (i === 2 && step >= 1) ? 'done' : i === step ? 'on' : ''}>{s}</span>)}</div>
      <div className="su-imp-top">
        <div className="mod-pick" role="group" aria-label="Import into">
          {(modulesNow('import') as ImportModule[]).map((m) => <button key={m} type="button" aria-pressed={m === module} style={{ ['--c' as string]: 'var(--bank-ink)' }} onClick={() => pickModule(m)}>{moduleName(m)}</button>)}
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
            <div className="muted" style={{ fontSize: 12.5, padding: '10px 14px' }}>Each field can take one column. * must be filled. Numbers may have a currency sign and commas; dates as 31/12/2026 or 2026-12-31.</div>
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
                <span className="lab">The {check.already.length} already here ({matchedBy(module)})</span>
                <div className="opt3" role="radiogroup" aria-label="What to do with them">
                  {([['skip', 'Skip them', 'Keep what the CRM has'], ['update', 'Update them', 'Fill empty fields from the file'], ['create', 'Create anyway', 'Not recommended: makes duplicates']] as [Dup, string, string][]).map(([k, b, s]) => (
                    <button key={k} type="button" role="radio" aria-checked={dup === k} onClick={() => setDup(k)}><i /><b>{b}</b><small>{s}</small></button>
                  ))}
                </div>
              </>)}
              {check.bad.length > 0 && (<>
                <span className="lab">Need fixing (left out)</span>
                <div className="used" data-testid="setup-import-bad">{check.bad.slice(0, 8).map((r) => <div key={r.row}>Row {r.row}: {r.problems.map((p) => `${p.field}: ${p.message}`).join('; ')}</div>)}
                  {check.bad.length > 8 && <div className="muted">and {check.bad.length - 8} more</div>}</div>
              </>)}
              {check.twice.length > 0 && (<>
                <span className="lab">In the file twice (left out)</span>
                <div className="used" data-testid="setup-import-twice">{check.twice.slice(0, 8).map((t) => <div key={t.row}>Row {t.row} repeats row {t.of}</div>)}
                  {check.twice.length > 8 && <div className="muted">and {check.twice.length - 8} more</div>}</div>
              </>)}
              {failures.length > 0 && (<>
                <span className="lab">Refused when saving</span>
                <div className="used" data-testid="setup-import-failed">{failures.slice(0, 8).map((f) => <div key={f.row}>Row {f.row}: {f.reason}</div>)}
                  {failures.length > 8 && <div className="muted">and {failures.length - 8} more</div>}</div>
              </>)}
              {result ? (<>
                <div className={`verdict ${failures.length ? 'block' : 'ok'}`} role="status">{result}</div>
                {made.length > 0 && (
                  <button type="button" className="btn" disabled={!!busy} onClick={() => void undo()} data-testid="setup-import-undo">
                    {busy ? `Removing ${busy.done} of ${busy.of}…` : `Undo: remove the ${plural(made.length, noun)} just added`}
                  </button>
                )}
              </>) : (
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
