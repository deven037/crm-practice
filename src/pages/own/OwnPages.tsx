/** /m/<module>: finds the module the bank made and shows its list, form or record (Setup › Modules). */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { iCan } from '../../auth/myAccess';
import { getAllSync, getById } from '../../data/store';
import { type OwnModule, ownKeyOf, ownModule, ownPath } from '../../ownModule';
import { OwnForm, OwnGone } from './OwnForm';
import { OwnList } from './OwnList';
import { OwnRecordView } from './OwnRecordView';
import { type OwnRecord, mayOn } from './ownLogic';


function useModule(): { m?: OwnModule; id: string } {
  const { module, id = '' } = useParams();
  return { m: ownModule(ownKeyOf(module)), id };
}
const Missing = () => <OwnGone text="This module is not here, or your role does not open it." to="/" label="Go to Dashboard" />;

export function OwnListPage() {
  const { user } = useAuth();
  const { m } = useModule();
  return m && iCan(user, m.id, 'view') ? <OwnList key={m.id} m={m} /> : <Missing />;
}

export function OwnRecordPage() {
  const { m, id } = useModule();
  return m ? <OwnRecordView key={m.id} m={m} id={id} /> : <Missing />;
}

export function OwnFormPage() {
  const { user } = useAuth();
  const { m, id } = useModule();
  const [record, setRecord] = useState<OwnRecord | null | undefined>(() => (id && m ? getAllSync<OwnRecord>(m.id).find((r) => r.id === id) : null));
  useEffect(() => {
    if (!m || !id) { setRecord(null); return undefined; }
    let live = true;
    getById<OwnRecord>(m.id, id).then((r) => { if (live) setRecord(r ? { ...r } : null); });
    return () => { live = false; };
  }, [m, id]);
  if (!m) return <Missing />;
  const base = ownPath(m.id);
  if (id && record === undefined) return <div className="page-load" aria-busy="true">Loading…</div>;
  if (id ? !record || !mayOn(user, m, record, 'edit') : !iCan(user, m.id, 'create')) {
    return <OwnGone text={id ? `Your role cannot change this ${m.one.toLowerCase()}.` : `Your role cannot add ${m.name.toLowerCase()}.`} to={id ? `${base}/${id}` : base} label="Go back" />;
  }
  const form = <OwnForm key={`${m.id}-${id}`} m={m} existing={record ?? undefined} panel={m.cfg.form === 'panel'} />;
  // A simple list keeps its page behind the panel.
  return m.cfg.form === 'panel' ? <>{id ? <OwnRecordView m={m} id={id} /> : <OwnList m={m} />}{form}</> : form;
}
