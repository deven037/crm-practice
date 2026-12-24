/** New and Edit for a module the bank made: a full page, or a side panel when its builder says so. */
import { type ReactNode, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, FileText, History, Share2, User as UserIcon, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { CustomFieldsSection, type CustomFieldValues, validateCustomFields } from '../../components/CustomFieldsSection';
import { forRole, useFormRules } from '../../components/layoutForm';
import { SlideOver } from '../../components/SlideOver';
import { useToast } from '../../components/Toast';
import { ApiError, apiFetch } from '../../data/apiFetch';
import { newRecordType } from '../../data/newRecordType';
import { getAllSync, newId, upsert } from '../../data/store';
import { type OwnModule, firstStage, ownPath, stageOf } from '../../ownModule';
import type { AutoFlowProcess, CustomFieldModule, PageLayout, RecordType, User } from '../../types';
import { SearchPicker } from '../deals/dealBits';
import { listDocs, uploadDoc } from '../documents/docApi';
import { guessCategory, problemWith } from '../documents/docLogic';
import { pickEdge, walkAuto } from '../LeadForm';
import { CardFace, hue, keep, ReasonDialog } from './ownBits';
import { type OwnRecord, defsOf, failure, linksOf, queueName, stageColor, startOwner, startValues, userName } from './ownLogic';

export function OwnForm({ m, existing, panel = false }: { m: OwnModule; existing?: OwnRecord; panel?: boolean }) {
  const navigate = useNavigate();
  const { push } = useToast();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const mod = m.id as CustomFieldModule;
  const one = m.one.toLowerCase();
  const layouts = getAllSync<PageLayout>('pageLayouts').filter((l) => l.module === mod);
  const layout = forRole((existing ? layouts.find((l) => l.name === existing.layoutName) : layouts.find((l) => l.id === params.get('layout'))) ?? layouts.find((l) => l.isDefault) ?? layouts[0], user);
  const from = { module: params.get('fromModule') ?? '', id: params.get('fromId') ?? '' };
  const flow = existing || !m.cfg.flow ? undefined : getAllSync<AutoFlowProcess>('autoFlowProcesses').find((p) => p.id === params.get('autoflow') && p.status === 'published');

  const [name, setName] = useState(existing?.name ?? '');
  const [stage, setStage] = useState(existing?.stage ?? firstStage(m));
  const [ownerId, setOwner] = useState(existing ? existing.ownerId ?? '' : startOwner(m, user));
  const [nextStep, setNext] = useState(existing?.nextStep ?? '');
  const [custom, setCustom] = useState<CustomFieldValues>(() => (existing?.customFields ?? startValues(m, from)) as CustomFieldValues);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [step, setStep] = useState(() => { const s = flow?.nodes.find((n) => n.type === 'start'); return flow && s ? walkAuto(flow, s.id, {}, one) : null; });
  const [waits, setWaits] = useState(step?.waits ?? []);
  const picker = useRef<HTMLInputElement>(null);
  const R = useFormRules(mod, flow ? undefined : layout, { name, stage, ownerId, nextStep, customFields: custom }, user, m.by === 'name' ? ['name'] : []);

  const defs = defsOf(m.id);
  const base = ownPath(m.id);
  const backTo = existing ? `${base}/${existing.id}` : from.module && from.id ? '' : base;
  const leave = () => (backTo ? navigate(backTo) : navigate(-1));
  const node = step?.step.kind === 'state' ? step.step.node : null;
  const recordType = getAllSync<RecordType>('recordTypes').find((r) => r.id === (existing ? existing.recordTypeId : newRecordType()));

  const check = (only?: string[]): boolean => {
    const errs: Record<string, string> = {};
    if (m.by === 'name' && !name.trim() && (!only || only.includes('name'))) errs.name = `${m.label} is required.`;
    Object.assign(errs, validateCustomFields(mod, 'form', custom, only));
    setErrors(errs);
    const missing = flow ? null : R.check();
    const first = Object.keys(errs)[0];
    if (first || missing) push('error', first ? Object.values(errs)[0] : 'Fill in the fields marked as required.');
    return !first && !missing;
  };

  const sendFiles = async (id: string) => {
    if (!files.length) return;
    try {
      const docs = await listDocs(m.id, id);
      let free = docs.freeBytes;
      for (const f of files) {
        const problem = problemWith(f, docs.settings, free);
        if (problem) { push('error', problem); continue; }
        free -= f.size;
        await uploadDoc({ module: m.id, recordId: id }, f, f.name, guessCategory(f.name, docs.settings.categories), () => undefined).done.catch((e) => push('error', `${f.name}: ${failure(e, 'it could not be added.')[1]}`));
      }
    } catch { push('error', `The ${one} is saved, but its files could not be added. Add them on its page.`); }
  };

  const save = async (reason = '') => {
    setBusy(true);
    const body = {
      ...(m.by === 'name' ? { name: name.trim() } : {}), ...(m.stages.length ? { stage } : {}), ...(m.cfg.owner === 'none' ? {} : { ownerId: ownerId || null }),
      ...(m.cfg.next ? { nextStep } : {}), customFields: custom,
    };
    try {
      const saved = existing
        ? await apiFetch<OwnRecord>(`/${m.id}/${existing.id}`, { method: 'PUT', body: JSON.stringify({ ...body, ...(reason ? { reason } : {}) }) })
        : await apiFetch<OwnRecord>(`/${m.id}`, { method: 'POST', body: JSON.stringify({ ...body, layoutName: layout?.name ?? null, ...(newRecordType() ? { recordTypeId: newRecordType() } : {}) }) });
      keep(saved);
      if (!existing) {
        await sendFiles(saved.id);
        for (const w of waits) {
          await upsert('tasks', {
            id: newId('task'), title: `${w.label}: ${saved.name}`, priority: 'Medium', completed: false, order: 0, dueDate: new Date(Date.now() + w.minutes * 60_000).toISOString().slice(0, 10),
            ownerId: saved.ownerId ?? user?.id, recordModule: m.id, recordId: saved.id,
          }).catch(() => push('error', `The follow-up “${w.label}” could not be made.`));
        }
      }
      push('success', existing ? 'Changes saved.' : `${m.one} ${saved.name} created.`);
      navigate(`${base}/${saved.id}`, { replace: panel });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'reason_needed' && !reason) setAsking(true);
      else {
        if (e instanceof ApiError) setErrors(e.fields);
        push(...failure(e, existing ? 'The changes couldn’t be saved. Try again.' : `The ${one} couldn’t be created. Try again.`));
        setAsking(false);
      }
    } finally {
      setBusy(false);
    }
  };

  /** The next step of an AutoFlow process; the record is made at its end. */
  const advance = () => {
    if (!flow || !node || !check(node.data.fieldKeys ?? [])) return;
    const byId = Object.fromEntries(defs.map((d) => [d.id, custom[d.key]]));
    const record = { name, stage, ownerId, nextStep, customFields: custom, ...custom, ...byId };
    const edge = pickEdge(flow, node.id, record);
    const walked = edge ? walkAuto(flow, edge.target, record, one) : null;
    if (!walked || walked.step.kind === 'blocked') return push('error', walked?.step.kind === 'blocked' ? walked.step.message : `“${node.data.label}” has no next step for this data.`);
    setWaits((w) => [...w, ...walked.waits]);
    if (walked.step.kind === 'end') return void save();
    setStep(walked);
  };

  const people = getAllSync<User>('users').filter((u) => u.active !== false || u.id === ownerId).map((u) => ({ value: u.id, label: u.name }));
  const nobody = m.cfg.owner === 'team' ? queueName(m) : !existing && m.cfg.give === 'turns' ? 'Each officer in turn' : '';
  const err = (k: string) => (errors[k] ? <span className="field-error" role="alert">{errors[k]}</span> : null);
  const nodes: Record<string, ReactNode> = {
    name: m.by === 'name' ? (
      <div className="field">
        <label className="field-label" htmlFor="own-name">{m.label} *</label>
        <input id="own-name" className="input" value={name} maxLength={200} aria-invalid={errors.name ? true : undefined} onChange={(e) => setName(e.target.value)} data-testid="own-name" />
        {err('name')}
      </div>
    ) : null,
    stage: m.stages.length ? (
      <div className="field">
        <span className="field-label">Stage</span>
        <SearchPicker label="Stage" find="Find a stage" testId="own-stage" value={stage} invalid={!!errors.stage} onPick={setStage}
          options={m.stages.map((s) => ({ value: s.name, label: s.name, hue: stageColor(m, s.name) }))} />
        {err('stage')}
      </div>
    ) : null,
    ownerId: m.cfg.owner === 'none' ? null : (
      <div className="field">
        <span className="field-label">Owner</span>
        <SearchPicker label="Owner" find="Find a person" testId="own-owner" value={ownerId} invalid={!!errors.ownerId} onPick={setOwner} options={[...(nobody ? [{ value: '', label: nobody }] : []), ...people]} />
        {err('ownerId')}
      </div>
    ),
    nextStep: m.cfg.next ? (
      <div className="field">
        <label className="field-label" htmlFor="own-next">Next step</label>
        <input id="own-next" className="input" value={nextStep} maxLength={500} placeholder="What happens next, and who does it?" onChange={(e) => setNext(e.target.value)} data-testid="own-next" />
        {err('nextStep')}
      </div>
    ) : null,
  };
  const boxes = { values: custom, onChange: (k: string, v: CustomFieldValues[string]) => setCustom((c) => ({ ...c, [k]: v })), errors, saved: existing?.customFields as CustomFieldValues | undefined };
  const plain = (keys?: string[]) => (
    <div className="form-grid">
      {Object.entries(nodes).filter(([k]) => !keys || keys.includes(k)).map(([k, n]) => (n ? <div key={k} style={{ display: 'contents' }}>{n}</div> : null))}
      <CustomFieldsSection module={mod} target="form" mode="edit" {...boxes} includeIds={keys} />
    </div>
  );

  const draft: OwnRecord = { id: 'draft', module: m.id, name: existing?.name ?? (m.by === 'number' ? m.format : ''), stage, ownerId: ownerId || null, createdAt: existing?.createdAt ?? new Date().toISOString(), stageAt: existing?.stageAt, customFields: custom };
  if (m.by === 'name') draft.name = name.trim() || `New ${one}`;
  const links = linksOf(m, draft);
  const count = Object.keys(errors).length;

  const buttons = (
    <>
      <button type="button" className="btn" onClick={leave}>Cancel</button>
      {flow ? <button type="button" className="btn btn-primary contacts-primary" disabled={busy || !node} onClick={advance} data-testid="own-save">{busy ? 'Saving…' : 'Next'}</button>
        : <button type="button" className="btn btn-primary contacts-primary" disabled={busy} onClick={() => check() && save()} data-testid="own-save">{busy ? 'Saving…' : existing ? 'Save changes' : `Create ${one}`}</button>}
    </>
  );
  const body = (
    <>
      {m.by === 'number' && !existing && <p className="own-hint own-num">{m.label}: given when you save, like {m.format}.</p>}
      {flow ? (step?.step.kind === 'blocked' ? <div className="banner banner-error" role="alert">{step.step.message}</div> : <><h3 className="lf-sec-h">{node?.data.label}</h3>{plain(node?.data.fieldKeys ?? [])}</>)
        : R.page ? R.render({ nodes, custom: boxes }) : plain()}
      {!existing && m.cfg.docs && !flow && (
        <section className="lf-sec">
          <h3 className="lf-sec-h">Files</h3>
          <button type="button" className="own-dz" onClick={() => picker.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setFiles([...files, ...Array.from(e.dataTransfer.files)]); }}>
            <FileText size={16} aria-hidden="true" /> Add an agreement, scan or form
          </button>
          <input ref={picker} type="file" multiple hidden onChange={(e) => { setFiles([...files, ...Array.from(e.target.files ?? [])]); e.target.value = ''; }} data-testid="own-files" />
          {files.length > 0 && <div className="own-chips">{files.map((f, i) => <span key={`${f.name}-${i}`} className="own-chip">{f.name}<button type="button" aria-label={`Leave out ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={13} /></button></span>)}</div>}
        </section>
      )}
      {count > 0 && <p className="field-error" role="alert">{count === 1 ? 'One thing' : `${count} things`} to fix before saving: {Object.values(errors).join(' ')}</p>}
    </>
  );
  const dialog = asking && <ReasonDialog m={m} stage={stage} busy={busy} onClose={() => setAsking(false)} onSave={(r) => save(r)} />;
  const title = existing ? `Edit ${existing.name}` : `New ${one}`;

  if (panel) {
    return (
      <SlideOver title={title} onClose={leave} testId="own-form-panel" footer={<div className="ex-foot">{buttons}</div>}>
        <div className="own-panel">{body}</div>{dialog}
      </SlideOver>
    );
  }
  const st = stageOf(m, stage);
  return (
    <div className="deal3 pq3 own3 pq-form-page" data-testid="own-form-page">
      <button type="button" className="contact-back" onClick={leave}><ChevronLeft size={16} aria-hidden="true" /> {existing ? existing.name : backTo ? m.name : 'Back'}</button>
      <div className="deal-fcols pq-fcols">
        <div className="card deal-formcard">
          <div className="acct-fhead">
            <h1>{title}</h1>
            <p>{flow ? `AutoFlow: ${flow.name}` : `Layout: ${layout?.name ?? 'Standard'}`}{recordType ? ` · ${recordType.name}` : ''}</p>
          </div>
          <div className="pq-sect lf-host">{body}</div>
          <div className="form-actions contact-form-actions">{buttons}</div>
        </div>
        <aside className="card own-side" aria-label="Preview">
          <h2>{m.stages.length ? 'On the board' : 'In the list'}</h2>
          <div className="own-col" style={hue(st ? stageColor(m, stage) : m.color)}>
            <header><small><i />{stage || m.name}</small></header>
            <div className="own-card"><CardFace m={m} r={draft} /></div>
          </div>
          <h2>When you save</h2>
          <ul className="own-when">
            {m.cfg.owner !== 'none' && <li><UserIcon size={15} aria-hidden="true" />{ownerId ? `Owned by ${userName(ownerId)}` : m.cfg.owner === 'team' ? `Waits in the ${queueName(m)}’s queue until someone takes it` : 'Goes to the officer whose turn it is'}</li>}
            {links.map((l) => <li key={l.def.key}><Share2 size={15} aria-hidden="true" />Shows on {l.name}’s page</li>)}
            <li><History size={15} aria-hidden="true" />Kept in History, with who and when</li>
          </ul>
        </aside>
      </div>
      {dialog}
    </div>
  );
}

/** Nothing here for this person: the module is gone, hidden from their role, or the record is. */
export function OwnGone({ text, to, label }: { text: string; to: string; label: string }) {
  return <div className="empty-cell" data-testid="own-gone">{text} <Link to={to}>{label}</Link></div>;
}
