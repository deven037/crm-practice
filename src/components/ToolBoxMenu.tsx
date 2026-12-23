import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ExternalLink, Wrench } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';

/** Setup screens are for admins; these few set-up pages stay open to the people who work in the module. */
const OPEN_TO_ALL = ['/setup/sla', '/setup/quote-settings'];
export const linksFor = (links: ToolBoxLink[], role: string | undefined) =>
  role === 'admin' ? links : links.filter((l) => !l.to.startsWith('/setup') || OPEN_TO_ALL.some((p) => l.to.startsWith(p)));

export interface ToolBoxLink {
  label: string;
  to: string;
  /** An address outside the app: opens in a new tab, for everyone. */
  out?: boolean;
}

/** The module's set-up shortcuts (rules, status codes, import, fields, layout) behind one button in the page header. */
export function ToolBoxMenu({ links: all }: { links: ToolBoxLink[] }) {
  // Setup pages are admin-only, so a rep is not offered links that end on "no permission" (re-test 2026-12-10).
  const { user } = useAuth();
  const links = linksFor(all, user?.role);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (links.length === 0) return null;
  return (
    <span className="toolbox-menu" ref={wrap}>
      <button type="button" className="btn" aria-haspopup="menu" aria-expanded={open} data-testid="toolbox-menu" onClick={() => setOpen((o) => !o)}>
        <Wrench size={16} /> ToolBox <ChevronDown size={14} />
      </button>
      {open && (
        <div className="toolbox-menu-pop" role="menu">
          {links.map((link) => link.out ? (
            <a key={link.to + link.label} href={link.to} target="_blank" rel="noopener noreferrer" role="menuitem" className="toolbox-menu-link" onClick={() => setOpen(false)}>
              {link.label} <ExternalLink size={13} aria-label="(opens in a new tab)" />
            </a>
          ) : (
            <Link key={link.to} to={link.to} role="menuitem" className="toolbox-menu-link" onClick={() => setOpen(false)}>
              {link.label}
            </Link>
          ))}
        </div>
      )}
    </span>
  );
}
