import { Box, Boxes, Building2, Car, CheckSquare, CreditCard, FileText, Home, KeyRound, Megaphone, Plus, ShieldCheck, Smartphone, Star, Target, Ticket, TrendingUp, User, type LucideIcon } from 'lucide-react';
import { ownModule } from '../../ownModule';

const ICONS: Record<string, LucideIcon> = {
  leads: Target, contacts: User, accounts: Building2, deals: TrendingUp, quotes: FileText, products: Box, campaigns: Megaphone, tickets: Ticket, tasks: CheckSquare, modules: Boxes,
};
/** The icons a bank can give a module of its own (Setup › Modules, step 1). */
export const OWN_ICONS: Record<string, LucideIcon> = { key: KeyRound, shield: ShieldCheck, file: FileText, home: Home, car: Car, card: CreditCard, box: Box, phone: Smartphone, star: Star };
export const ownIcon = (name: string): LucideIcon => OWN_ICONS[name] ?? (name === 'plus' ? Plus : Box);
export const moduleIcon = (m: string): LucideIcon => { const own = ownModule(m); return own ? ownIcon(own.icon) : ICONS[m] ?? Box; };
