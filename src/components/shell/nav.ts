import {
  Activity as ActivityIcon, BarChart3, Building2, CalendarDays, CheckSquare, Database, LayoutDashboard, Megaphone, Package, Receipt, Stamp, Target, Ticket, TrendingUp, User,
  type LucideIcon,
} from 'lucide-react';
import { type ModuleKey, moduleOf } from '../../modules';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** A module's line in the menu: its name and address come from the shared list. */
const item = (key: ModuleKey, icon: LucideIcon): NavItem => ({ to: moduleOf(key)!.path, label: moduleOf(key)!.name, icon });

/** The side menu. Setup, Profile settings and Log out live in the profile menu at the top right. */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Home',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/activity', label: 'Activity', icon: ActivityIcon },
      // Requests waiting for a decision, and the ones you asked for (finding D4).
      { to: '/approvals', label: 'Approvals', icon: Stamp },
    ],
  },
  {
    label: 'Customers',
    items: [
      item('leads', Target),
      item('contacts', User),
      item('accounts', Building2),
    ],
  },
  {
    label: 'Sales',
    items: [
      item('deals', TrendingUp),
      item('quotes', Receipt),
      item('products', Package),
      item('campaigns', Megaphone),
    ],
  },
  {
    label: 'Service',
    items: [
      item('tasks', CheckSquare),
      { to: '/calendar', label: 'Calendar', icon: CalendarDays },
      item('tickets', Ticket),
    ],
  },
  { label: 'Insights', items: [{ to: '/reports', label: 'Reports', icon: BarChart3 }, { to: '/data-studio', label: 'Data Studio', icon: Database }] },
];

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
  const [section = '', second] = pathname.split('/').filter(Boolean);
  if (!section || section === 'dashboard') return { group: 'Home', label: 'Dashboard', recordId: null, to: '/' };
  for (const group of NAV_GROUPS) {
    const item = group.items.find((i) => i.to === `/${section}`);
    if (item) {
      const recordId = second && second !== 'new' && !['data-studio', 'reports'].includes(section) ? second : null;
      return { group: group.label, label: item.label, recordId, to: item.to };
    }
  }
  return { group: null, label: OTHER_PAGES[section] ?? 'Page not found', recordId: null, to: `/${section}` };
}

/** A count stays readable in a narrow badge (the unread count on the bell). The side menu itself shows no counts. */
export const badgeText = (count: number) => (count > 99 ? '99+' : String(count));
