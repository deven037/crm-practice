/** Setup › Recycle bin: records deleted in the last 30 days, with what went with them; restore or delete for good. */
import { isIn, moduleOf, oneTitle } from '../../modules';
import { useEffect, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { useToast } from '../../components/Toast';
import { initStore } from '../../data/store';
import { Dialog, ScreenHead } from './setupBits';
import { moduleName, plural, when } from './setupLogic';
import { listBin, purgeBinEntry, restoreBin, type BinRow } from './setupApi';
import { moduleIcon } from './moduleIcons';

/** Tasks and meetings share one colour here. */
const colorOf = (m: string) => (m === 'modules' ? 'var(--bank-primary)' : isIn('fields', m) ? moduleOf(m)!.color : isIn('guard', m) ? '#0e7c8a' : '#5a6272');

export function RecycleBin() {
  const { push } = useToast();
  const [rows, setRows] = useState<BinRow[] | null>(null);
  const [gone, setGone] = useState<string[]>([]);
  const [purge, setPurge] = useState<BinRow | null>(null);
  const [filter, setFilter] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const load = () => listBin().then((r) => { setRows(r); setErr(null); }).catch((e) => setErr(e instanceof Error ? e.message : 'The recycle bin could not be read.'));
  useEffect(() => { void load(); }, []);

  const leave = (id: string) => { setGone((g) => [...g, id]); setTimeout(() => { setRows((r) => r?.filter((x) => x.id !== id) ?? null); setGone((g) => g.filter((x) => x !== id)); }, 350); };
  const restore = async (row: BinRow) => {
    try {
      const r = await restoreBin(row.id);
      leave(row.id);
      await initStore().catch(() => undefined);
      push('success', r.skipped ? `${row.label} is back; ${r.skipped} record${r.skipped === 1 ? ' was' : 's were'} skipped because something new has the same id.` : `${row.label} is back${r.restored > 1 ? `, with ${r.restored - 1} record${r.restored === 2 ? '' : 's'} that went with it` : ''}.`);
    } catch (e) { push('error', e instanceof Error ? e.message : 'Could not restore it.'); }
  };
  const doPurge = async (row: BinRow) => {
    try { await purgeBinEntry(row.id); leave(row.id); push('success', `${row.label} is gone for good.`); } catch (e) { push('error', e instanceof Error ? e.message : 'Could not delete it.'); }
  };
  const modules = [...new Set((rows ?? []).map((r) => r.module))];
  const shown = (rows ?? []).filter((r) => !filter || r.module === filter);

  return (
    <>
      <ScreenHead eyebrow="Data" title="Recycle bin" text="Deleted records stay here for 30 days with what was deleted along with them, then go for good. Restoring puts a record back exactly where it was."
        actions={modules.length > 1 ? (
          <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">Everything</option>{modules.map((m) => <option key={m} value={m}>{moduleName(m)}</option>)}</select>
        ) : undefined} />
      <section className="su-card" data-testid="setup-bin">
        {err ? <div className="empty" role="alert"><b>Recycle bin unavailable</b>{err}</div> : !rows ? <div className="empty" aria-busy="true"><b>Opening the recycle bin…</b></div> : shown.length ? shown.map((r, i) => {
          const Icon = moduleIcon(r.module);
          const c = r.daysLeft <= 7 ? 'var(--danger-text)' : r.daysLeft <= 14 ? 'var(--amber)' : 'var(--ok-text)';
          return (
            <div key={r.id} className={`binr${gone.includes(r.id) ? ' gone' : ''}`} style={{ animationDelay: `${i * 40}ms` }}>
              <span className="tyc" style={{ ['--c' as string]: colorOf(r.module) }}><Icon size={15} aria-hidden="true" /></span>
              <span><b style={{ fontWeight: 600 }}>{r.label}</b><small>{r.module === 'modules' ? 'Module' : oneTitle(r.module)} · deleted by {r.deletedBy} {when(r.deletedAt)}{r.withIt ? ` · with ${plural(r.withIt, 'record')}` : ''}</small></span>
              <span className="left" style={{ ['--c' as string]: c }}>{plural(r.daysLeft, 'day')} left<i><b style={{ width: `${(r.daysLeft / 30) * 100}%` }} /></i></span>
              <span className="su-bin-acts">
                <button type="button" className="btn" onClick={() => void restore(r)} data-testid={`setup-bin-restore-${r.id}`}><RotateCcw size={15} aria-hidden="true" />Restore</button>
                <button type="button" className="btn btn-ghost sq danger" aria-label={`Delete ${r.label} for good`} onClick={() => setPurge(r)}><Trash2 size={15} /></button>
              </span>
            </div>
          );
        }) : <div className="empty"><b>Nothing deleted in the last 30 days</b></div>}
      </section>
      <div className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>Deleted settings come back from History &amp; audit instead.</div>
      {purge && (
        <Dialog title={`Delete ${purge.label} for good?`} onClose={() => setPurge(null)}
          foot={<><button className="btn btn-ghost" onClick={() => setPurge(null)}>Keep it in the bin</button><span className="sp" /><button className="btn btn-danger" onClick={() => { const r = purge; setPurge(null); void doPurge(r); }}>Delete for good</button></>}>
          It cannot be restored after this{purge.withIt ? `, and neither can the ${plural(purge.withIt, 'record')} deleted with it` : ''}.
        </Dialog>
      )}
    </>
  );
}
