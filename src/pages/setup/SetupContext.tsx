/**
 * Setup 3.0: the draft every Setup screen edits. Changes apply on screen at once and are saved to
 * the server's private draft half a second later; "Review & publish" makes them live for the bank.
 */
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../data/apiFetch';
import { initStore, showDraftModules } from '../../data/store';
import { useToast } from '../../components/Toast';
import type { SetupSnapshot, User } from '../../types';
import * as api from './setupApi';
import { dropChange as dropOne } from './setupLogic';

const SAVE_DELAY = 500;

export interface SetupCtx {
  state: api.DraftState | null;
  settings: SetupSnapshot;
  failed: string | null;
  saving: boolean;
  /** Change the draft: apply now, save shortly. */
  edit: (change: (s: SetupSnapshot) => SetupSnapshot) => void;
  discard: () => Promise<void>;
  publish: (note: string) => Promise<api.SetupVersionMeta | null>;
  restore: (versionId: string) => Promise<void>;
  drop: (c: api.SetupChange) => void;
  reload: () => Promise<void>;
  versions: api.SetupVersionMeta[];
  users: User[];
  refreshUsers: () => Promise<void>;
  /** Bumps after every save, so screens re-read derived data (fields, usage). */
  savedAt: number;
}

const EMPTY: SetupSnapshot = { modules: [], statusCodeSets: [], customFieldDefs: [], recordTypes: [], roleDefs: [], orgUnits: [], setupRules: [] };
const Ctx = createContext<SetupCtx | null>(null);

export function useSetup(): SetupCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSetup outside SetupProvider');
  return c;
}

/** The Setup context when one is open (the side menu on /setup pages), otherwise null. */
export function useSetupMaybe(): SetupCtx | null {
  return useContext(Ctx);
}

export function SetupProvider({ children }: { children: ReactNode }) {
  const { push } = useToast();
  const [state, setState] = useState<api.DraftState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [versions, setVersions] = useState<api.SetupVersionMeta[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [savedAt, setSavedAt] = useState(0);
  // The settings on screen (ahead of the server while a save waits) and the revision to save against.
  const local = useRef<SetupSnapshot | null>(null);
  const revision = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  const again = useRef(false);

  const take = useCallback((s: api.DraftState, keepLocal = false) => {
    revision.current = s.revision;
    if (!keepLocal) local.current = s.settings;
    setState({ ...s, settings: local.current ?? s.settings });
  }, []);

  const reload = useCallback(async () => {
    try {
      const [d, v] = await Promise.all([api.getDraft(), api.listVersions()]);
      take(d);
      setVersions(v);
      setFailed(null);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'Setup could not be loaded.');
    }
  }, [take]);

  const refreshUsers = useCallback(async () => {
    try { setUsers(await api.listUsers()); } catch { /* the People tab shows its own error */ }
  }, []);

  useEffect(() => { void reload(); void refreshUsers(); }, [reload, refreshUsers]);

  const save = useCallback(async () => {
    if (!local.current) return;
    if (inFlight.current) { again.current = true; return; }
    inFlight.current = true;
    setSaving(true);
    const sent = local.current;
    try {
      const res = await api.saveDraft(revision.current, sent);
      // Edits made while this save was on its way stay on screen and go in the next save.
      take(res, local.current !== sent);
      setSavedAt(Date.now());
    } catch (e) {
      if (e instanceof ApiError && e.code === 'stale_revision') {
        push('error', 'Setup was changed somewhere else, so it was reloaded. Make your last change again.');
        await reload();
      } else {
        push('error', e instanceof Error ? e.message : 'The change could not be saved.');
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
      if (again.current) { again.current = false; void save(); }
    }
  }, [push, reload, take]);

  const edit = useCallback((change: (s: SetupSnapshot) => SetupSnapshot) => {
    const base = local.current ?? EMPTY;
    const next = change(structuredClone(base));
    local.current = next;
    setState((s) => (s ? { ...s, settings: next, dirty: true } : s));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_DELAY);
  }, [save]);

  /** Waits for a pending save, so publish and discard act on what is on screen. */
  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; await save(); }
    while (inFlight.current) await new Promise((r) => setTimeout(r, 50));
  }, [save]);

  const discard = useCallback(async () => {
    await flush();
    try {
      await api.discardDraft(revision.current);
      await reload();
      push('success', 'Draft discarded. Setup is as it was.');
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'The draft could not be discarded.');
    }
  }, [flush, push, reload]);

  const publish = useCallback(async (note: string) => {
    await flush();
    try {
      const v = await api.publishDraft(revision.current, note);
      await reload();
      // Every screen of the app reads fields, picklists and rules from the boot cache.
      await initStore().catch(() => undefined);
      push('success', `Published version ${v.number}. Everyone gets it on their next page load.`);
      return v;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'setup_problems') {
        await reload();
        push('error', e.message);
      } else push('error', e instanceof Error ? e.message : 'Publishing failed.');
      return null;
    }
  }, [flush, push, reload]);

  const restore = useCallback(async (versionId: string) => {
    await flush();
    try {
      take(await api.restoreVersion(versionId, revision.current));
      push('success', 'That version is now in the draft. Review and publish it to roll back.');
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'The version could not be restored.');
    }
  }, [flush, push, take]);

  const drop = useCallback((c: api.SetupChange) => {
    const live = state?.live;
    if (!live) return;
    edit((s) => dropOne(s, live, c));
  }, [edit, state?.live]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // Setup names and lists modules as the draft has them; the rest of the app keeps the published ones.
  showDraftModules(state?.settings.modules ?? null);
  useEffect(() => () => showDraftModules(null), []);

  const value: SetupCtx = {
    state, settings: state?.settings ?? EMPTY, failed, saving, edit, discard, publish, restore, drop, reload, versions, users, refreshUsers, savedAt,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
