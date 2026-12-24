/**
 * The saved view a list page is on. A page calls this once, after its own useState calls (page tests count them),
 * puts `bar` above its list and works from `rows`. When the view shows as a table or board, `body` replaces the
 * page's own list; otherwise the page keeps its own look, tools and quick filters on the view's rows.
 */
import { ReactNode, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { getAllSync } from '../../data/store';
import type { PageLayout } from '../../types';
import { Ctx, Me, Rec, SavedView, VField, ViewBody, ViewModule, applyView, changed, layoutsOf, startView, teamOf, viewFields } from './viewLogic';
import { loadViews, session, subscribe, viewState, viewsApi, viewsFor } from './viewStore';
import { ViewBar } from './ViewBar';
import { type Selecting, ViewBoard, ViewTable } from './ViewBody';

export interface SavedViewState<T> {
  view: ViewBody; saved: SavedView; rows: T[]; bar: ReactNode; body: ReactNode | null;
  /** A layout id when the view keeps exactly one layout: New opens that layout's form. */
  newLayout: string | null;
  fields: VField[]; onSort: (f: string) => void;
}
/** What a page adds to the view's own table and board: ticking rows, and a stage board cards can be dragged on. */
export interface ViewParts { select?: Selecting; board?: (rows: Rec[]) => ReactNode }

export function useSavedView<T extends { id: string }>(mod: ViewModule, rows: T[], parts: ViewParts = {}): SavedViewState<T> {
  const { user } = useAuth();
  const [, setTick] = useState(0);
  const [pickedId, setPickedId] = useState<string | null>(session.last[mod] ?? null);
  const [draft, setDraftState] = useState<ViewBody | null>(session.drafts[mod] ?? null);
  useEffect(() => {
    const off = subscribe(() => setTick((t) => t + 1));
    loadViews();
    return off;
  }, []);

  const s = viewState();
  const me: Me = { id: user?.id ?? '', role: user?.role ?? 'viewer', roleId: user?.roleId, branchId: user?.branchId ?? null };
  const list = viewsFor(mod, me, s);
  const saved = (pickedId && list.find((v) => v.id === pickedId)) || startView(list, { last: session.last[mod], mine: s.prefs.defaults[mod], meId: me.id });
  const view: ViewBody = draft && session.last[mod] === saved.id ? draft : saved;
  if (s.loaded && session.last[mod] !== saved.id && saved) {
    // Once the person's views are in, the module stays on this view for the rest of the session.
    session.last[mod] = saved.id;
  }

  const fields = useMemo(() => viewFields(mod), [mod, s.loaded]);
  const ctx: Ctx = useMemo(() => ({ me, team: teamOf(me) }), [me.id, s.loaded]);
  const out = useMemo(() => applyView(view, fields, rows, ctx), [view, fields, rows, ctx]);

  const pick = (id: string) => {
    session.last[mod] = id;
    delete session.drafts[mod];
    setPickedId(id);
    setDraftState(null);
    viewsApi.used(id);
  };
  const setDraft = (next: ViewBody | null) => {
    const keep = next && changed(saved, next) ? next : null;
    session.last[mod] = saved.id;
    if (keep) session.drafts[mod] = keep; else delete session.drafts[mod];
    setDraftState(keep);
  };

  const one = view.layouts.length === 1 ? layoutsOf(mod).find((l) => l.name === view.layouts[0]) ?? getAllSync<PageLayout>('pageLayouts').find((l) => l.module === mod && l.name === view.layouts[0]) : undefined;
  const onSort = (f: string) => setDraft({ ...view, sort: { f, dir: view.sort.f === f && view.sort.dir === 'asc' ? 'desc' : 'asc' } });
  const body = view.show === 'table'
    ? <ViewTable view={view} fields={fields} rows={out as unknown as Rec[]} onSort={onSort} select={parts.select} />
    : view.show === 'board' ? parts.board && view.group === 'stage' ? parts.board(out as unknown as Rec[]) : <ViewBoard view={view} fields={fields} rows={out as unknown as Rec[]} /> : null;
  const bar = (
    <ViewBar
      mod={mod} me={me} list={list} saved={saved} view={view} fields={fields} count={out.length}
      dirty={view !== saved} rowsAll={rows as unknown as Rec[]} ctx={ctx}
      onPick={pick} onDraft={setDraft}
    />
  );
  return { view, saved, rows: out, bar, body, newLayout: one?.id ?? null, fields, onSort };
}
