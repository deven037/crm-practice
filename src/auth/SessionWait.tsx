import { useEffect, useState } from 'react';
import { useAuth } from './AuthContext';
import { PageSkeleton } from '../components/v3';

/** A check slower than this gets an explanation, even before the first try has failed. */
const SLOW_AFTER_MS = 4_000;

/** Shown while the stored session is checked. A sleeping server is waited for, never read as signed out. */
export function SessionWait() {
  const { waiting, retrySession } = useAuth();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  if (waiting === 'failed') {
    return (
      <div className="session-wait" role="alert" data-testid="session-failed">
        <strong>Harbor isn’t answering</strong>
        <p>Check your internet connection, then try again. You haven’t been signed out.</p>
        <button type="button" className="btn btn-primary" onClick={retrySession} data-testid="session-retry">Try again</button>
      </div>
    );
  }
  return (
    <>
      {(waiting === 'waking' || slow) && (
        <div className="session-wait" role="status" data-testid="session-waking">
          <strong><span className="session-dot" aria-hidden="true" />Waking Harbor up…</strong>
          <p>After a quiet spell this can take up to a minute. Your page opens by itself.</p>
        </div>
      )}
      <PageSkeleton label="Checking session…" />
    </>
  );
}
