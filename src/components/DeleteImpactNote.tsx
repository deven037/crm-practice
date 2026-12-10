import { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { DeleteImpact } from '../types';
import { apiFetch } from '../data/apiFetch';

/**
 * The honest part of a delete dialog (fix batch 2, findings G3, G4, K4, K5): the record waits
 * in the Recycle bin, and here is what else it touches. Loads GET /<module>/:id/delete-check.
 * Keeps its own state, so pages that hold it need no new hooks.
 */
export function DeleteImpactNote({ module, id, onLoaded }: { module: string; id: string; onLoaded?: (impact: DeleteImpact) => void }) {
  const [impact, setImpact] = useState<DeleteImpact | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    apiFetch<DeleteImpact>(`/${module}/${id}/delete-check`)
      .then((answer) => { if (live) { setImpact(answer); onLoaded?.(answer); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
    // onLoaded is a callback from the dialog; loading once per record is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, id]);

  const days = impact?.binDays ?? 30;
  return (
    <div className="delete-impact" data-testid="delete-impact">
      <p className="delete-impact-bin">
        <Archive size={15} aria-hidden="true" />
        <span>It goes to the <b>Recycle bin</b> for {days} days. An admin can restore it from there until then.</span>
      </p>
      {impact?.blockedBy && <div className="banner banner-error" role="alert" data-testid="delete-impact-blocked">{impact.blockedBy}</div>}
      {impact && impact.groups.length > 0 && (
        <ul className="delete-impact-list" aria-label="Linked records">
          {impact.groups.map((g) => (
            <li key={g.module + g.label} className={g.changes ? 'changes' : undefined}>
              <b>{g.label}</b> {g.effect}.
            </li>
          ))}
        </ul>
      )}
      {impact && !impact.groups.length && !impact.blockedBy && <p className="muted delete-impact-none">Nothing else is linked to it.</p>}
      {!impact && !failed && <p className="muted delete-impact-none" aria-live="polite">Checking what is linked…</p>}
      {failed && <p className="muted delete-impact-none">Could not check what is linked to it.</p>}
    </div>
  );
}
