/** Small pieces every Setup screen uses. */
import { ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { ScopeLevel } from '../../types';
import { initials, kindOf, LEVEL_NAME, levelIndex } from './setupLogic';

export function Switch({ on, onChange, label, disabled, testId }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; testId?: string }) {
  return (
    <button type="button" className="su-switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled} data-testid={testId} onClick={() => onChange(!on)} />
  );
}

/** A modal dialog, drawn over the page (in the .su3 scope so it gets Setup's look). */
export function Dialog({ title, onClose, children, foot, wide, testId }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean; testId?: string }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return createPortal(
    <div className="su3 su3-layer">
      <div className="su-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className={`su-dlg${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} data-testid={testId}>
          <div className="dlg-head"><h3>{title}</h3><button type="button" className="btn btn-ghost sq" aria-label="Close" onClick={onClose}><X size={16} /></button></div>
          <div className="dlg-body">{children}</div>
          {foot && <div className="dlg-foot">{foot}</div>}
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * A text box that changes the draft only when the value is good: on Enter or when it loses focus.
 * While typing an empty or bad value it shows the problem instead of saving it.
 */
export function CommitInput({ value, onCommit, check, label, className, mono, testId, placeholder, disabled, title, live }: {
  value: string; onCommit: (v: string) => void; check?: (v: string) => string | null; label: string; className?: string; mono?: boolean; testId?: string; placeholder?: string;
  disabled?: boolean; title?: string;
  /** Save a moment after typing stops, not only on leaving the box (fix batch 4, F17). */
  live?: boolean;
}) {
  const [text, setText] = useState(value);
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { if (!focused.current) setText(value); }, [value]);
  const problem = check ? check(text) : null;
  const commit = () => {
    if (problem) { setText(value); return; }
    if (text.trim() !== value) onCommit(text.trim());
  };
  return (
    <span className={`su-ci${className ? ` ${className}` : ''}${problem ? ' bad' : ''}`}>
      <input
        className={mono ? 'mono' : undefined}
        aria-label={label}
        aria-invalid={Boolean(problem)}
        data-testid={testId}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        title={title}
        onFocus={() => { focused.current = true; }}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          if (live) {
            clearTimeout(timer.current);
            timer.current = setTimeout(() => { if (!(check && check(next)) && next.trim() && next.trim() !== value) onCommit(next.trim()); }, 600);
          }
        }}
        onBlur={() => { clearTimeout(timer.current); focused.current = false; commit(); }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setText(value); } }}
      />
      {problem && <span className="err" role="alert">{problem}</span>}
    </span>
  );
}

export function KindTag({ type, showName = true }: { type: string; showName?: boolean }) {
  const k = kindOf(type);
  return <span className="ty" style={{ ['--c' as string]: k.color }}><i>{k.glyph}</i>{showName && k.name}</span>;
}

export function LevelCell({ level, onClick, label, disabled, testId }: { level: ScopeLevel; onClick?: () => void; label: string; disabled?: boolean; testId?: string }) {
  const n = levelIndex(level);
  return (
    <button type="button" className="pc" data-l={n} aria-label={`${label}: ${LEVEL_NAME[level]}`} disabled={disabled} onClick={onClick} data-testid={testId}>
      <i>{[1, 2, 3].map((k) => <b key={k} className={k <= n ? 'on' : ''} />)}</i>{LEVEL_NAME[level]}
    </button>
  );
}

export const Avatar = ({ name, small }: { name: string; small?: boolean }) => <i className={`av soft${small ? ' sm' : ''}`} aria-hidden="true">{initials(name)}</i>;

export function ScreenHead({ eyebrow, title, text, actions }: { eyebrow: string; title: string; text: string; actions?: ReactNode }) {
  return (
    <div className="su-h">
      <div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2><p>{text}</p></div>
      {actions && <div className="acts">{actions}</div>}
    </div>
  );
}
