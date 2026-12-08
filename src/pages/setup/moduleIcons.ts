import { Building2, Box, FileText, Megaphone, Target, Ticket, TrendingUp, User, type LucideIcon } from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  leads: Target, contacts: User, accounts: Building2, deals: TrendingUp, quotes: FileText, products: Box, campaigns: Megaphone, tickets: Ticket,
};
export const moduleIcon = (m: string): LucideIcon => ICONS[m] ?? Box;
