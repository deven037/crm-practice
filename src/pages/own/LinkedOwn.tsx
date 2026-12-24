/** On any record's page: the bank's own modules that link to it (a contact's lockers), with New. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { iCan } from '../../auth/myAccess';
import { LayoutPickerPanel } from '../../components/LayoutPickerPanel';
import { getAll, getAllSync } from '../../data/store';
import { oneOf } from '../../modules';
import { type OwnModule, ownPath } from '../../ownModule';
import type { CustomFieldModule } from '../../types';
import { OwnCrest, StagePill } from './ownBits';
import { type OwnRecord, linkedModules, sumField, textOf, valueOf } from './ownLogic';

const SHOWN = 5;

function LinkedCard({ m, keys, module, recordId }: { m: OwnModule; keys: string[]; module: string; recordId: string }) {
  const { user } = useAuth();
  const [rows, setRows] = useState<OwnRecord[]>(() => getAllSync<OwnRecord>(m.id));
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    let live = true;
    getAll<OwnRecord>(m.id).then((r) => { if (live) setRows([...r]); }).catch(() => undefined);
    return () => { live = false; };
  }, [m.id]);
  const here = rows.filter((r) => keys.some((k) => valueOf(r, k) === recordId));
  const total = sumField(m);
  return (
    <section className="pq-card-box pq-box own-linked" data-testid={`linked-${m.id}`} aria-label={m.name}>
      <div className="pq-box-h">
        <OwnCrest m={m} /><h2>{m.name}</h2><span className="pq-muted">{here.length}</span>
        {iCan(user, m.id, 'create') && <button type="button" className="btn btn-small" onClick={() => setAdding(true)} data-testid={`linked-new-${m.id}`}><Plus size={14} aria-hidden="true" /> New</button>}
      </div>
      {here.slice(0, all ? undefined : SHOWN).map((r) => (
        <Link key={r.id} to={`${ownPath(m.id)}/${r.id}`} className="own-lk">
          <span><b>{r.name}</b>{total && textOf(total, r) && <small>{total.label}: {textOf(total, r)}</small>}</span>
          <StagePill m={m} stage={r.stage} />
        </Link>
      ))}
      {!here.length && <p className="pq-muted">No {m.name.toLowerCase()} for this {oneOf(module)} yet.</p>}
      {here.length > SHOWN && !all && <button type="button" className="btn btn-ghost btn-small" onClick={() => setAll(true)}>Show all {here.length}</button>}
      {adding && <LayoutPickerPanel module={m.id as CustomFieldModule} basePath={ownPath(m.id)} query={new URLSearchParams({ fromModule: module, fromId: recordId }).toString()} onClose={() => setAdding(false)} />}
    </section>
  );
}

export function LinkedOwn({ module, record }: { module: string; record: { id: string } }) {
  const { user } = useAuth();
  const list = linkedModules(module).filter(({ m }) => iCan(user, m.id, 'view'));
  if (!list.length) return null;
  return <div className="own-links">{list.map(({ m, keys }) => <LinkedCard key={m.id} m={m} keys={keys} module={module} recordId={record.id} />)}</div>;
}
