/** Small pieces every Data Studio screen uses. */
import { CSSProperties, ReactNode, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight, Box, Building2, Cloud, Cpu, FileSpreadsheet, FileText, Inbox, Megaphone, Target, Ticket, TrendingUp, User, X,
} from 'lucide-react';
import type { PipelineConfig, RunStatus } from './dsApi';
import { moduleMeta } from './dsLogic';
import { ownIcon } from '../setup/moduleIcons';
import { bankLocale } from '../../bankFormat';

const ICONS: Record<string, typeof Target> = { target: Target, user: User, building: Building2, deal: TrendingUp, ticket: Ticket, mega: Megaphone, box: Box, file: FileText };

/** GitHub's mark (lucide has none). */
export function GitHubIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
    </svg>
  );
}

/** A module's coloured icon tile. */
export function ModIcon({ module, small, size }: { module: string; small?: boolean; size?: number }) {
  const meta = moduleMeta(module);
  const Icon = ICONS[meta.icon] ?? ownIcon(meta.icon);
  return <span className={`ds-ic${small ? ' sm' : ''}`} style={{ '--c': meta.color } as CSSProperties}><Icon size={size ?? (small ? 14 : 17)} aria-hidden="true" /></span>;
}

export const cssVars = (vars: Record<string, string | number>) => vars as CSSProperties;

export function Pill({ tone, children, color }: { tone?: 'ok' | 'run' | 'bad' | 'wait' | 'warn'; children: ReactNode; color?: string }) {
  return <span className={`ds-pill${tone ? ` ${tone}` : ''}`} style={color ? cssVars({ '--c': color }) : undefined}><i />{children}</span>;
}

export function StatusPill({ status }: { status: RunStatus }) {
  if (status === 'complete') return <Pill tone="ok">Report ready</Pill>;
  if (status === 'failed') return <Pill tone="bad">Failed</Pill>;
  return <Pill tone="run">{status === 'queued' ? 'Queued' : 'Running'}</Pill>;
}

/** A modal dialog, drawn over the page (in the .ds3 scope so it gets Data Studio's look). */
export function Dialog({ title, onClose, children, foot, width = 500, testId }: { title: string; onClose: () => void; children: ReactNode; foot: ReactNode; width?: number; testId?: string }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return createPortal(
    <div className="ds3 ds3-layer">
      <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="dlg" role="dialog" aria-modal="true" aria-label={title} data-testid={testId} style={{ width: `min(${width}px, 100%)` }}>
          <div className="dlg-head"><h3>{title}</h3><button type="button" className="btn btn-ghost sq" aria-label="Close" onClick={onClose}><X size={16} /></button></div>
          <div className="dlg-body">{children}</div>
          <div className="dlg-foot">{foot}</div>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** The card at the top of Data Studio: which repository analyses the data, how, and its limits. */
export function PipelineCard({ config }: { config: PipelineConfig | null }) {
  const on = Boolean(config?.ready);
  // Bank staff see what happens, not where it runs (H4): only admins get the repository.
  const tech = Boolean(config?.repository);
  return (
    <section className="ds-card pipe" aria-label="Analysis pipeline" data-testid="ds-pipeline">
      <span className="gh">{tech ? <GitHubIcon size={24} /> : <Cloud size={24} aria-hidden="true" />}</span>
      <div style={{ minWidth: 0 }}>
        <h3>Analysis pipeline {config === null ? <Pill tone="wait">Checking</Pill> : <Pill tone={on ? 'ok' : 'wait'}>Cloud</Pill>}</h3>
        {tech ? (
          <div className="repo">
            <span>Repo <b>{config?.repository}</b></span>
            <span>Branch <b>{config?.ref ?? '—'}</b></span>
            <span>Script <b>{config?.script ?? 'analysis.py'}</b></span>
          </div>
        ) : <p className="muted" style={{ margin: '4px 0 8px', fontSize: 14 }}>Your data is cleaned and analysed in the bank's secure cloud service, and the report comes back here.</p>}
        <div className="flow">
          <span><FileSpreadsheet size={13} aria-hidden="true" />Dataset from the CRM</span><i><ArrowRight size={12} aria-hidden="true" /></i>
          <span><Cloud size={13} aria-hidden="true" />{tech ? 'GitHub Actions runner' : 'Secure cloud service'}</span><i><ArrowRight size={12} aria-hidden="true" /></i>
          <span><Cpu size={13} aria-hidden="true" />Clean + analyse</span><i><ArrowRight size={12} aria-hidden="true" /></i>
          <span><Inbox size={13} aria-hidden="true" />Report back here</span>
        </div>
      </div>
      <div className="limits">
        <span>Up to <b>{(config?.max_rows ?? 50_000).toLocaleString(bankLocale())}</b> rows</span>
        <span>Up to <b>{Math.round((config?.max_dataset_bytes ?? 20 * 1048576) / 1048576)} MB</b></span>
        <span><b>{config?.runs_per_hour ?? 10}</b> runs an hour</span>
        <span>Cleaned data kept <b>{config?.artifact_days ?? 90} days</b></span>
      </div>
    </section>
  );
}
