import { manyOf, moduleOf, oneOf } from '../modules';
import { useEffect, useState } from 'react';
import { LayoutPickerPanel } from '../components/LayoutPickerPanel';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { getAllSync, newId, upsert } from '../data/store';
import { AutoFlowEdge, AutoFlowNode, AutoFlowProcess, Campaign, Lead, LeadStatus, LEAD_SOURCES, LEAD_STATUSES, PageLayout, Product, User } from '../types';
import { leadSources } from '../utils/rules';
import { SearchableSelect, Select } from '../components/Select';
import { CustomFieldsSection, validateCustomFields } from '../components/CustomFieldsSection';
import { useToast } from '../components/Toast';
import { useAuth } from '../auth/AuthContext';
import { applyAssignmentRule, findDuplicate, getStatusOptions, matchesCondition } from '../utils/rules';
import { getCustomFieldsAsModuleFields } from '../utils/moduleFields';
import { forRole, useFormRules } from '../components/layoutForm';
import { classNames, formatCurrency, initials } from '../utils';
import { canCreateLeads } from './leads/leadsGuards';

/** First outgoing edge from `nodeId` whose condition matches `record`, falling back to the
 * first condition-less ("else") edge — shared by decision/gateway routing and plain single-edge
 * pass-through (start/wait nodes have exactly one condition-less edge, so this handles both). */
export function pickEdge(process: AutoFlowProcess, nodeId: string, record: object): AutoFlowEdge | null {
  const outs = process.edges.filter((e) => e.source === nodeId);
  if (outs.length === 0) return null;
  const matched = outs.find((e) => e.condition && matchesCondition(record, e.condition));
  if (matched) return matched;
  return outs.find((e) => !e.condition) ?? null;
}

type WizardStep =
  | { kind: 'state'; node: AutoFlowNode }
  | { kind: 'end' }
  | { kind: 'blocked'; message: string };

/** A step the run has been through, as the trail beside the form shows it (fix batch 3, U8). */
export interface PassedStep { id: string; label: string; note: string; auto: boolean }

const minutesText = (m: number) => (m >= 1440 && m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? '' : 's'}` : m >= 60 && m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minute${m === 1 ? '' : 's'}`);

/**
 * Like resolveStep, and also says what each step with no screen of its own did on the way: which
 * way a decision went, and the follow-up a wait sets up. Every step of the design shows in the trail.
 */
export function walkAuto(process: AutoFlowProcess, nodeId: string, record: object, one = 'lead'): { step: WizardStep; passed: PassedStep[]; waits: { label: string; minutes: number }[] } {
  const passed: PassedStep[] = [];
  const waits: { label: string; minutes: number }[] = [];
  const seen = new Set<string>();
  let id: string | null = nodeId;
  while (id) {
    if (seen.has(id)) return { step: { kind: 'blocked', message: 'This process has a loop and cannot continue.' }, passed, waits };
    seen.add(id);
    const node = process.nodes.find((n) => n.id === id);
    if (!node) return { step: { kind: 'blocked', message: 'This process references a missing step.' }, passed, waits };
    if (node.type === 'end') return { step: { kind: 'end' }, passed, waits };
    if (node.type === 'state') return { step: { kind: 'state', node }, passed, waits };
    const edge = pickEdge(process, node.id, record);
    if (node.type === 'wait') {
      const minutes = node.data.waitMinutes ?? 0;
      if (minutes > 0) waits.push({ label: node.data.label, minutes });
      passed.push({ id: node.id, label: node.data.label, note: minutes > 0 ? `A follow-up task, due ${minutesText(minutes)} after the ${one} is made` : 'No wait set', auto: true });
    } else if (node.type === 'decision' || node.type === 'gateway') {
      const target = edge ? process.nodes.find((n) => n.id === edge.target) : undefined;
      passed.push({ id: node.id, label: node.data.label, note: edge ? `Went ${edge.branchLabel ? `"${edge.branchLabel}"` : edge.condition ? 'the matching way' : 'the other way'}${target ? ` to ${target.data.label}` : ''}` : 'No way on for this data', auto: true });
    }
    if (!edge) return { step: { kind: 'blocked', message: `"${node.data.label}" has no next step for this data.` }, passed, waits };
    id = edge.target;
  }
  return { step: { kind: 'blocked', message: 'This process has no steps.' }, passed, waits };
}

/** Walks forward from `nodeId`, auto-resolving start/wait/decision/gateway nodes (no interactive
 * step of their own in v1 — see AutoFlow plan's Phase 6 for real Wait-node async semantics) until
 * landing on a 'state' node (the next visible wizard step), 'end' (finalize), or a broken graph. */
function resolveStep(process: AutoFlowProcess, nodeId: string, record: object, visited = new Set<string>()): WizardStep {
  if (visited.has(nodeId)) return { kind: 'blocked', message: 'This process has a loop and cannot continue.' };
  visited.add(nodeId);
  const node = process.nodes.find((n) => n.id === nodeId);
  if (!node) return { kind: 'blocked', message: 'This process references a missing step.' };
  if (node.type === 'end') return { kind: 'end' };
  if (node.type === 'state') return { kind: 'state', node };
  const edge = pickEdge(process, nodeId, record);
  if (!edge) return { kind: 'blocked', message: `"${node.data.label}" has no next step for this data.` };
  return resolveStep(process, edge.target, record, visited);
}

export function LeadForm() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const [params] = useSearchParams();

  const users = getAllSync<User>('users');
  const products = getAllSync<Product>('products');
  const campaigns = getAllSync<Campaign>('campaigns');

  const layouts = getAllSync<PageLayout>('pageLayouts').filter((l) => l.module === 'leads');
  const layout = forRole(layouts.find((l) => l.id === params.get('layout')) ?? layouts.find((l) => l.isDefault) ?? layouts[0], user);
  const allLayoutKeys = new Set(layout?.tabs.flatMap((t) => t.fieldKeys) ?? []);
  const [activeTabId, setActiveTabId] = useState(layout?.tabs[0]?.id ?? '');
  // Opened straight at /leads/new (a bookmark, a typed address): offer the same choice as the Leads list (fix batch 4, Y4).
  const [choosing, setChoosing] = useState(() => params.toString() === '');
  const activeTab = layout?.tabs.find((t) => t.id === activeTabId) ?? layout?.tabs[0];
  const customFieldIds = new Set(getCustomFieldsAsModuleFields('leads').map((f) => f.key));
  const activeTabCustomIds = activeTab?.fieldKeys.filter((k) => customFieldIds.has(k)) ?? [];

  const autoflowId = params.get('autoflow');
  const autoflowProcess = autoflowId
    ? getAllSync<AutoFlowProcess>('autoFlowProcesses').find((p) => p.id === autoflowId && p.status === 'published')
    : undefined;
  const [cursor, setCursor] = useState<string | null>(() => autoflowProcess?.nodes.find((n) => n.type === 'start')?.id ?? null);
  // What the run has done so far, and the waits it set up (fix batch 3, U8).
  const [trail, setTrail] = useState<PassedStep[]>(() => {
    const start = autoflowProcess?.nodes.find((n) => n.type === 'start');
    return autoflowProcess && start ? walkAuto(autoflowProcess, start.id, {}).passed : [];
  });
  const [waits, setWaits] = useState<{ label: string; minutes: number }[]>([]);
  // An owner picked by hand wins over the assignment rules (fix batch 3, L4).
  const [ownerTouched, setOwnerTouched] = useState(false);

  const [draft, setDraft] = useState<Lead>({
    id: newId('lead'),
    name: '',
    company: '',
    email: '',
    phone: '',
    status: 'New',
    source: 'Web',
    ownerId: user?.id ?? 'user-2',
    value: 0,
    productId: params.get('productId') ?? autoflowProcess?.productId ?? null,
    campaignId: params.get('campaignId'),
    layoutName: layout?.name ?? null,
    autoFlowId: autoflowProcess?.id ?? null,
    createdAt: new Date().toISOString(),
  });
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [duplicate, setDuplicate] = useState<Lead | null>(null);
  const R = useFormRules('leads', autoflowProcess ? undefined : layout, draft, user, ['name', 'email']);

  const step = autoflowProcess && cursor ? resolveStep(autoflowProcess, cursor, draft) : null;
  const currentNode = step?.kind === 'state' ? step.node : null;
  const isVisible = (key: string) =>
    currentNode ? (currentNode.data.fieldKeys ?? []).includes(key) : !layout || (activeTab?.fieldKeys.includes(key) ?? true);
  const currentNodeCustomIds = currentNode?.data.fieldKeys?.filter((k) => customFieldIds.has(k)) ?? [];

  const previewEdge = autoflowProcess && currentNode ? pickEdge(autoflowProcess, currentNode.id, draft) : null;
  const previewStep = autoflowProcess && previewEdge ? resolveStep(autoflowProcess, previewEdge.target, draft) : null;
  const isLastWizardStep = previewStep?.kind === 'end';

  // Debounced, non-blocking — a Setup → Dedupe Rule match just surfaces a warning banner.
  useEffect(() => {
    const t = setTimeout(() => {
      setDuplicate(findDuplicate('leads', draft, getAllSync<Lead>('leads')));
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.email, draft.name, draft.company]);

  const submit = async () => {
    const errs: typeof errors = {};
    if (allLayoutKeys.has('name') && !draft.name.trim()) errs.name = 'Name is required.';
    if (allLayoutKeys.has('email') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(draft.email.trim())) errs.email = 'Enter a valid email.';
    setErrors(errs);
    const cErrs = validateCustomFields('leads', 'form', draft.customFields ?? {});
    setCustomErrors(cErrs);
    const missing = R.check();
    if (missing) setActiveTabId(R.tabOf(missing) ?? activeTabId);
    if (Object.keys(errs).length > 0 || Object.keys(cErrs).length > 0 || missing) return;

    // Setup → Assignment Rules: first active, priority-ordered match sets the owner, unless one was picked by hand.
    const assignedTo = ownerTouched ? null : applyAssignmentRule('leads', draft);
    const toSave = { ...(assignedTo ? { ...draft, ownerId: assignedTo } : draft), ownerChosen: ownerTouched };

    setBusy(true);
    setSaveError('');
    try {
      await upsert('leads', toSave);
      toast.push('success', assignedTo ? `Lead "${draft.name}" created and auto-assigned.` : `Lead "${draft.name}" created.`);
      navigate(`/leads/${toSave.id}`);
    } catch {
      setSaveError('Lead was not created. Your entries are still here; press Create lead to try again.');
    } finally {
      setBusy(false);
    }
  };

  // Walks the AutoFlow graph one step at a time: validates the current node's visible fields,
  // runs its action (dedupe/assign) by calling straight into rules.ts (never reimplemented),
  // then resolves the next node — finalizing with a real upsert if that lands on 'end'.
  const advance = async () => {
    if (!autoflowProcess || !currentNode) return;
    const keys = new Set(currentNode.data.fieldKeys ?? []);
    const errs: typeof errors = {};
    if (keys.has('name') && !draft.name.trim()) errs.name = 'Name is required.';
    if (keys.has('email') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(draft.email.trim())) errs.email = 'Enter a valid email.';
    setErrors(errs);
    const cErrs = validateCustomFields('leads', 'form', draft.customFields ?? {});
    setCustomErrors(cErrs);
    if (Object.keys(errs).length > 0 || Object.keys(cErrs).length > 0) return;

    let working = draft;
    let note = 'Done';
    let flowOwner = ownerTouched;
    if (currentNode.data.action === 'dedupe') {
      const found = findDuplicate('leads', working, getAllSync<Lead>('leads'));
      setDuplicate(found);
      note = found ? `Looks like ${found.name}, already here. Check before finishing.` : 'No duplicate found';
    }
    if (currentNode.data.action === 'assign') {
      const fixed = currentNode.data.assignTo && users.some((u) => u.id === currentNode.data.assignTo) ? currentNode.data.assignTo : null;
      const assignedTo = fixed ?? (ownerTouched ? null : applyAssignmentRule('leads', working));
      if (fixed) flowOwner = true;
      if (assignedTo) {
        working = { ...working, ownerId: assignedTo };
        setDraft(working);
      }
      const who = users.find((u) => u.id === working.ownerId)?.name ?? 'nobody';
      note = fixed ? `Owner: ${who}, set by this process` : ownerTouched ? `Owner: ${who}, picked by hand` : assignedTo ? `Owner: ${who}, from the assignment rules` : `No rule matched; owner stays ${who}`;
    }

    const edge = pickEdge(autoflowProcess, currentNode.id, working);
    if (!edge) {
      toast.push('error', `"${currentNode.data.label}" has no next step configured for this data.`);
      return;
    }
    const walked = walkAuto(autoflowProcess, edge.target, working);
    const result = walked.step;
    if (result.kind === 'blocked') {
      toast.push('error', result.message);
      return;
    }
    const nextTrail = [...trail.filter((p) => p.id !== currentNode.id), { id: currentNode.id, label: currentNode.data.label, note, auto: false }, ...walked.passed];
    const nextWaits = [...waits, ...walked.waits];
    setTrail(nextTrail);
    setWaits(nextWaits);
    if (result.kind === 'end') {
      setBusy(true);
      setSaveError('');
      try {
        await upsert('leads', { ...working, ownerChosen: flowOwner });
        // Each wait on the way becomes a follow-up task on the lead, for its owner.
        let tasksMade = 0;
        for (const w of nextWaits) {
          try {
            await upsert('tasks', {
              id: newId('task'), title: `${w.label}: ${working.name}`, priority: 'Medium', completed: false, order: 0,
              dueDate: new Date(Date.now() + w.minutes * 60_000).toISOString().slice(0, 10),
              ownerId: working.ownerId, recordModule: 'leads', recordId: working.id,
            });
            tasksMade++;
          } catch { /* the lead is made; a missing follow-up is told below */ }
        }
        toast.push('success', `Lead "${working.name}" created through ${autoflowProcess.name}${tasksMade ? `, with ${tasksMade} follow-up task${tasksMade === 1 ? '' : 's'}` : ''}.${tasksMade < nextWaits.length ? ' Some follow-up tasks could not be made.' : ''}`);
        navigate(`/leads/${working.id}`);
      } catch {
        setSaveError('Lead was not created. Your entries are still here; press Finish to try again.');
      } finally {
        setBusy(false);
      }
      return;
    }
    setCursor(edge.target);
  };

  if (!canCreateLeads(user?.role)) {
    return (
      <div data-testid="lead-form-page">
        <nav className="breadcrumbs">
          <Link to="/leads">{moduleOf('leads')!.name}</Link> <span>/</span> <span>New {oneOf('leads')}</span>
        </nav>
        <p className="muted">You have read-only access to leads.</p>
      </div>
    );
  }

  const showWho = ['name', 'company', 'email', 'phone'].some(isVisible);
  const showAbout = ['status', 'source', 'ownerId', 'value'].some(isVisible);

  return (
    <div className="lead-form lead3" data-testid="lead-form-page">
      {choosing && <LayoutPickerPanel module="leads" basePath="/leads" onClose={() => setChoosing(false)} />}
      <Link className="lead-back" to="/leads">
        ‹ All {manyOf('leads')}
      </Link>
      <div className="page-header">
        <div>
          <h1>New {oneOf('leads')}</h1>
          <p className="page-subtitle">Only name and email are required.</p>
          {autoflowProcess ? (
            <p className="muted" data-testid="autoflow-wizard-subtitle">
              AutoFlow: {autoflowProcess.name}
              {currentNode && ` — ${currentNode.data.label}`}
            </p>
          ) : (
            layout && <p className="muted">Layout: {layout.name}</p>
          )}
        </div>
      </div>

      <div className="lead-form-grid">
      <form className="card lead-form-card" noValidate onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void (autoflowProcess ? advance() : submit());
      }}>
        {(saveError || duplicate || (autoflowProcess && step?.kind === 'blocked') || (!autoflowProcess && layout && layout.tabs.length > 1)) && (
          <div className="lead-form-notes">
            {saveError && <div className="banner banner-error" role="alert">{saveError}</div>}
            {autoflowProcess && step?.kind === 'blocked' && (
              <div className="banner banner-error" role="alert" data-testid="autoflow-blocked-banner">
                {step.message}
              </div>
            )}
            {duplicate && (
              <div className="banner banner-info" role="alert" data-testid="duplicate-warning">
                A lead with matching details already exists —{' '}
                <Link to={`/leads/${duplicate.id}`}>View "{duplicate.name}"</Link>. You can still save this one.
              </div>
            )}
            {!autoflowProcess && layout && layout.tabs.length > 1 && (
              <div className="chip-filters" data-testid="lead-form-layout-tabs">
                {layout.tabs.map((tab) => (
                  <button
                    type="button"
                    key={tab.id}
                    className={classNames('chip-filter', tab.id === activeTabId && 'active')}
                    aria-pressed={tab.id === activeTabId}
                    onClick={() => setActiveTabId(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {showWho && (
        // With a layout the fields are handed to it (R.put) and drawn in its own sections; this one stays hidden (fix batch 4, L1).
        <section className="lead-form-part" hidden={R.page}>
          <h2>Who is it</h2>
          <div className="form-grid">
          {R.put('name', isVisible('name'), 
            <div className="field">
              <label className="field-label" htmlFor="lead-name-input">Full name *</label>
              <input
                id="lead-name-input"
                className="input"
                data-testid="lead-name"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'lead-name-error' : undefined}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              {errors.name && <span className="field-error" id="lead-name-error">{errors.name}</span>}
            </div>
          )}
          {R.put('company', isVisible('company'), 
            <div className="field">
              <label className="field-label" htmlFor="lead-company-input">Company</label>
              <input id="lead-company-input" className="input" data-testid="lead-company" value={draft.company} onChange={(e) => setDraft({ ...draft, company: e.target.value })} />
            </div>
          )}
          {R.put('email', isVisible('email'), 
            <div className="field">
              <label className="field-label" htmlFor="lead-email-input">Email *</label>
              <input
                id="lead-email-input"
                className="input"
                data-testid="lead-email"
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? 'lead-email-error' : undefined}
                value={draft.email}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              />
              {errors.email && <span className="field-error" id="lead-email-error">{errors.email}</span>}
            </div>
          )}
          {R.put('phone', isVisible('phone'), 
            <div className="field">
              <label className="field-label" htmlFor="lead-phone-input">Phone</label>
              <input id="lead-phone-input" className="input" data-testid="lead-phone" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
            </div>
          )}
          </div>
        </section>
        )}

        {showAbout && (
        <section className="lead-form-part" hidden={R.page}>
          <h2>About the lead</h2>
          <div className="form-grid">
          {R.put('status', isVisible('status'), 
            <div className="field">
              <label className="field-label" htmlFor="lead-status-input">Status</label>
              <SearchableSelect
                id="lead-status-input"
                value={draft.status}
                options={getStatusOptions('leads', 'status', LEAD_STATUSES).map((s) => ({ value: s, label: s }))}
                onChange={(v) => setDraft({ ...draft, status: (v || 'New') as LeadStatus })}
                placeholder="Search statuses…"
                testId="lead-status"
              />
            </div>
          )}
          {R.put('source', isVisible('source'), 
            <div className="field">
              <label className="field-label" htmlFor="lead-source-input">Source</label>
              <Select
                id="lead-source-input"
                value={draft.source}
                options={leadSources().map((s) => ({ value: s, label: s }))}
                onChange={(v) => setDraft({ ...draft, source: v })}
              />
            </div>
          )}
          {R.put('ownerId', isVisible('ownerId'), 
            <div className="field">
              <label className="field-label" htmlFor="lead-owner-input">Owner</label>
              <Select
                id="lead-owner-input"
                value={draft.ownerId}
                options={users.map((u) => ({ value: u.id, label: u.name }))}
                onChange={(v) => { setOwnerTouched(true); setDraft({ ...draft, ownerId: v }); }}
              />
            </div>
          )}
          {R.put('value', isVisible('value'), 
            <div className="field">
              <label className="field-label" htmlFor="lead-value-input">Estimated value ($)</label>
              <input
                id="lead-value-input"
                className="input"
                type="number"
                data-testid="lead-value"
                value={draft.value}
                onChange={(e) => setDraft({ ...draft, value: Number(e.target.value) })}
              />
            </div>
          )}
          </div>
        </section>
        )}

        {R.page && (
        <section className="lead-form-part lead-form-layout">
          {R.render({
            tabId: activeTab?.id ?? '',
            custom: { values: draft.customFields ?? {}, onChange: (k, v) => setDraft({ ...draft, customFields: { ...draft.customFields, [k]: v } }), errors: customErrors },
          })}
        </section>
        )}

        <section className="lead-form-part">
          <h2>What they want</h2>
          <div className="form-grid">
          <div className="field">
            <label className="field-label" htmlFor="lead-product-input">Interested product</label>
            <SearchableSelect
              id="lead-product-input"
              value={draft.productId ?? ''}
              options={[{ value: '', label: `No ${oneOf('products')}` }, ...products.map((p) => ({ value: p.id, label: p.name }))]}
              onChange={(v) => setDraft({ ...draft, productId: v || null })}
              placeholder="Search products…"
              testId="lead-product"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="lead-campaign-input">Campaign</label>
            <SearchableSelect
              id="lead-campaign-input"
              value={draft.campaignId ?? ''}
              options={[{ value: '', label: `No ${oneOf('campaigns')}` }, ...campaigns.filter((c) => c.status !== 'Cancelled' || c.id === draft.campaignId).map((c) => ({ value: c.id, label: c.name }))]}
              onChange={(v) => setDraft({ ...draft, campaignId: v || null })}
              placeholder="Search campaigns…"
              testId="lead-campaign"
            />
          </div>
          <CustomFieldsSection
            rules={R}
            module="leads"
            target="form"
            mode="edit"
            values={draft.customFields ?? {}}
            onChange={(k, v) => setDraft({ ...draft, customFields: { ...draft.customFields, [k]: v } })}
            errors={customErrors}
            includeIds={currentNode ? currentNodeCustomIds : layout ? activeTabCustomIds : undefined}
          />
          </div>
        </section>

        <div className="form-actions lead-form-actions">
          <button type="button" className="btn" onClick={() => navigate('/leads')}>
            Cancel
          </button>
          {autoflowProcess ? (
            <button className="btn btn-primary" disabled={busy || !currentNode} type="submit" aria-busy={busy} data-testid="autoflow-next-btn">
              {busy ? 'Saving…' : isLastWizardStep ? 'Finish' : 'Next'}
            </button>
          ) : (
            <button className="btn btn-primary" disabled={busy} type="submit" aria-busy={busy}>
              {busy ? 'Creating…' : `Create ${oneOf('leads')}`}
            </button>
          )}
        </div>
      </form>

      <aside className="card lead-preview" aria-label="Preview" data-testid="lead-preview">
        <span className="lead-eyebrow">Preview</span>
        <span className="lead-avatar large" aria-hidden="true">{draft.name.trim() ? initials(draft.name) : '?'}</span>
        <h2>{draft.name.trim() || `New ${oneOf('leads')}`}</h2>
        <p className="muted">{draft.company.trim() || 'Company'}</p>
        <div className="lead-preview-tags">
          <span className={`pill status-${draft.status.toLowerCase()}`}>{draft.status}</span>
          <span className="pill lead-plain-pill">{draft.source}</span>
        </div>
        <div className="lead-big">{formatCurrency(draft.value || 0)}</div>
        {autoflowProcess && (
          <div className="af-trail" data-testid="autoflow-trail">
            <span className="lead-eyebrow">Steps so far</span>
            {trail.length === 0 && <p className="muted">Nothing yet. Each step shows here as it is done, the automatic ones too.</p>}
            <ol>
              {trail.map((p) => (
                <li key={p.id} className={p.auto ? 'auto' : ''}>
                  <b>{p.label}</b>{p.auto && <span className="af-auto">automatic</span>}
                  <small>{p.note}</small>
                </li>
              ))}
              {currentNode && <li className="now"><b>{currentNode.data.label}</b><small>This step</small></li>}
            </ol>
          </div>
        )}
      </aside>
      </div>
    </div>
  );
}
