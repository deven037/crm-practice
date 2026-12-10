/**
 * Export on every list (fix batch 3, findings K3 and U7). Opens a panel to pick the columns, custom
 * fields included; the server writes the file for the records on screen that the role may export,
 * and notes the export in the audit log. Hidden when the role's Export is None.
 */
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { apiFetch, ApiError } from '../data/apiFetch';
import { useAuth } from '../auth/AuthContext';
import { iCan } from '../auth/myAccess';
import { SlideOver } from './SlideOver';
import { useToast } from './Toast';

interface ExportColumn { key: string; label: string; custom: boolean }
type ExportModule = 'leads' | 'contacts' | 'accounts' | 'deals' | 'products' | 'quotes' | 'campaigns' | 'tickets';

const NOUN: Record<ExportModule, string> = {
  leads: 'lead', contacts: 'contact', accounts: 'account', deals: 'deal', products: 'product', quotes: 'quote', campaigns: 'campaign', tickets: 'ticket',
};
const memoryKey = (m: string) => `crm.export.${m}`;

/** The columns picked last time on this device, or null for all of them. */
function remembered(module: string): string[] | null {
  try {
    const raw = localStorage.getItem(memoryKey(module));
    const v = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? v.map(String) : null;
  } catch { return null; }
}

function save(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ExportButton({ module, ids, label = 'Export' }: { module: ExportModule; ids: string[]; label?: string }) {
  const { user } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [columns, setColumns] = useState<ExportColumn[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const noun = NOUN[module];

  useEffect(() => {
    if (!open) return;
    let live = true;
    apiFetch<{ columns: ExportColumn[] }>(`/exports/${module}/columns`).then((r) => {
      if (!live) return;
      setColumns(r.columns);
      const last = remembered(module);
      const keep = last ? r.columns.filter((c) => last.includes(c.key)).map((c) => c.key) : [];
      setPicked(new Set(keep.length ? keep : r.columns.map((c) => c.key)));
    }, (e) => {
      if (!live) return;
      toast.push('error', e instanceof ApiError ? e.message : 'The columns could not be loaded. Try again.');
      setOpen(false);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, module]);

  if (!iCan(user, module, 'export')) return null;

  const toggle = (key: string) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(key)) n.delete(key); else n.add(key);
    return n;
  });
  const run = async () => {
    if (!columns) return;
    const keys = columns.filter((c) => picked.has(c.key)).map((c) => c.key);
    setBusy(true);
    try {
      const r = await apiFetch<{ filename: string; rows: number; csv: string }>(`/exports/${module}`, { method: 'POST', body: JSON.stringify({ columns: keys, ids }) });
      try { localStorage.setItem(memoryKey(module), JSON.stringify(keys)); } catch { /* private mode */ }
      save(r.filename, r.csv);
      toast.push('success', `Exported ${r.rows} ${noun}${r.rows === 1 ? '' : 's'}.`);
      setOpen(false);
    } catch (e) {
      toast.push('error', e instanceof ApiError ? e.message : 'The export failed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const builtIn = columns?.filter((c) => !c.custom) ?? [];
  const custom = columns?.filter((c) => c.custom) ?? [];
  const group = (title: string, list: ExportColumn[]) => list.length > 0 && (
    <fieldset className="ex-group">
      <legend>{title}</legend>
      {list.map((c) => (
        <label key={c.key} className="ex-col">
          <input type="checkbox" checked={picked.has(c.key)} onChange={() => toggle(c.key)} data-testid={`export-col-${c.key}`} />
          <span>{c.label}</span>
        </label>
      ))}
    </fieldset>
  );

  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)} data-testid={`export-${module}`} disabled={ids.length === 0} title={ids.length === 0 ? `No ${noun}s to export` : undefined}>
        <Download size={16} aria-hidden="true" /> {label}
      </button>
      {open && (
        <SlideOver title={`Export ${ids.length} ${noun}${ids.length === 1 ? '' : 's'}`} onClose={() => setOpen(false)} testId="export-panel"
          footer={(
            <div className="ex-foot">
              <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={run} disabled={busy || !columns || picked.size === 0} data-testid="export-run">
                <Download size={16} aria-hidden="true" /> {busy ? 'Exporting…' : 'Download CSV'}
              </button>
            </div>
          )}>
          <p className="muted lp-intro">
            The {noun}s in the list as it is filtered now. Dates are written as year-month-day, so the file can be imported again. Fields your role cannot see are left out.
          </p>
          {!columns ? <p className="muted">Loading the columns…</p> : (
            <>
              <div className="ex-all">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set(columns.map((c) => c.key)))}>Select all</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set())}>Clear</button>
                <span className="muted">{picked.size} of {columns.length} columns</span>
              </div>
              {group('Fields', builtIn)}
              {group('Custom fields', custom)}
            </>
          )}
        </SlideOver>
      )}
    </>
  );
}
