import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getAllSync } from '../data/store';
import { apiFetch } from '../data/apiFetch';
import { AutoFlowProcess, CustomFieldModule, PageLayout, RecordType } from '../types';
import { SlideOver } from './SlideOver';
import { useAuth } from '../auth/AuthContext';

/** GET /pageLayouts/choices/:module: the layouts this person may choose on New, by category, in the admin's order. */
export interface LayoutChoices {
  groups: { category: { id: string; name: string; color?: string }; layouts: { id: string; name: string; description?: string; products?: string[]; isDefault?: boolean }[] }[];
  defaultId: string | null;
  /** Only one choice: the form opens straight away. */
  skip: boolean;
}

const NOUN: Record<CustomFieldModule, string> = {
  leads: 'lead', contacts: 'contact', accounts: 'account', deals: 'deal', products: 'product', tickets: 'ticket', campaigns: 'campaign', quotes: 'quote',
};

/** The store's layouts as one group: used when the server cannot be asked (offline or an older server). */
export function choicesFromStore(module: CustomFieldModule): LayoutChoices {
  const layouts = [...getAllSync<PageLayout>('pageLayouts').filter((l) => l.module === module)]
    .filter((l) => (l as PageLayout & { active?: boolean }).active !== false)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  return {
    groups: layouts.length ? [{ category: { id: 'all', name: 'Layouts' }, layouts: layouts.map((l) => ({ id: l.id, name: l.name, isDefault: l.isDefault })) }] : [],
    defaultId: layouts.find((l) => l.isDefault)?.id ?? layouts[0]?.id ?? null,
    skip: layouts.length <= 1,
  };
}

/**
 * Choose a layout (design/v3/page-layout.html): opened by New in every module. Layouts show under their
 * category; the default is marked. The record keeps the layout it was made with. With only one choice
 * (and no AutoFlow process to offer) it opens the form straight away and never shows.
 */
export function LayoutPickerPanel({
  module,
  basePath,
  onClose,
}: {
  module: CustomFieldModule;
  basePath: string;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [choices, setChoices] = useState<LayoutChoices | null>(null);
  const autoFlows = getAllSync<AutoFlowProcess>('autoFlowProcesses').filter(
    (p) => p.targetModule === module && p.status === 'published' && (!user || p.allowedRoles.includes(user.role))
  );
  const noun = NOUN[module];
  // Record types the admin made for this module (Setup › Record types), fix batch 3 P9.
  const recordTypes = getAllSync<RecordType>('recordTypes').filter((r) => r.module === module && r.active !== false).sort((a, b) => a.order - b.order);
  const [recordTypeId, setRecordTypeId] = useState<string>('');

  const open = (layoutId: string | null) => {
    onClose();
    const q = new URLSearchParams();
    if (layoutId) q.set('layout', layoutId);
    if (recordTypeId) q.set('rt', recordTypeId);
    const qs = q.toString();
    navigate(`${basePath}/new${qs ? `?${qs}` : ''}`);
  };

  useEffect(() => {
    let live = true;
    const use = (c: LayoutChoices) => {
      if (!live) return;
      if (c.skip && autoFlows.length === 0 && recordTypes.length === 0) open(c.defaultId);
      else setChoices(c);
    };
    apiFetch<LayoutChoices>(`/pageLayouts/choices/${module}`).then(use, () => use(choicesFromStore(module)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module]);

  useEffect(() => {
    if (!choices) return;
    const opener = document.activeElement;
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const controls = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), [tabindex="0"]') ?? []);
    (dialog?.querySelector<HTMLElement>('.lp-row.def') ?? controls()[0])?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = controls();
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog?.contains(document.activeElement))) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) {
        event.preventDefault(); first?.focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [choices]);

  if (!choices) return null;
  const count = choices.groups.reduce((n, g) => n + g.layouts.length, 0);

  const chooseAutoFlow = (process: AutoFlowProcess) => {
    onClose();
    navigate(`${basePath}/new?autoflow=${process.id}`);
  };

  return (
    <SlideOver title="Choose a layout" onClose={onClose} side="right" testId="layout-picker-panel">
      <p className="muted lp-intro">
        Pick how this {noun} is laid out. It keeps that layout for good: its form, its record page and its other pages.
      </p>
      {recordTypes.length > 0 && (
        <div className="field lp-rt">
          <label className="field-label" htmlFor="new-record-type">Record type</label>
          <select id="new-record-type" className="input" data-testid="layout-picker-record-type" value={recordTypeId} onChange={(e) => setRecordTypeId(e.target.value)}>
            <option value="">None</option>
            {recordTypes.map((r) => <option key={r.id} value={r.id}>{r.name}{r.code ? ` (${r.code})` : ''}</option>)}
          </select>
          <small className="muted">Set once, when the {noun} is made. It decides which list values, rules and numbers apply.</small>
        </div>
      )}
      <div className="lp-sheet" data-testid="layout-picker-sheet">
        <div className="lp-head">
          Layouts<span className="mono">{count} option{count === 1 ? '' : 's'}</span>
        </div>
        {count === 0 && (
          <button type="button" className="lp-row def" data-testid="layout-picker-standard" onClick={() => open(null)}>
            <span className="lp-radio" aria-hidden="true" />
            <span className="lp-txt"><b>Standard form</b><small>No layout is offered to you, so the {noun} gets the standard one.</small></span>
          </button>
        )}
        {choices.groups.map((g) => (
          <div key={g.category.id} className="lp-group" role="group" aria-label={g.category.name}>
            <div className="lp-grp" style={{ ['--c' as string]: g.category.color ?? '#8a93a6' }}>
              <i aria-hidden="true" />{g.category.name}<span className="mono">{g.layouts.length}</span>
            </div>
            {g.layouts.map((l) => (
              <button
                key={l.id}
                type="button"
                className={`lp-row${l.id === choices.defaultId ? ' def' : ''}`}
                data-testid={`layout-picker-item-${l.id}`}
                onClick={() => open(l.id)}
              >
                <span className="lp-radio" aria-hidden="true" />
                <span className="lp-txt">
                  <b>
                    {l.name}
                    {l.isDefault && <span className="lp-def">Default</span>}
                  </b>
                  {(l.description || l.products?.length) ? (
                    <small>{[l.description, l.products?.length ? l.products.join(', ') : ''].filter(Boolean).join(' · ')}</small>
                  ) : null}
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>

      {autoFlows.length > 0 && (
        <>
          <p className="muted lp-intro" style={{ marginTop: 20 }}>
            Or use an AutoFlow process: a guided, step-by-step flow instead of a single form.
          </p>
          <div className="lp-sheet">
            {autoFlows.map((p) => (
              <button
                key={p.id}
                type="button"
                className="lp-row"
                data-testid={`autoflow-picker-item-${p.id}`}
                onClick={() => chooseAutoFlow(p)}
              >
                <span className="lp-radio" aria-hidden="true" />
                <span className="lp-txt"><b>{p.name}</b><small>{p.nodes.length} step{p.nodes.length === 1 ? '' : 's'} · AutoFlow</small></span>
              </button>
            ))}
          </div>
        </>
      )}
    </SlideOver>
  );
}
