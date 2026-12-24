/**
 * The side menu while you are in Setup (/setup pages): Setup's own index takes the place of the
 * module list, in the same look as the module list. The bank logo above it goes back to the Dashboard.
 * No counts beside the items (owner 2026-11-16: no numbers beside anything in the side menu).
 */
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight, Boxes, Clock, LayoutGrid, FileText, FlaskConical, History, Landmark, List, Map as MapIcon, Rows3, Search, Shield, Split, Trash2, Upload, Workflow, X,
  type LucideIcon,
} from 'lucide-react';
import { SidebarLink } from '../SidebarLink';
import { useSetup } from '../../pages/setup/SetupContext';
import { findSettings, indexEntries } from '../../pages/setup/setupLogic';

interface SetupItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Opens a page of its own rather than a Setup screen. */
  out?: boolean;
}

export const SETUP_MENU: { label: string; items: SetupItem[] }[] = [
  { label: 'Overview', items: [{ to: '/setup', label: 'Blueprint', icon: MapIcon }] },
  {
    label: 'Build',
    items: [
      { to: '/setup/modules', label: 'Modules', icon: Boxes },
      { to: '/setup/fields', label: 'Modules & fields', icon: Rows3 },
      { to: '/setup/picklists', label: 'Picklists & stages', icon: List },
      { to: '/setup/cards', label: 'Cards', icon: LayoutGrid },
      { to: '/setup/rules', label: 'Rules', icon: Split },
      { to: '/setup/autoflow', label: 'AutoFlow', icon: Workflow, out: true },
    ],
  },
  {
    label: 'People',
    items: [
      { to: '/setup/access', label: 'Users & roles', icon: Shield },
      { to: '/setup/branches', label: 'Branches & teams', icon: Landmark },
    ],
  },
  {
    label: 'Data',
    items: [
      { to: '/setup/import', label: 'Import', icon: Upload },
      { to: '/setup/documents', label: 'Documents', icon: FileText },
      { to: '/setup/history', label: 'History & audit', icon: History },
      { to: '/setup/bin', label: 'Recycle bin', icon: Trash2 },
    ],
  },
  {
    label: 'Bank',
    items: [
      { to: '/setup/bank', label: 'Bank profile', icon: Landmark, out: true },
      { to: '/setup/sla', label: 'SLA policies', icon: Clock, out: true },
      { to: '/setup/quote-settings', label: 'Quote settings', icon: FileText, out: true },
    ],
  },
  { label: 'Tools', items: [{ to: '/testcases', label: 'Test cases', icon: FlaskConical, out: true }] },
];

const testId = (label: string) => `setup-nav-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`;

export function SetupMenu({ collapsed, onNavigate }: { collapsed: boolean; onNavigate: () => void }) {
  const { settings, users, state } = useSetup();
  const [find, setFind] = useState('');
  const navigate = useNavigate();
  const box = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => findSettings(indexEntries(settings, users), find), [settings, users, find]);
  const go = (to: string) => { setFind(''); onNavigate(); navigate(to); };
  const draft = !!state?.dirty && state.changes.length > 0;

  return (
    <>
      {!collapsed && (
        <div className="nav-find">
          <label>
            <Search size={15} aria-hidden="true" />
            <input
              ref={box}
              value={find}
              onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) go(hits[0].to); if (e.key === 'Escape') setFind(''); }}
              placeholder="Find a setting"
              aria-label="Find a setting"
              autoComplete="off"
              data-testid="setup-find"
            />
            {find && <button type="button" aria-label="Clear" onClick={() => { setFind(''); box.current?.focus(); }}><X size={14} /></button>}
          </label>
          {find.trim() && (
            <div className="nav-find-hits" role="listbox" aria-label="Settings found">
              {hits.length ? hits.map((h, i) => (
                <button key={`${h.to}-${i}`} role="option" aria-selected={i === 0} onClick={() => go(h.to)}><b>{h.label}</b><small>{h.where}</small></button>
              )) : <div className="nav-find-none">Nothing by that name. Try a field, rule, role or picklist.</div>}
            </div>
          )}
        </div>
      )}
      {SETUP_MENU.map((group) => (
        <div key={group.label} className="nav-group">
          <div className="nav-group-label">{collapsed ? <span className="sr-only">{group.label}</span> : group.label}</div>
          {group.items.map((item) => (
            <SidebarLink
              key={item.to}
              to={item.to}
              label={item.label}
              icon={<item.icon size={18} />}
              collapsed={collapsed}
              end={item.to === '/setup'}
              onClick={onNavigate}
              testId={testId(item.label)}
              extra={
                item.to === '/setup' && draft ? <i className="nav-dot" title="Changes in draft" />
                  : item.out && !collapsed ? <ArrowUpRight size={13} className="nav-out" aria-hidden="true" /> : null
              }
            />
          ))}
        </div>
      ))}
    </>
  );
}
