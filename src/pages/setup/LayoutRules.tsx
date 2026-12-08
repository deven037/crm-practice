/**
 * "Rules on this layout" in the layout editor: the rules that run for records made with this
 * layout, split into the ones written only for it and the ones for every layout of the module.
 * Opens a rule, starts a new one with this layout ticked, and links to all the module's rules.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Plus } from 'lucide-react';
import { apiFetch } from '../../data/apiFetch';
import type { CustomFieldModule, SetupRule, SetupRuleKind } from '../../types';
import { moduleName } from './setupLogic';
import { KIND_LOOK, whenText } from './ruleForm';

interface Row { id: string; name: string; kind: SetupRuleKind; active: boolean; when: SetupRule['when'] }

export function LayoutRules({ layoutId, layoutName, module }: { layoutId: string; layoutName: string; module: CustomFieldModule }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<{ only: Row[]; every: Row[] } | null>(null);
  const [tab, setTab] = useState<'only' | 'every'>('only');
  // Opening a rule leaves the editor, so coming back loads the list afresh.
  useEffect(() => {
    let live = true;
    apiFetch<{ only: Row[]; every: Row[] }>(`/pageLayouts/${encodeURIComponent(layoutId)}/rules`)
      .then((r) => { if (live) setRows(r); })
      .catch(() => { if (live) setRows({ only: [], every: [] }); });
    return () => { live = false; };
  }, [layoutId, layoutName]);

  const list = rows?.[tab] ?? [];
  const open = (r: Row) => navigate(`/setup/rules/${module}/${encodeURIComponent(r.id)}`);
  return (
    <section className="su-card lyr" aria-label="Rules on this layout" data-testid="layout-rules">
      <div className="lyr-h">
        <b>Rules on this layout</b>
        <button type="button" className="btn" onClick={() => navigate(`/setup/rules/${module}/new?layout=${encodeURIComponent(layoutName)}`)} data-testid="layout-new-rule">
          <Plus size={14} aria-hidden="true" />New rule for {layoutName}
        </button>
      </div>
      <div className="lyr-tabs" role="tablist" aria-label="Which rules">
        <button type="button" role="tab" aria-selected={tab === 'only'} onClick={() => setTab('only')}>Only this layout <b>{rows?.only.length ?? '…'}</b></button>
        <button type="button" role="tab" aria-selected={tab === 'every'} onClick={() => setTab('every')}>Every layout <b>{rows?.every.length ?? '…'}</b></button>
      </div>
      <div className="lyr-list" role="tabpanel">
        {!rows ? <p className="muted">Loading…</p> : list.length ? list.map((r) => (
          <button key={r.id} type="button" className={`lyr-r${r.active ? '' : ' off'}`} onClick={() => open(r)} style={{ ['--c' as string]: KIND_LOOK[r.kind].color }}>
            <i aria-hidden="true" /><span><b>{r.name}</b><small>{KIND_LOOK[r.kind].name} · {whenText({ module, when: r.when })}{r.active ? '' : ' · off'}</small></span><ArrowRight size={14} aria-hidden="true" />
          </button>
        )) : (
          <p className="muted">{tab === 'only' ? `No rules are written only for ${layoutName} yet.` : `No ${moduleName(module).toLowerCase()} rules apply to every layout.`}</p>
        )}
      </div>
      <Link className="link lyr-all" to={`/setup/rules/${module}`}>All {moduleName(module).toLowerCase()} rules <ArrowRight size={13} aria-hidden="true" /></Link>
    </section>
  );
}
