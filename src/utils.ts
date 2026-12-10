import { Deal, DealStage } from './types';
import { bankDate, bankMoney, bankTime } from './bankFormat';

/**
 * Stamps closeDate to now when a deal newly transitions into a closed stage
 * (from a non-closed previous stage) — without this, the dashboard's won-revenue
 * chart (which buckets by closeDate's month) never reflects a deal closed today,
 * since new/open deals default to a closeDate weeks in the future.
 */
export function autoCloseDate(previousStage: DealStage, deal: Deal): Deal {
  const wasClosed = previousStage.startsWith('Closed');
  const isClosed = deal.stage.startsWith('Closed');
  return !wasClosed && isClosed ? { ...deal, closeDate: new Date().toISOString() } : deal;
}

/** An amount in the bank's own currency and grouping (fix batch 3, Y7). */
export function formatCurrency(amount: number, cents = false): string {
  return bankMoney(amount, cents);
}

/** Rounds to the nearest cent — used to avoid compounding float error in quote line-item math. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function slugify(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function formatDate(iso: string | null | undefined): string {
  return bankDate(iso);
}

/** Date and clock time in the bank's time zone. */
export function formatDateTime(iso: string): string {
  return bankTime(iso, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function timeAgo(iso: string): string {
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(iso);
}

export function isOverdue(iso: string): boolean {
  return new Date(iso).getTime() < Date.now();
}

export function isDueToday(iso: string): boolean {
  return new Date(iso).toDateString() === new Date().toDateString();
}

export function initials(name: string): string {
  return name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export function classNames(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export function downloadCsv(filename: string, rows: (string | number)[][]) {
  const escapeCell = (cell: string | number) => {
    const s = String(cell);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((row) => row.map(escapeCell).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
