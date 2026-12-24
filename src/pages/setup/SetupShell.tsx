/**
 * Setup 3.0 (design/v3/setup.html): the workshop around every Setup screen: the screen and the
 * amber-striped draft bar with Review & publish. Setup's index lives in the app side menu (SetupMenu.tsx).
 */
import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, Eye, X } from 'lucide-react';
import { SetupProvider, useSetup, useSetupMaybe } from './SetupContext';
import { Dialog } from './setupBits';
import { AREA_SCREEN, plural } from './setupLogic';

export function SetupShell() {
  // On /setup the app shell already holds the Setup context (its side menu shows Setup's index).
  const shared = useSetupMaybe();
  return shared ? <ShellInner /> : <SetupProvider><ShellInner /></SetupProvider>;
}

function ShellInner() {
  const { state, failed, reload } = useSetup();
  const [review, setReview] = useState(false);
  const loc = useLocation();
  useEffect(() => { window.scrollTo?.(0, 0); }, [loc.pathname]);

  return (
    <div className="su3" data-testid="setup-page">
      <div className="su">
        <div style={{ minWidth: 0 }}>
          {failed ? (
            <div className="su-card empty" role="alert"><b>Setup could not be loaded</b>{failed}<div style={{ marginTop: 12 }}><button className="btn" onClick={() => void reload()}>Try again</button></div></div>
          ) : !state ? (
            <div className="su-card empty" aria-busy="true"><b>Opening Setup…</b></div>
          ) : (
            <Outlet context={{ openReview: () => setReview(true) }} />
          )}
          <DraftBar onReview={() => setReview(true)} />
        </div>
      </div>
      {review && <ReviewDialog onClose={() => setReview(false)} />}
    </div>
  );
}

/* ---------- draft bar ---------- */

function DraftBar({ onReview }: { onReview: () => void }) {
  const { state, saving, discard } = useSetup();
  const [ask, setAsk] = useState(false);
  const count = state?.changes.length ?? 0;
  const [bump, setBump] = useState(false);
  const last = useRef(count);
  useEffect(() => {
    if (count !== last.current) { setBump(true); const t = setTimeout(() => setBump(false), 500); last.current = count; return () => clearTimeout(t); }
  }, [count]);
  if (!state?.dirty || !count) return saving ? <div className="su-saving mono" aria-live="polite">Saving the draft…</div> : null;
  return (
    <>
      <div className={`draft${bump ? ' bump' : ''}`} role="region" aria-label="Changes in draft" data-testid="setup-draft-bar">
        <span className="count">{count}</span>
        <span><b>{count === 1 ? 'change' : 'changes'} in draft</b> <span className="mono">· only admins see them · nothing changes for the bank until you publish{saving ? ' · saving…' : ''}</span></span>
        <span className="sp" />
        <button type="button" className="btn btn-ghost" onClick={() => setAsk(true)} data-testid="setup-discard">Discard all</button>
        <button type="button" className="btn btn-primary" onClick={onReview} data-testid="setup-review"><Eye size={15} aria-hidden="true" />Review &amp; publish</button>
      </div>
      {ask && (
        <Dialog
          title="Discard every change in the draft?"
          onClose={() => setAsk(false)}
          foot={<><button className="btn btn-ghost" onClick={() => setAsk(false)}>Keep them</button><span className="sp" /><button className="btn btn-danger" data-testid="setup-discard-confirm" onClick={() => { setAsk(false); void discard(); }}>Discard {plural(count, 'change')}</button></>}
        >
          Setup goes back to the published version {''}and the {plural(count, 'change')} below are lost. This cannot be undone.
        </Dialog>
      )}
    </>
  );
}

/* ---------- review & publish ---------- */

const SIGN = { add: '+', change: '~', remove: '−' } as const;

function ReviewDialog({ onClose }: { onClose: () => void }) {
  const { state, versions, publish, drop } = useSetup();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  if (!state) return null;
  const errors = state.problems.filter((p) => p.level === 'error');
  const warnings = state.problems.filter((p) => p.level === 'warning');
  const next = (versions[0]?.number ?? 0) + 1;
  const counts = (area: string) => state.changes.filter((c) => c.area === area).length;
  const go = (area: string) => { onClose(); navigate(`/setup/${AREA_SCREEN[area] ?? ''}`); };
  return (
    <Dialog
      wide
      testId="setup-review-dialog"
      title={state.changes.length ? `Publish ${plural(state.changes.length, 'change')} as v${next}` : 'Nothing to publish'}
      onClose={onClose}
      foot={<>
        <button className="btn btn-ghost" onClick={onClose}>Keep editing</button><span className="sp" />
        <button
          className="btn btn-primary"
          data-testid="setup-publish"
          disabled={busy || !!errors.length || !note.trim() || !state.changes.length}
          title={errors.length ? 'Fix the problems first' : !note.trim() ? 'Say what this version is for' : undefined}
          onClick={async () => { setBusy(true); const v = await publish(note.trim()); setBusy(false); if (v) onClose(); }}
        >{busy ? 'Publishing…' : `Publish v${next}`}</button>
      </>}
    >
      Everyone in the bank gets these on their next page load. You can roll back from History &amp; audit.
      <div className="impact">
        <div><b>{counts('Modules') + counts('Fields') + counts('Picklists') + counts('Record types')}</b><small>modules, fields and lists</small></div>
        <div><b>{counts('Rules')}</b><small>rules</small></div>
        <div><b>{counts('Roles') + counts('Branches & teams')}</b><small>roles and branches</small></div>
      </div>
      {errors.length > 0 && (
        <div className="su-probs" role="alert" data-testid="setup-review-errors">
          <b><AlertTriangle size={14} aria-hidden="true" /> Fix {plural(errors.length, 'problem')} before publishing</b>
          {errors.map((p, i) => <button key={i} type="button" className="link" onClick={() => go(p.area)}>{p.message}</button>)}
        </div>
      )}
      {state.changes.map((c, i) => (
        <div className="dc" key={`${c.area}-${c.name}-${i}`}>
          <span className={`s${c.change === 'add' ? ' add' : c.change === 'remove' ? ' del' : ''}`}>{SIGN[c.change]}</span>
          <span>{c.change === 'add' ? 'Added' : c.change === 'remove' ? 'Deleted' : 'Changed'} {c.name}<small>{c.area}</small></span>
          <button type="button" className="btn btn-ghost sq" aria-label={`Drop the change to ${c.name}`} onClick={() => drop(c)}><X size={14} /></button>
        </div>
      ))}
      {warnings.length > 0 && (
        <div className="su-warns"><span className="lab">Worth a look</span>{warnings.map((p, i) => <div key={i}>{p.message}</div>)}</div>
      )}
      <div className="f" style={{ marginTop: 12 }}>
        <label htmlFor="pubnote">What is this version for?</label>
        <textarea id="pubnote" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="For example: EMI on loan pages, export for RMs" data-testid="setup-publish-note" />
      </div>
    </Dialog>
  );
}
