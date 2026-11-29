import { and, eq, isNull, lt, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db';
import { costSources } from '../../db/schema';
import { type Actor, HttpError, assertWrite, newId, parse } from '../../lib/core';
import { seal, unseal } from '../../lib/secrets';
import type { CostSource } from '../../../shared/types';
import { providers } from './providers';

const amount = z.number().finite().min(-1e9).max(1e9).nullable();
const name = z.string().trim().min(1).max(60);
const key = z.string().trim().min(8).max(500);
const note = z.string().trim().max(300);

export const sourceInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['anthropic', 'openai', 'openrouter']), name, key }),
  z.object({ kind: z.literal('manual'), name, monthSpend: amount.default(null), balance: amount.default(null), note: note.default('') }),
]);
export const sourcePatch = z.object({
  name: name.optional(),
  key: key.optional(),
  monthSpend: amount.optional(),
  balance: amount.optional(),
  note: note.optional(),
});

type Row = typeof costSources.$inferSelect;
const toSource = (r: Row): CostSource => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  note: r.note,
  monthSpend: r.monthSpend,
  balance: r.balance,
  fetchedAt: r.fetchedAt,
  error: r.error,
});

const mine = (db: DB, actor: Actor, id: string) => {
  const row = db.select().from(costSources).where(and(eq(costSources.id, id), eq(costSources.userId, actor.user.id))).get();
  if (!row) throw new HttpError(404, 'Source not found');
  return row;
};

async function refreshRow(db: DB, row: Row) {
  if (row.kind === 'manual' || !row.secret) return;
  try {
    const reading = await providers[row.kind](unseal(row.secret));
    db.update(costSources).set({ ...reading, fetchedAt: Date.now(), error: null }).where(eq(costSources.id, row.id)).run();
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Request failed';
    db.update(costSources).set({ fetchedAt: Date.now(), error: message.slice(0, 300) }).where(eq(costSources.id, row.id)).run();
  }
}

export function listSources(db: DB, actor: Actor): CostSource[] {
  return db.select().from(costSources).where(eq(costSources.userId, actor.user.id)).orderBy(costSources.createdAt).all().map(toSource);
}

export async function addSource(db: DB, actor: Actor, input: unknown): Promise<CostSource> {
  assertWrite(actor);
  const body = parse(sourceInput, input);
  if (db.select({ id: costSources.id }).from(costSources).where(eq(costSources.userId, actor.user.id)).all().length >= 30) {
    throw new HttpError(400, 'Too many sources');
  }
  const id = newId();
  if (body.kind === 'manual') {
    db.insert(costSources)
      .values({ id, userId: actor.user.id, kind: 'manual', name: body.name, monthSpend: body.monthSpend, balance: body.balance, note: body.note, fetchedAt: Date.now() })
      .run();
  } else {
    db.insert(costSources).values({ id, userId: actor.user.id, kind: body.kind, name: body.name, secret: seal(body.key) }).run();
    await refreshRow(db, mine(db, actor, id));
  }
  return toSource(mine(db, actor, id));
}

export async function updateSource(db: DB, actor: Actor, id: string, input: unknown): Promise<CostSource> {
  assertWrite(actor);
  const row = mine(db, actor, id);
  const body = parse(sourcePatch, input);
  const patch: Partial<typeof costSources.$inferInsert> = {};
  if (body.name !== undefined) patch.name = body.name;
  if (row.kind === 'manual') {
    if (body.monthSpend !== undefined) patch.monthSpend = body.monthSpend;
    if (body.balance !== undefined) patch.balance = body.balance;
    if (body.note !== undefined) patch.note = body.note;
    if (Object.keys(patch).length) patch.fetchedAt = Date.now();
  } else if (body.key !== undefined) {
    patch.secret = seal(body.key);
  }
  if (Object.keys(patch).length) db.update(costSources).set(patch).where(eq(costSources.id, id)).run();
  if (patch.secret) await refreshRow(db, mine(db, actor, id));
  return toSource(mine(db, actor, id));
}

export function removeSource(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  mine(db, actor, id);
  db.delete(costSources).where(eq(costSources.id, id)).run();
}

export async function refreshMine(db: DB, actor: Actor): Promise<CostSource[]> {
  assertWrite(actor);
  const rows = db.select().from(costSources).where(eq(costSources.userId, actor.user.id)).all();
  await Promise.all(rows.map((r) => refreshRow(db, r)));
  return listSources(db, actor);
}

/** Background tick: re-read provider sources that are over an hour old. */
export async function refreshStale(db: DB) {
  const rows = db
    .select()
    .from(costSources)
    .where(and(ne(costSources.kind, 'manual'), or(isNull(costSources.fetchedAt), lt(costSources.fetchedAt, Date.now() - 3600_000))))
    .limit(20)
    .all();
  await Promise.all(rows.map((r) => refreshRow(db, r)));
  return rows.length;
}
