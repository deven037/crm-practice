/** Setup › History & audit: published setup versions with what changed and a roll back; and who did what in the CRM. */
import { useEffect, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { RotateCcw } from 'lucide-react';
import type { AuditEntry } from '../../types';
import { useSetup } from './SetupContext';
import { Avatar, Dialog, ScreenHead } from './setupBits';
import { plural, when } from './setupLogic';
import { listAudit } from './setupApi';
import { auditWords } from './auditWords';

const SIGN = { add: '+', change: '~', remove: '−' } as const;
const CLS = { add: 'add', change: 'chg', remove: 'del' } as const;

export function History() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') === 'audit' ? 'audit' : 'versions';
  const { versions, state, restore } = useSetup();
  const { openReview } = useOutletContext<{ openReview: () => void }>();
  const v = versions.find((x) => x.id === sp.get('v')) ?? versions[0];
  const [ask, setAsk] = useState(false);
  const set = (k: string, val: string) => { sp.set(k, val); setSp(sp, { replace: true }); };
  const draft = state?.dirty ? state.changes.length : 0;

  return (
    <>
      <ScreenHead eyebrow="Data" title="History & audit" text="Every published version of the setup with what changed, and a roll back; plus who did what in the CRM." />
      <div className="ltabs" role="tablist" style={{ padding: 0, marginBottom: 12 }}>
        <button type="button" role="tab" aria-selected={tab === 'versions'} onClick={() => set('tab', 'versions')}>Setup versions · {versions.length}</button>
        <button type="button" role="tab" aria-selected={tab === 'audit'} onClick={() => set('tab', 'audit')}>Audit log</button>
      </div>
      {tab === 'audit' ? <Audit /> : !versions.length ? (
        <div className="su-card empty"><b>Nothing published yet</b>The first publish keeps today&apos;s setup as version 0, so you can always go back to it.</div>
      ) : (
        <div className="hist">
          <nav className="su-card tl" aria-label="Versions">
            {draft > 0 && <button type="button" onClick={openReview}><b><span className="vtag dr">draft</span>Not published</b><small>{plural(draft, 'change')}</small></button>}
            {versions.map((x, i) => (
              <button key={x.id} type="button" className={i === 0 ? 'cur' : ''} aria-current={x.id === v?.id} onClick={() => set('v', x.id)} data-testid={`setup-version-${x.number}`}>
                <b><span className={`vtag${i === 0 ? ' cur' : ''}`}>v{x.number}</span>{x.note}</b><small>{x.author} · {when(x.createdAt)}</small>
              </button>
            ))}
          </nav>
          {v && (
            <section className="su-card">
              <div className="box-h" style={{ padding: '14px 16px 6px', flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: 16 }}>v{v.number} · {v.note}</h3>
                {v.id === versions[0].id ? <span className="vtag cur">live</span> : (
                  <button type="button" className="btn" onClick={() => setAsk(true)} data-testid="setup-rollback"><RotateCcw size={15} aria-hidden="true" />Roll back to v{v.number}</button>
                )}
              </div>
              <div className="muted" style={{ fontSize: 12.5, padding: '0 16px 10px' }}>Published by {v.author}, {when(v.createdAt)}</div>
              <div className="diff">
                {(v.changes ?? []).map((c, i) => (
                  <div key={i} className={`dl ${CLS[c.change]}`} style={{ animationDelay: `${i * 50}ms` }}>
                    <span className="s">{SIGN[c.change]}</span><span><span className="where">{c.area}</span>{c.change === 'add' ? 'Added' : c.change === 'remove' ? 'Deleted' : 'Changed'} {c.name}</span>
                  </div>
                ))}
                {!v.changes?.length && <div className="muted" style={{ fontSize: 13 }}>{v.number === 0 ? 'The setup as it was before the first publish.' : 'No change list was kept for this version.'}</div>}
              </div>
            </section>
          )}
        </div>
      )}
      {ask && v && (
        <Dialog title={`Roll back to v${v.number}?`} onClose={() => setAsk(false)}
          foot={<><button className="btn btn-ghost" onClick={() => setAsk(false)}>Cancel</button><span className="sp" /><button className="btn btn-primary" onClick={async () => { setAsk(false); await restore(v.id); openReview(); }}>Put it in the draft</button></>}>
          The draft becomes the setup as it was in v{v.number}{draft ? `, replacing the ${plural(draft, 'change')} in it now` : ''}. Nothing changes for the bank until you publish it.
        </Dialog>
      )}
    </>
  );
}

function Audit() {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { listAudit().then(setRows).catch((e) => setErr(e instanceof Error ? e.message : 'The audit log could not be read.')); }, []);
  if (err) return <div className="su-card empty" role="alert"><b>Audit log unavailable</b>{err}</div>;
  if (!rows) return <div className="su-card empty" aria-busy="true"><b>Reading the audit log…</b></div>;
  const words = q.trim().toLowerCase();
  const shown = words ? rows.filter((r) => `${r.user} ${r.action} ${auditWords(r.action)} ${r.detail}`.toLowerCase().includes(words)) : rows;
  return (
    <section className="su-card">
      <div className="su-addval" style={{ padding: '12px 14px', borderBottom: '1px solid var(--border)' }}>
        <input aria-label="Search the audit log" placeholder="Search by person or what they did" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="mono muted" style={{ fontSize: 11 }}>{shown.length === 1 ? '1 entry' : `${shown.length} entries`}</span>
      </div>
      <div className="audit" data-testid="setup-audit">
        {shown.map((r) => (
          <div className="ar" key={r.id}>
            <Avatar name={r.user} small />
            <div><b style={{ fontWeight: 600 }}>{r.user}</b> <span className="muted" style={{ fontSize: 12 }} title={r.action}>{auditWords(r.action)}</span><small>{r.detail}</small></div>
            <span className="mono">{when(r.when)}</span>
          </div>
        ))}
        {!shown.length && <div className="empty"><b>Nothing found</b></div>}
      </div>
    </section>
  );
}
