/** Records of the modules a bank made itself (Setup › Modules): what the list, form and record pages share. */
import { getAllSync } from '../../data/store';
import { ApiError } from '../../data/apiFetch';
import { myLevel } from '../../auth/myAccess';
import { isOwnKey, moduleOf } from '../../modules';
import { type OwnModule, type OwnStage, ownModule, stageOf } from '../../ownModule';
import { recordPath } from '../../utils/recordPath';
import { bankDate, bankMoney, num } from '../../bankFormat';
import { customText, lookupChoices } from '../../components/customFieldValue';
import type { CustomFieldDef, CustomFieldModule, OrgUnit, User } from '../../types';

export interface OwnRecord {
  id: string; module: string; name: string; stage: string | null; stageAt?: string | null;
  ownerId: string | null; branchId?: string | null; layoutName?: string | null; recordTypeId?: string | null;
  nextStep?: string; stageHistory?: { stage: string; at: string; by: string; reason?: string }[];
  createdAt: string; updatedAt?: string; customFields?: Record<string, unknown>;
  [key: string]: unknown;
}
type Who = Pick<User, 'id' | 'role' | 'roleId' | 'branchId'> | null | undefined;

export const defsOf = (module: string): CustomFieldDef[] => getAllSync<CustomFieldDef>('customFieldDefs').filter((d) => d.module === (module as CustomFieldModule));
export const valueOf = (r: Pick<OwnRecord, 'customFields'>, key: string): unknown => r.customFields?.[key];
export const textOf = (d: CustomFieldDef, r: Pick<OwnRecord, 'customFields'>): string => customText(d, valueOf(r, d.key));

/** The number or money field the module adds up: the one picked in the builder, else its first money field. */
export function sumField(m: OwnModule): CustomFieldDef | undefined {
  const defs = defsOf(m.id);
  return defs.find((d) => d.key === m.cfg.sum) ?? defs.find((d) => d.type === 'currency');
}
export const sumText = (d: CustomFieldDef, rows: OwnRecord[]): string => {
  const total = rows.reduce((t, r) => t + (Number(valueOf(r, d.key)) || 0), 0);
  return d.type === 'currency' ? bankMoney(total) : num(total);
};
export const plural = (m: Pick<OwnModule, 'one' | 'name'>, n: number) => `${n} ${(n === 1 ? m.one : m.name).toLowerCase()}`;

/** Its links to other modules' records, with the record each points at. */
export interface Linked { def: CustomFieldDef; id: string; name: string; to: string }
export function linksOf(m: OwnModule, r: Pick<OwnRecord, 'customFields'>): Linked[] {
  return defsOf(m.id).filter((d) => d.type === 'lookup' && d.target && d.target !== 'users').flatMap((def) => {
    const id = valueOf(r, def.key);
    const name = typeof id === 'string' && id ? lookupChoices(def).find((c) => c.value === id)?.label : undefined;
    return name ? [{ def, id: id as string, name, to: recordPath(def.target!, id as string) }] : [];
  });
}

export const userName = (id: string | null | undefined) => getAllSync<User>('users').find((u) => u.id === id)?.name ?? '';
export const queueName = (m: OwnModule) => `${m.name} team`;
export const ownerText = (m: OwnModule, r: Pick<OwnRecord, 'ownerId'>) => userName(r.ownerId) || (m.cfg.owner === 'team' ? queueName(m) : 'Nobody');
export const branchText = (id: string | null | undefined) => getAllSync<OrgUnit>('orgUnits').find((u) => u.id === id)?.name ?? '';

/** Whether this person's role reaches this record; the server decides, this only hides what it would refuse. */
export function mayOn(user: Who, m: OwnModule, r: Pick<OwnRecord, 'ownerId' | 'branchId'>, action: 'edit' | 'delete'): boolean {
  const level = myLevel(user, m.id, action);
  if (level === 'all') return true;
  if (level === 'none' || !user) return false;
  if (m.cfg.owner === 'none' && !m.cfg.branch) return true;
  if (r.ownerId === user.id) return true;
  if (!r.ownerId && m.cfg.owner === 'team' && action === 'edit') return !r.branchId || r.branchId === user.branchId;
  return level === 'branch' && !!user.branchId && r.branchId === user.branchId;
}
/** Managers and admins, as the server counts them (server/src/viewModel.ts isManager). */
export function isManager(user: Who): boolean {
  if (!user || user.role === 'viewer') return false;
  if (user.role === 'admin' || getAllSync<OrgUnit>('orgUnits').some((u) => u.managerId === user.id)) return true;
  const role = getAllSync<{ id: string; name: string }>('roleDefs').find((r) => r.id === (user.roleId ?? `role-${user.role}`));
  return !!role && /manager|head|lead/i.test(role.name);
}

const STAGE_COLORS: Record<OwnStage['kind'], string> = { open: '#c98a12', good: '#1f9d63', bad: '#5a6272' };
export const stageColor = (m: OwnModule, stage: string | null | undefined) => STAGE_COLORS[stageOf(m, stage)?.kind ?? 'open'];
export const isOpen = (m: OwnModule, r: Pick<OwnRecord, 'stage'>) => stageOf(m, r.stage)?.kind === 'open';
export const sameMonth = (iso: string, now = new Date()) => { const d = new Date(iso); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); };
export const dayText = (iso: string) => bankDate(iso);

/** Search, owner and stage above the list, on top of the view. */
export function quickFilter(m: OwnModule, rows: OwnRecord[], q: string, owner: string, stage: string): OwnRecord[] {
  const s = q.trim().toLowerCase();
  const defs = s ? defsOf(m.id) : [];
  return rows.filter((r) => (!owner || (owner === '~none' ? !r.ownerId : r.ownerId === owner)) && (!stage || r.stage === stage)
    && (!s || [r.name, r.stage, r.nextStep, ownerText(m, r), ...defs.map((d) => textOf(d, r))].some((x) => String(x ?? '').toLowerCase().includes(s))));
}

/** The values New starts with: the builder's own, then the record it was opened from. */
export function startValues(m: OwnModule, from?: { module: string; id: string }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of defsOf(m.id)) {
    const def = m.fields[d.key]?.def;
    if (def) {
      const now = new Date(), pad = (n: number) => String(n).padStart(2, '0');
      out[d.key] = d.type === 'date' && def === 'today' ? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
        : d.type === 'checkbox' ? def === 'true' : d.type === 'number' || d.type === 'currency' ? Number(def) : def;
    }
    if (from?.id && d.type === 'lookup' && d.target === from.module && !Object.values(out).includes(from.id)) out[d.key] = from.id;
  }
  return out;
}
/** Who New offers as the owner: the maker, one person, or nobody yet (each in turn, or the team's queue). */
export function startOwner(m: OwnModule, user: Who): string {
  if (m.cfg.owner !== 'one' || m.cfg.give === 'turns') return '';
  if (m.cfg.give === 'maker') return user?.id ?? '';
  return userName(m.cfg.give) ? m.cfg.give : user?.id ?? '';
}

/** What to say when the server refuses: sent for approval, its own words, or the fallback. */
export function failure(e: unknown, fallback: string): ['success' | 'error', string] {
  if (e instanceof ApiError && e.code === 'approval_needed') return ['success', `${e.message} You’ll find it in Approvals.`];
  if (e instanceof ApiError && e.status >= 400 && e.status < 500) return ['error', e.message];
  return ['error', fallback];
}

/** The bank's own modules with a link to this module, and the field that holds it. */
export function linkedModules(module: string): { m: OwnModule; keys: string[] }[] {
  const defs = getAllSync<CustomFieldDef>('customFieldDefs').filter((d) => isOwnKey(d.module) && d.type === 'lookup' && d.target === module);
  return [...new Set(defs.map((d) => String(d.module)))].flatMap((key) => {
    const m = ownModule(key);
    return m && !m.hidden && moduleOf(key) ? [{ m, keys: defs.filter((d) => String(d.module) === key).map((d) => d.key) }] : [];
  }).sort((a, b) => a.m.order - b.m.order);
}
