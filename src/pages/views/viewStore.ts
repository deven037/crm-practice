/**
 * Saved views in the browser: talking to /api/views and keeping one copy everyone on the page reads.
 * Also this session's memory: the view each module was last on and its unsaved changes (decision 4),
 * kept until the person leaves the module.
 */
import { apiFetch } from '../../data/apiFetch';
import { STANDARD_VIEWS, SavedView, ViewBody, ViewModule, Me, roleIdOf } from './viewLogic';

export interface ViewPrefs { defaults: Record<string, string>; used: Record<string, string> }
interface State {
  loaded: boolean; failed: boolean;
  views: SavedView[]; prefs: ViewPrefs; stdHidden: Record<string, string[]>;
  canShare: boolean; canShareAll: boolean;
}
const EMPTY: State = { loaded: false, failed: false, views: [], prefs: { defaults: {}, used: {} }, stdHidden: {}, canShare: false, canShareAll: false };
let state: State = EMPTY;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };

export const viewState = () => state;
export function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

const json = (body: unknown): RequestInit => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Loads the views once per sign-in. A failure leaves the standard views, so lists keep working. */
export function loadViews(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = apiFetch<Omit<State, 'loaded' | 'failed'>>('/views')
    .then((r) => set({ ...r, prefs: { defaults: r.prefs?.defaults ?? {}, used: r.prefs?.used ?? {} }, loaded: true, failed: false }))
    .catch(() => { set({ loaded: true, failed: true }); loading = null; });
  return loading;
}
/** On sign-out: nothing of one person's views carries over to the next. */
export function resetViews() { state = EMPTY; loading = null; session.last = {}; session.drafts = {}; listeners.forEach((l) => l()); }

/** Every view this person may pick in a module: standard ones (less those hidden from their role) then saved ones. */
export function viewsFor(mod: ViewModule, me: Me | null | undefined, s: State = state): SavedView[] {
  const role = me ? roleIdOf(me) : '';
  const admin = me?.role === 'admin';
  const std = STANDARD_VIEWS.filter((v) => v.mod === mod && (admin || !(s.stdHidden[v.id] ?? []).includes(role)));
  return [...std, ...s.views.filter((v) => v.mod === mod)];
}

export const viewsApi = {
  async create(body: ViewBody): Promise<SavedView> {
    const v = await apiFetch<SavedView>('/views', { method: 'POST', ...json(body) });
    set({ views: [...state.views, v] });
    return v;
  },
  async save(id: string, body: ViewBody): Promise<SavedView> {
    const v = await apiFetch<SavedView>(`/views/${encodeURIComponent(id)}`, { method: 'PUT', ...json(body) });
    set({ views: state.views.map((x) => (x.id === id ? v : x)) });
    return v;
  },
  async remove(id: string): Promise<void> {
    await apiFetch<void>(`/views/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const defaults = Object.fromEntries(Object.entries(state.prefs.defaults).filter(([, v]) => v !== id));
    set({ views: state.views.filter((x) => x.id !== id), prefs: { ...state.prefs, defaults } });
    for (const m of Object.keys(session.last)) if (session.last[m] === id) delete session.last[m];
  },
  async setDefault(mod: ViewModule, id: string | null): Promise<void> {
    const p = await apiFetch<ViewPrefs>('/views/prefs', { method: 'PUT', ...json({ mod, defaultId: id }) });
    set({ prefs: { defaults: p.defaults ?? {}, used: p.used ?? state.prefs.used } });
  },
  used(id: string) {
    set({ prefs: { ...state.prefs, used: { ...state.prefs.used, [id]: new Date().toISOString() } } });
    apiFetch<void>('/views/used', { method: 'POST', ...json({ id }) }).catch(() => undefined);
  },
  async hideStandard(id: string, roles: string[]): Promise<void> {
    const r = await apiFetch<{ stdHidden: Record<string, string[]> }>(`/views/standard/${encodeURIComponent(id)}`, { method: 'PUT', ...json({ hiddenFor: roles }) });
    set({ stdHidden: r.stdHidden });
  },
};

/* ---------- this session ---------- */

export const session: { last: Record<string, string>; drafts: Record<string, ViewBody | undefined> } = { last: {}, drafts: {} };
/** Unsaved changes last until the person leaves the module (opening one of its records keeps them). */
export function leaveModulesBut(mod: ViewModule | null) {
  for (const m of Object.keys(session.drafts)) if (m !== mod) delete session.drafts[m];
}
