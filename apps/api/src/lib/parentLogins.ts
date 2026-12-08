import type { Store } from '../store';
import { isActiveRole } from '../context';

/**
 * A parent's access comes from two things together: the PARENT role (which carries the
 * OWN_CHILD grants) and guardian rows linked to their login (which say whose child). When
 * the last link goes, the role goes too, so nothing is left to widen later.
 *
 * Call inside `store.exclusive`, after the links have been changed. Returns the users whose
 * PARENT role was ended.
 */
export async function endParentRoleIfUnlinked(store: Store, userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const [guardians, userRoles] = await Promise.all([store.all('guardians'), store.all('user_roles')]);
  const now = new Date().toISOString();
  const ended: string[] = [];
  for (const userId of new Set(userIds)) {
    if (!userId || guardians.some((gd) => gd.userId === userId)) continue;
    const rows = userRoles.filter((r) => r.userId === userId && r.role === 'PARENT' && isActiveRole(r, now));
    for (const row of rows) await store.update('user_roles', row.id, { validTo: now });
    if (rows.length) ended.push(userId);
  }
  return ended;
}
