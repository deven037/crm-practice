/** Setup › Blueprint: every module, how they connect, what each is made of, what needs a look, versions, quick builds. */
import { useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { AlertTriangle, History, Info, Plus, Upload } from 'lucide-react';
import { getAllSync } from '../../data/store';
import type { PageLayout } from '../../types';
import { useSetup } from './SetupContext';
import { ScreenHead } from './setupBits';
import { AREA_SCREEN, mapHeight, plural, setupModules, when, wirePath, wiresOf } from './setupLogic';
import { moduleIcon } from './moduleIcons';

export function Blueprint() {
  const { settings, versions, state } = useSetup();
  const { openReview } = useOutletContext<{ openReview: () => void }>();
  const [hot, setHot] = useState<string | null>(null);
  const navigate = useNavigate();
  const layouts = getAllSync<PageLayout>('pageLayouts');
  const problems = state?.problems ?? [];

  const modules = setupModules();
  const stats = modules.map((m) => {
    const f = (state?.core[m.key]?.length ?? 0) + settings.customFieldDefs.filter((d) => d.module === m.key).length;
    const rt = settings.recordTypes.filter((r) => r.module === m.key).length;
    const ly = layouts.filter((l) => l.module === m.key).length;
    const r = settings.setupRules.filter((x) => x.module === m.key).length;
    const warn = problems.some((p) => p.level !== 'error' && p.message.toLowerCase().includes(m.name.toLowerCase()));
    return { ...m, f, rt, ly, r, warn };
  });
  const total = stats.reduce((s, m) => s + m.f, 0);
  const approvalsOff = getAllSync<{ approvalsOn: boolean }>('policies')[0]?.approvalsOn === false;
  const health = [...(approvalsOff ? [{ level: 'warning' as const, area: 'Rules', itemId: 'policy', message: 'Maker-checker approvals are switched off: approval rules are skipped' }] : []), ...problems].slice(0, 6);

  return (
    <>
      <ScreenHead
        eyebrow="Setup"
        title="Blueprint"
        text="Every module the bank runs on, how they connect, and what each one is made of. Pick a module to work on it."
        actions={<Link className="btn" to="/setup/history"><History size={15} aria-hidden="true" />Version {versions[0]?.number ?? 0}</Link>}
      />
      <section className="bp" aria-label="Modules and how they connect">
        <div className="bp-top">
          <span className="mono">{stats.length} modules · {total} fields · {settings.recordTypes.length} record types · {settings.setupRules.length} rules</span>
          <span className="sp" />
          <span className="mono su-legend"><span><i style={{ background: 'var(--ok-text)' }} />healthy</span><span><i style={{ background: 'var(--amber)' }} />needs a look</span></span>
        </div>
        <div className="bp-map" style={{ height: mapHeight() }}>
          <svg className="wires" viewBox="0 0 1000 430" preserveAspectRatio="none" aria-hidden="true">
            {wiresOf(settings.customFieldDefs).map(([a, b]) => {
              const A = modules.find((m) => m.key === a)!, B = modules.find((m) => m.key === b)!;
              return <path key={`${a}-${b}`} className={hot && (hot === a || hot === b) ? 'hot' : ''} d={wirePath(A, B)} />;
            })}
          </svg>
          {stats.map((m, i) => {
            const Icon = moduleIcon(m.key);
            return (
              <button
                key={m.key}
                type="button"
                className={`node${hot === m.key ? ' hot' : ''}`}
                style={{ left: `${m.x}%`, top: `${m.y}%`, ['--c' as string]: m.color, ['--d' as string]: `${i * 45}ms` }}
                onMouseEnter={() => setHot(m.key)}
                onMouseLeave={() => setHot(null)}
                onFocus={() => setHot(m.key)}
                onBlur={() => setHot(null)}
                onClick={() => navigate(`/setup/fields/${m.key}`)}
                aria-label={`${m.name}: ${m.f} fields, ${m.rt} record types, ${m.ly} layouts, ${m.r} rules${m.warn ? ', needs a look' : ''}`}
                data-testid={`blueprint-node-${m.key}`}
              >
                <i className="port" style={{ left: -4, top: 'calc(50% - 3px)' }} /><i className="port" style={{ right: -4, top: 'calc(50% - 3px)' }} />
                <i className={`hd${m.warn ? ' warn' : ''}`} />
                <b><Icon size={15} aria-hidden="true" />{m.name}</b>
                <span className="ct"><span><em>{m.f}</em>fld</span><span><em>{m.rt}</em>typ</span><span><em>{m.ly}</em>lay</span><span><em>{m.r}</em>rul</span></span>
              </button>
            );
          })}
        </div>
        <div className="bp-list">
          {stats.map((m) => {
            const Icon = moduleIcon(m.key);
            return (
              <button key={m.key} type="button" style={{ ['--c' as string]: m.color }} onClick={() => navigate(`/setup/fields/${m.key}`)}>
                <i /><span style={{ color: m.color }}><Icon size={16} aria-hidden="true" /></span>
                <span><b>{m.name}</b><br /><span className="mono">{m.f} fields · {m.rt} types · {m.r} rules</span></span>
                {m.warn ? <span className="vtag dr">look</span> : <span />}
              </button>
            );
          })}
        </div>
      </section>
      <div className="home-cols">
        <section className="su-card panel" aria-label="Needs a look">
          <div className="sec"><b>Needs a look</b> {health.length}</div>
          {health.length ? health.map((p, i) => (
            <div className="hc" key={i}>
              <span className={`sv${p.level === 'warning' ? '' : ' bad'}`}>{p.level === 'warning' ? <Info size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}</span>
              <b style={{ fontWeight: 600 }}>{p.message}</b>
              <span className="muted" style={{ fontSize: 12.5 }}>{p.area} · <Link className="link" to={`/setup/${AREA_SCREEN[p.area] ?? ''}`}>Fix it</Link></span>
            </div>
          )) : <div className="muted" style={{ fontSize: 13 }}>{state?.dirty ? 'The draft has no problems.' : 'Nothing needs a look. Checks run on every change in the draft.'}</div>}
        </section>
        <section className="su-card panel" aria-label="Versions">
          <div className="sec"><b>Versions</b> published</div>
          {state?.dirty && state.changes.length > 0 && (
            <div className="vrow"><span className="vtag dr">draft</span><b style={{ fontWeight: 600 }}>{plural(state.changes.length, 'change')} not published</b><button type="button" className="link" onClick={openReview}>Review</button></div>
          )}
          {versions.slice(0, 3).map((v, i) => (
            <div className="vrow" key={v.id}>
              <span className={`vtag${i === 0 ? ' cur' : ''}`}>v{v.number}</span><b style={{ fontWeight: 600 }}>{v.note}</b>
              <Link className="link" to={`/setup/history?v=${v.id}`}>Open</Link>
              <small>{v.author} · {when(v.createdAt)} · {plural(v.changes?.length ?? 0, 'change')}</small>
            </div>
          ))}
          {!versions.length && <div className="muted" style={{ fontSize: 13 }}>Nothing published yet. The first publish keeps today&apos;s setup as version 0.</div>}
        </section>
        <section className="su-card panel" aria-label="Quick builds">
          <div className="sec"><b>Quick builds</b></div>
          <div className="qa">
            <button type="button" onClick={() => navigate('/setup/modules/new')}><b><Plus size={14} aria-hidden="true" />New module</b><small>Lockers, collateral or anything you track</small></button>
            <button type="button" onClick={() => navigate('/setup/fields/deals?new=1')}><b><Plus size={14} aria-hidden="true" />New field</b><small>Formula, lookup, roll-up and 9 more kinds</small></button>
            <button type="button" onClick={() => navigate('/setup/fields/deals?tab=types')}><b><Plus size={14} aria-hidden="true" />Record type</b><small>Like Gold Loan inside Deals</small></button>
            <button type="button" onClick={() => navigate('/setup/rules?new=1')}><b><Plus size={14} aria-hidden="true" />Rule</b><small>Assign, block, warn on duplicates</small></button>
            <button type="button" onClick={() => navigate('/setup/import')}><b><Upload size={14} aria-hidden="true" />Import a file</b><small>CSV with column matching</small></button>
          </div>
        </section>
      </div>
    </>
  );
}
