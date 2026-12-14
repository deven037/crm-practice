/** Setup › Cards: talking to /api/cards, and keeping the published cards everyone reads (cardDefs) current. */
import { apiFetch } from '../../data/apiFetch';
import { setCached } from '../../data/store';
import { CARD_PREFIX, CardBody, CardDef, LiveCard } from './cardLogic';

export const toLive = (defs: CardDef[]): LiveCard[] =>
  defs.filter((d) => d.published).map((d) => ({ ...d.published!, id: d.id, kind: `${CARD_PREFIX}${d.id}`, version: d.version }));

/** After a change in Setup, the rest of the app sees published cards without a reload. */
const refresh = (defs: CardDef[]) => { setCached('cardDefs', toLive(defs)); return defs; };

const json = (body: unknown): RequestInit => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const cardsApi = {
  list: () => apiFetch<CardDef[]>('/cards').then(refresh),
  get: (id: string) => apiFetch<CardDef>(`/cards/${encodeURIComponent(id)}`),
  create: (draft: CardBody) => apiFetch<CardDef>('/cards', { method: 'POST', ...json({ draft }) }),
  save: (id: string, draft: CardBody) => apiFetch<CardDef>(`/cards/${encodeURIComponent(id)}`, { method: 'PUT', ...json({ draft }) }),
  publish: (id: string, note: string) => apiFetch<CardDef>(`/cards/${encodeURIComponent(id)}/publish`, { method: 'POST', ...json({ note }) }),
  rollback: (id: string, version: number) => apiFetch<CardDef>(`/cards/${encodeURIComponent(id)}/rollback`, { method: 'POST', ...json({ version }) }),
  remove: (id: string) => apiFetch<void>(`/cards/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
