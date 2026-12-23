import {
  Activity as ActivityIcon, BarChart3, Building2, CalendarDays, CheckSquare, Database, LayoutDashboard, Megaphone, Package, Receipt, Stamp, Target, Ticket, TrendingUp, User,
  type LucideIcon,
} from 'lucide-react';
import { type ModuleDef, MODULE_GROUPS, allModuleDefs, moduleDefs } from '../../ownModule';
import { moduleOf } from '../../modules';
import { ownIcon } from '../../pages/setup/moduleIcons';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const ICONS: Record<string, LucideIcon> = {
  leads: Target, contacts: User, accounts: Building2, deals: TrendingUp, quotes: Receipt, products: Package, campaigns: Megaphone, tasks: CheckSquare, tickets: Ticket,
};
/** A module's line in the menu: its name and address come from the shared list. */
const item = (d: ModuleDef): NavItem => ({ to: moduleOf(d.id)?.path ?? `/${d.id}`, label: d.name, icon: d.own ? ownIcon(d.icon) : ICONS[d.id] });
const CALENDAR: NavItem = { to: '/calendar', label: 'Calendar', icon: CalendarDays };

/**
 * The side menu, as the bank set it in Setup › Modules: renamed, moved and hidden modules, and its own ones
 * (the server sends only those this person may open). Setup, Profile settings and Log out live in the profile menu.
 */
export function navGroups(): NavGroup[] {
  const all = allModuleDefs(moduleDefs()).filter((d) => !d.hidden);
  return [
    {
      label: 'Home',
      items: [
        { to: '/', label: 'Dashboard', icon: LayoutDashboard },
        { to: '/activity', label: 'Activity', icon: ActivityIcon },
        // Requests waiting for a decision, and the ones you asked for (finding D4).
        { to: '/approvals', label: 'Approvals', icon: Stamp },
      ],
    },
    // The calendar is where tasks and meetings show, so it follows Tasks.
    ...MODULE_GROUPS.map((label) => ({ label, items: all.filter((d) => d.group === label).flatMap((d) => (d.id === 'tasks' ? [item(d), CALENDAR] : [item(d)])) })).filter((g) => g.items.length),
    { label: 'Insights', items: [{ to: '/reports', label: 'Reports', icon: BarChart3 }, { to: '/data-studio', label: 'Data Studio', icon: Database }] },
  ];
}

/** Pages that are not in the side menu but still need a name in the top bar. */
const OTHER_PAGES: Record<string, string> = {
  setup: 'Setup',
  admin: 'Setup',
  search: 'Search',
  settings: 'Profile settings',
  testcases: 'Test cases',
  forbidden: 'No access',
  views: 'Views',
};

export interface PagePlace {
  group: string | null;
  label: string;
  /** Set on a single record's page, for example /leads/L-1. */
  recordId: string | null;
  to: string;
}

/** Where an address sits in the app: its menu group and page name, for the top bar. */
export function placeForPath(pathname: string): PagePlace {
  // A module the bank made is at /m/<name>; the rest of the address reads the same.
  const parts = pathname.split('/').filter(Boolean);
  const own = parts[0] === 'm' && parts.length > 1;
  const [section = '', second] = own ? [`m/${parts[1]}`, parts[2]] : parts;
  if (!section || section === 'dashboard') return { group: 'Home', label: 'Dashboard', recordId: null, to: '/' };
  for (const group of navGroups()) {
    const item = group.items.find((i) => i.to === `/${section}`);
    if (item) {
      const recordId = second && second !== 'new' && !['data-studio', 'reports'].includes(section) ? second : null;
      return { group: group.label, label: item.label, recordId, to: item.to };
    }
  }
  // Hidden from the menu, but its address still works.
  const hidden = allModuleDefs(moduleDefs()).find((d) => d.hidden && moduleOf(d.id)?.path === `/${section}`);
  if (hidden) return { group: hidden.group, label: hidden.name, recordId: second && second !== 'new' ? second : null, to: `/${section}` };
  return { group: null, label: OTHER_PAGES[section] ?? 'Page not found', recordId: null, to: `/${section}` };
}

/** A count stays readable in a narrow badge (the unread count on the bell). The side menu itself shows no counts. */
export const badgeText = (count: number) => (count > 99 ? '99+' : String(count));
