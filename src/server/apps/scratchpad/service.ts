import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db';
import { padMembers, pads, users } from '../../db/schema';
import { type Actor, HttpError, assertWrite, memberRole, newId, parse } from '../../lib/core';
import { assertRole, unknownUser, userRefs } from '../../lib/sharing';
import type { AccessRole, Member, Pad, PadSummary } from '../../../shared/types';

const MAX_CONTENT = 500_000;

export const padInput = z.object({
  title: z.string().trim().min(1).max(120).default('Untitled'),
  content: z.string().max(MAX_CONTENT).default(''),
});
export const padPatch = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  content: z.string().max(MAX_CONTENT).optional(),
  /** Text appended to the end of the pad; handy for agents logging notes. */
  append: z.string().max(MAX_CONTENT).optional(),
});

type PadRow = typeof pads.$inferSelect;

export function padRole(db: DB, userId: string, padId: string): AccessRole | null {
  const p = db.select({ ownerId: pads.ownerId }).from(pads).where(eq(pads.id, padId)).get();
  if (!p) return null;
  if (p.ownerId === userId) return 'owner';
  const m = db
    .select()
    .from(padMembers)
    .where(and(eq(padMembers.padId, padId), eq(padMembers.userId, userId)))
    .get();
  return m?.role ?? null;
}

function hydrate(db: DB, userId: string, rows: PadRow[], roles: Map<string, AccessRole>): Pad[] {
  if (!rows.length) return [];
  const memberRows = db
    .select()
    .from(padMembers)
    .where(
      inArray(
        padMembers.padId,
        rows.map((r) => r.id),
      ),
    )
    .all();
  const refs = userRefs(db, [...rows.map((r) => r.ownerId), ...memberRows.map((m) => m.userId)]);
  return rows.map((p) => ({
    id: p.id,
    title: p.title,
    excerpt: p.content.replace(/\s+/g, ' ').trim().slice(0, 160),
    content: p.content,
    updatedAt: p.updatedAt,
    createdAt: p.createdAt,
    owner: refs.get(p.ownerId) ?? unknownUser(p.ownerId),
    role: roles.get(p.id) ?? (p.ownerId === userId ? 'owner' : 'viewer'),
    members: memberRows
      .filter((m) => m.padId === p.id)
      .map((m): Member => ({ ...(refs.get(m.userId) ?? unknownUser(m.userId)), role: m.role })),
  }));
}

export function listPads(db: DB, actor: Actor): PadSummary[] {
  const roles = new Map<string, AccessRole>();
  for (const m of db.select().from(padMembers).where(eq(padMembers.userId, actor.user.id)).all()) {
    roles.set(m.padId, m.role);
  }
  for (const p of db.select({ id: pads.id }).from(pads).where(eq(pads.ownerId, actor.user.id)).all()) {
    roles.set(p.id, 'owner');
  }
  const ids = [...roles.keys()];
  if (!ids.length) return [];
  const rows = db.select().from(pads).where(inArray(pads.id, ids)).orderBy(desc(pads.updatedAt)).all();
  return hydrate(db, actor.user.id, rows, roles).map(({ content: _content, ...summary }) => summary);
}

export function getPad(db: DB, actor: Actor, id: string): Pad {
  const role = padRole(db, actor.user.id, id);
  assertRole(role, 'viewer', 'Pad');
  const row = db.select().from(pads).where(eq(pads.id, id)).get()!;
  return hydrate(db, actor.user.id, [row], new Map([[id, role]]))[0]!;
}

export function createPad(db: DB, actor: Actor, input: unknown): Pad {
  assertWrite(actor);
  const body = parse(padInput, input ?? {});
  const id = newId();
  db.insert(pads).values({ id, ownerId: actor.user.id, ...body }).run();
  return getPad(db, actor, id);
}

export function updatePad(db: DB, actor: Actor, id: string, input: unknown): Pad {
  assertWrite(actor);
  assertRole(padRole(db, actor.user.id, id), 'editor', 'Pad');
  const body = parse(padPatch, input);
  const patch: Partial<typeof pads.$inferInsert> = { updatedAt: Date.now() };
  if (body.title !== undefined) patch.title = body.title;
  if (body.content !== undefined) patch.content = body.content;
  if (body.append) {
    const base = body.content ?? db.select({ content: pads.content }).from(pads).where(eq(pads.id, id)).get()!.content;
    const next = base + (base && !base.endsWith('\n') ? '\n' : '') + body.append;
    if (next.length > MAX_CONTENT) throw new HttpError(400, 'Pad is full');
    patch.content = next;
  }
  db.update(pads).set(patch).where(eq(pads.id, id)).run();
  return getPad(db, actor, id);
}

export function deletePad(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  assertRole(padRole(db, actor.user.id, id), 'owner', 'Pad');
  db.delete(pads).where(eq(pads.id, id)).run();
}

export function setPadMember(db: DB, actor: Actor, id: string, userId: string, input: unknown): Pad {
  assertWrite(actor);
  assertRole(padRole(db, actor.user.id, id), 'owner', 'Pad');
  const { role } = parse(z.object({ role: memberRole }), input);
  if (userId === actor.user.id) throw new HttpError(400, 'You already own this pad');
  if (!db.select({ id: users.id }).from(users).where(eq(users.id, userId)).get()) {
    throw new HttpError(404, 'User not found');
  }
  db.insert(padMembers)
    .values({ padId: id, userId, role })
    .onConflictDoUpdate({ target: [padMembers.padId, padMembers.userId], set: { role } })
    .run();
  return getPad(db, actor, id);
}

export function removePadMember(db: DB, actor: Actor, id: string, userId: string) {
  assertWrite(actor);
  assertRole(padRole(db, actor.user.id, id), userId === actor.user.id ? 'viewer' : 'owner', 'Pad');
  db.delete(padMembers)
    .where(and(eq(padMembers.padId, id), eq(padMembers.userId, userId)))
    .run();
}
