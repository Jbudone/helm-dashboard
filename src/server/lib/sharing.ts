import { inArray } from 'drizzle-orm';
import type { DB } from '../db';
import { users } from '../db/schema';
import type { AccessRole, UserRef } from '../../shared/types';
import { HttpError } from './core';

const RANK: Record<AccessRole, number> = { viewer: 1, editor: 2, owner: 3 };

export function assertRole(role: AccessRole | null, min: AccessRole, what: string): asserts role is AccessRole {
  // Hide the existence of things the caller cannot see at all.
  if (!role) throw new HttpError(404, `${what} not found`);
  if (RANK[role] < RANK[min]) {
    throw new HttpError(403, min === 'owner' ? `Only the owner can do that` : `You have view-only access`);
  }
}

export function userRefs(db: DB, ids: string[]): Map<string, UserRef> {
  const out = new Map<string, UserRef>();
  if (!ids.length) return out;
  const rows = db
    .select({ id: users.id, username: users.username, displayName: users.displayName })
    .from(users)
    .where(inArray(users.id, [...new Set(ids)]))
    .all();
  for (const r of rows) out.set(r.id, r);
  return out;
}

export const unknownUser = (id: string): UserRef => ({ id, username: 'unknown', displayName: 'Unknown user' });
