/**
 * Reports in the browser: talking to /api/reports, and one copy of the list every page reads. Results are never
 * kept: each opening works the report out again from the records as they are now.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { apiFetch } from '../../data/apiFetch';
import type { DashboardCard, DashboardLayout } from '../../types';
import type { Behind, ModuleInfo, Period, Report, ReportBody, Result } from './reportLogic';

interface State { loaded: boolean; failed: boolean; reports: Report[]; modules: ModuleInfo[]; canShare: boolean; canShareAll: boolean }
const EMPTY: State = { loaded: false, failed: false, reports: [], modules: [], canShare: false, canShareAll: false };
let state: State = EMPTY;
let loading: Promise<void> | null = null;
let turn = 0;
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const reportState = () => state;
export const useReports = () => useSyncExternalStore(subscribe, reportState, reportState);

export function loadReports(force = false): Promise<void> {
  if (loading && !force) return loading;
  const mine = ++turn;
  loading = apiFetch<Omit<State, 'loaded' | 'failed'>>('/reports')
    .then((r) => { if (mine === turn) set({ ...r, loaded: true, failed: false }); })
    .catch(() => { if (mine === turn) { set({ loaded: true, failed: true }); loading = null; } });
  return loading;
}
/** On sign-out: nothing of one person's reports carries over to the next. */
export function resetReports() { turn++; loading = null; set(EMPTY); }

/** Which report, and how to look at it: a saved one by id, or one still being made. */
export type Ask = { id: string; period?: Period; cmp?: boolean } | { report: ReportBody };
const post = <T,>(path: string, body: unknown) => apiFetch<T>(`/reports${path}`, { method: 'POST', body: JSON.stringify(body) });

export const reportsApi = {
  async create(body: ReportBody): Promise<Report> {
    const r = await post<Report>('', body);
    set({ reports: [...state.reports, r] });
    return r;
  },
  async save(id: string, body: ReportBody): Promise<Report> {
    const r = await apiFetch<Report>(`/reports/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) });
    set({ reports: state.reports.map((x) => (x.id === id ? r : x)) });
    return r;
  },
  async remove(id: string): Promise<void> {
    await apiFetch<void>(`/reports/${encodeURIComponent(id)}`, { method: 'DELETE' });
    set({ reports: state.reports.filter((x) => x.id !== id) });
  },
  run: (ask: Ask) => post<Result>('/run', ask),
  records: (ask: Ask, row: string | null, col: string | null, skip = 0) => post<Behind>('/records', { ...ask, row, col, skip }),
  export: (ask: Ask, what: 'totals' | 'records') => post<{ filename: string; rows: number; csv: string }>('/export', { ...ask, what }),
};

/** Works a report out, again whenever the question changes. The last answer stays up while the next one comes. */
export function useResult(ask: Ask | null, wait = 0): { res: Result | null; asked: Ask | null; error: string; busy: boolean; retry: () => void } {
  const [got, setGot] = useState<{ res: Result | null; asked: Ask | null; error: string }>({ res: null, asked: null, error: '' });
  const [busy, setBusy] = useState(true);
  const [again, setAgain] = useState(0);
  const key = JSON.stringify(ask);
  const first = useRef(true);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      reportsApi.run(ask).then(
        (res) => { if (live) { setGot({ res, asked: ask, error: '' }); setBusy(false); } },
        (e: Error) => { if (live) { setGot((g) => ({ ...g, error: e.message || 'The report could not be worked out.' })); setBusy(false); } },
      );
    }, first.current ? 0 : wait);
    first.current = false;
    return () => { live = false; clearTimeout(t); };
  }, [key, again]);
  return { ...got, busy, retry: () => setAgain((n) => n + 1) };
}

/* ---------- pins: a report on the Dashboard is a card called report:<id> ---------- */

export const REPORT_CARD = 'report:';
export const isReportCard = (id: string) => id.startsWith(REPORT_CARD);
export const reportOfCard = (id: string) => (isReportCard(id) ? state.reports.find((r) => r.id === id.slice(REPORT_CARD.length)) : undefined);
export const readLayout = async (): Promise<DashboardCard[] | null> => {
  const l = await apiFetch<{ mine: DashboardLayout | null; bank: DashboardLayout | null }>('/dashboard/layout');
  return l.mine?.cards ?? l.bank?.cards ?? null;
};
export const pinnedIn = (cards: DashboardCard[] | null) => (cards ?? []).filter((c) => isReportCard(c.id) && !c.hidden).map((c) => c.id.slice(REPORT_CARD.length));
/** Puts a report on this person's Dashboard, or takes it off, leaving the rest of the layout alone. */
export async function setPinned(id: string, on: boolean, clean: (c: DashboardCard[] | null) => DashboardCard[]): Promise<string[]> {
  const card = REPORT_CARD + id;
  const cards = clean(await readLayout()).filter((c) => c.id !== card);
  if (on) cards.push({ id: card, span: 6, rows: null, hidden: false });
  await apiFetch('/dashboard/layout', { method: 'PUT', body: JSON.stringify({ cards }) });
  return pinnedIn(cards);
}

export function download(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
