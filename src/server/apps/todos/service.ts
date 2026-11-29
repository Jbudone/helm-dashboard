import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db';
import { projectMembers, projects, todos, users } from '../../db/schema';
import { type Actor, HttpError, assertWrite, hexColor, memberRole, newId, parse } from '../../lib/core';
import { assertRole, unknownUser, userRefs } from '../../lib/sharing';
import type { AccessRole, Member, Project, Todo } from '../../../shared/types';

const PALETTE = ['#4fd6ee', '#a58bff', '#ffb454', '#5ee6a0', '#ff8fd0', '#ff6b7a'];

const dueDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const projectInput = z.object({
  name: z.string().trim().min(1).max(80),
  color: hexColor.optional(),
});
export const projectPatch = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  color: hexColor.optional(),
  archived: z.boolean().optional(),
});
export const todoInput = z.object({
  title: z.string().trim().min(1).max(500),
  priority: z.number().int().min(1).max(3).default(3),
  dueDate: dueDate.nullable().default(null),
  footnotes: z.string().max(10_000).default(''),
});
export const todoPatch = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  priority: z.number().int().min(1).max(3).optional(),
  dueDate: dueDate.nullable().optional(),
  footnotes: z.string().max(10_000).optional(),
  done: z.boolean().optional(),
  projectId: z.string().optional(),
});

type TodoRow = typeof todos.$inferSelect;
const toTodo = (t: TodoRow): Todo => ({
  id: t.id,
  projectId: t.projectId,
  title: t.title,
  priority: t.priority as 1 | 2 | 3,
  dueDate: t.dueDate,
  footnotes: t.footnotes,
  done: t.done,
  doneAt: t.doneAt,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

/** Map of projectId -> the caller's role, for every project they can see. */
function accessMap(db: DB, userId: string): Map<string, AccessRole> {
  const map = new Map<string, AccessRole>();
  for (const m of db.select().from(projectMembers).where(eq(projectMembers.userId, userId)).all()) {
    map.set(m.projectId, m.role);
  }
  for (const p of db.select({ id: projects.id }).from(projects).where(eq(projects.ownerId, userId)).all()) {
    map.set(p.id, 'owner');
  }
  return map;
}

export function projectRole(db: DB, userId: string, projectId: string): AccessRole | null {
  const p = db.select({ ownerId: projects.ownerId }).from(projects).where(eq(projects.id, projectId)).get();
  if (!p) return null;
  if (p.ownerId === userId) return 'owner';
  const m = db
    .select()
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
    .get();
  return m?.role ?? null;
}

export function listProjects(db: DB, actor: Actor): Project[] {
  const access = accessMap(db, actor.user.id);
  const ids = [...access.keys()];
  if (!ids.length) return [];
  const rows = db.select().from(projects).where(inArray(projects.id, ids)).orderBy(asc(projects.createdAt)).all();
  const memberRows = db.select().from(projectMembers).where(inArray(projectMembers.projectId, ids)).all();
  const refs = userRefs(db, [...rows.map((r) => r.ownerId), ...memberRows.map((m) => m.userId)]);
  const counts = new Map<string, { open: number; total: number }>();
  for (const t of db
    .select({ projectId: todos.projectId, done: todos.done })
    .from(todos)
    .where(inArray(todos.projectId, ids))
    .all()) {
    const c = counts.get(t.projectId) ?? { open: 0, total: 0 };
    c.total++;
    if (!t.done) c.open++;
    counts.set(t.projectId, c);
  }
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    archived: p.archived,
    createdAt: p.createdAt,
    owner: refs.get(p.ownerId) ?? unknownUser(p.ownerId),
    role: access.get(p.id)!,
    members: memberRows
      .filter((m) => m.projectId === p.id)
      .map((m): Member => ({ ...(refs.get(m.userId) ?? unknownUser(m.userId)), role: m.role })),
    openCount: counts.get(p.id)?.open ?? 0,
    totalCount: counts.get(p.id)?.total ?? 0,
  }));
}

export function getProject(db: DB, actor: Actor, id: string): Project {
  const p = listProjects(db, actor).find((x) => x.id === id);
  if (!p) throw new HttpError(404, 'Project not found');
  return p;
}

export function createProject(db: DB, actor: Actor, input: unknown): Project {
  assertWrite(actor);
  const body = parse(projectInput, input);
  const n = db.select({ id: projects.id }).from(projects).where(eq(projects.ownerId, actor.user.id)).all().length;
  const id = newId();
  db.insert(projects)
    .values({ id, ownerId: actor.user.id, name: body.name, color: body.color ?? PALETTE[n % PALETTE.length]! })
    .run();
  return getProject(db, actor, id);
}

export function updateProject(db: DB, actor: Actor, id: string, input: unknown): Project {
  assertWrite(actor);
  assertRole(projectRole(db, actor.user.id, id), 'owner', 'Project');
  const body = parse(projectPatch, input);
  if (Object.keys(body).length) db.update(projects).set(body).where(eq(projects.id, id)).run();
  return getProject(db, actor, id);
}

export function deleteProject(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  assertRole(projectRole(db, actor.user.id, id), 'owner', 'Project');
  db.delete(projects).where(eq(projects.id, id)).run();
}

export function setProjectMember(db: DB, actor: Actor, id: string, userId: string, input: unknown): Project {
  assertWrite(actor);
  assertRole(projectRole(db, actor.user.id, id), 'owner', 'Project');
  const { role } = parse(z.object({ role: memberRole }), input);
  if (userId === actor.user.id) throw new HttpError(400, 'You already own this project');
  if (!db.select({ id: users.id }).from(users).where(eq(users.id, userId)).get()) {
    throw new HttpError(404, 'User not found');
  }
  db.insert(projectMembers)
    .values({ projectId: id, userId, role })
    .onConflictDoUpdate({ target: [projectMembers.projectId, projectMembers.userId], set: { role } })
    .run();
  return getProject(db, actor, id);
}

/** The owner can remove anyone; a member can remove themselves (leave). */
export function removeProjectMember(db: DB, actor: Actor, id: string, userId: string) {
  assertWrite(actor);
  const role = projectRole(db, actor.user.id, id);
  assertRole(role, userId === actor.user.id ? 'viewer' : 'owner', 'Project');
  db.delete(projectMembers)
    .where(and(eq(projectMembers.projectId, id), eq(projectMembers.userId, userId)))
    .run();
}

export function listTodos(db: DB, actor: Actor, filter: { projectId?: string; done?: boolean } = {}): Todo[] {
  const access = accessMap(db, actor.user.id);
  let ids = [...access.keys()];
  if (filter.projectId) {
    if (!access.has(filter.projectId)) throw new HttpError(404, 'Project not found');
    ids = [filter.projectId];
  }
  if (!ids.length) return [];
  const where = [inArray(todos.projectId, ids)];
  if (filter.done !== undefined) where.push(eq(todos.done, filter.done));
  return db
    .select()
    .from(todos)
    .where(and(...where))
    .orderBy(asc(todos.done), asc(todos.priority), asc(todos.createdAt))
    .all()
    .map(toTodo);
}

function loadTodo(db: DB, actor: Actor, id: string, min: AccessRole): TodoRow {
  const t = db.select().from(todos).where(eq(todos.id, id)).get();
  const role = t ? projectRole(db, actor.user.id, t.projectId) : null;
  assertRole(role, min, 'Todo');
  return t!;
}

export const getTodo = (db: DB, actor: Actor, id: string): Todo => toTodo(loadTodo(db, actor, id, 'viewer'));

export function createTodo(db: DB, actor: Actor, projectId: string, input: unknown): Todo {
  assertWrite(actor);
  assertRole(projectRole(db, actor.user.id, projectId), 'editor', 'Project');
  const body = parse(todoInput, input);
  const id = newId();
  db.insert(todos).values({ id, projectId, createdBy: actor.user.id, ...body }).run();
  return toTodo(db.select().from(todos).where(eq(todos.id, id)).get()!);
}

export function updateTodo(db: DB, actor: Actor, id: string, input: unknown): Todo {
  assertWrite(actor);
  const current = loadTodo(db, actor, id, 'editor');
  const body = parse(todoPatch, input);
  const patch: Partial<typeof todos.$inferInsert> = { ...body, updatedAt: Date.now() };
  if (body.projectId && body.projectId !== current.projectId) {
    assertRole(projectRole(db, actor.user.id, body.projectId), 'editor', 'Project');
  }
  if (body.done !== undefined && body.done !== current.done) patch.doneAt = body.done ? Date.now() : null;
  db.update(todos).set(patch).where(eq(todos.id, id)).run();
  return toTodo(db.select().from(todos).where(eq(todos.id, id)).get()!);
}

export function deleteTodo(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  loadTodo(db, actor, id, 'editor');
  db.delete(todos).where(eq(todos.id, id)).run();
}
