import type { RoleDef, ScopeAction, ScopeLevel, User } from '../types';
import { getAllSync } from '../data/store';
import { scopesOf } from '../pages/setup/setupLogic';

/**
 * What the signed-in person's role lets them do in a module (fix batch 3, findings R3, R4, S9):
 * the same levels the server enforces, so screens hide what the role cannot do instead of
 * offering it and failing.
 */
type Who = Pick<User, 'role'> & { roleId?: string } | null | undefined;

export function myLevel(user: Who, module: string, action: ScopeAction): ScopeLevel {
  if (!user) return 'none';
  let roles: RoleDef[] = [];
  try { roles = getAllSync<RoleDef>('roleDefs'); } catch { roles = []; }
  const role = roles.find((r) => r.id === (user.roleId ?? `role-${user.role}`))
    ?? { id: `role-${user.role}`, name: user.role, description: '', isSystem: true, baseRole: user.role };
  // The sign-in tier always caps the role, as on the server.
  return scopesOf({ ...role, baseRole: role.baseRole ?? user.role }, module)[action];
}

export const iCan = (user: Who, module: string, action: ScopeAction) => myLevel(user, module, action) !== 'none';
