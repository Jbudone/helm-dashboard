import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db';
import { codeburnDevices } from '../../db/schema';
import { type Actor, HttpError, assertWrite, newId, parse } from '../../lib/core';
import type { BurnDevice, BurnPeriod, BurnPeriodKey, BurnSummary } from '../../../shared/types';

const num = z.number().finite().nonnegative();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const name = z.string().trim().min(1).max(200);

const period = z.object({
  cost: num,
  calls: num,
  sessions: num,
  tokens: z.object({ input: num, output: num, cacheRead: num, cacheWrite: num }),
  daily: z.array(z.object({ date, cost: num, calls: num })).max(100),
  models: z.array(z.object({ name, cost: num, calls: num, tokens: num })).max(200),
  projects: z.array(z.object({ name, cost: num, calls: num })).max(500),
});

const amount = num.nullable().default(null);

/** What `collectors/codeburn-push.mjs` sends. */
export const burnPush = z.object({
  version: z.literal(1),
  device: z.string().trim().min(1).max(80),
  localDate: date,
  generatedAt: z.number().int().positive(),
  codeburnVersion: z.string().max(40).nullable().default(null),
  currency: z.string().trim().min(1).max(8).default('USD'),
  budget: z.object({ daily: amount, weekly: amount, monthly: amount }).nullable().default(null),
  periods: z.object({ today: period, week: period, '30days': period, month: period }),
});
type BurnPush = z.infer<typeof burnPush>;

const KEYS: BurnPeriodKey[] = ['today', 'week', '30days', 'month'];
const emptyPeriod = (): BurnPeriod => ({
  cost: 0,
  calls: 0,
  sessions: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  daily: [],
  models: [],
  projects: [],
});

type Row = typeof codeburnDevices.$inferSelect;
const toDevice = (r: Row, p: BurnPush): BurnDevice => ({
  id: r.id,
  name: r.name,
  generatedAt: r.generatedAt,
  receivedAt: r.receivedAt,
  codeburnVersion: p.codeburnVersion,
  localDate: p.localDate,
});

/** Stores the latest snapshot for one of the caller's machines, replacing its previous one. */
export function ingest(db: DB, actor: Actor, input: unknown): BurnDevice {
  assertWrite(actor);
  const body = parse(burnPush, input);
  const payload = JSON.stringify(body);
  db.insert(codeburnDevices)
    .values({ id: newId(), userId: actor.user.id, name: body.device, payload, generatedAt: body.generatedAt })
    .onConflictDoUpdate({
      target: [codeburnDevices.userId, codeburnDevices.name],
      set: { payload, generatedAt: body.generatedAt, receivedAt: Date.now() },
    })
    .run();
  const row = db
    .select()
    .from(codeburnDevices)
    .where(and(eq(codeburnDevices.userId, actor.user.id), eq(codeburnDevices.name, body.device)))
    .get()!;
  return toDevice(row, body);
}

function mergeBy<T extends { cost: number; calls: number }>(into: Map<string, T>, key: string, item: T, extra?: (a: T, b: T) => void) {
  const cur = into.get(key);
  if (!cur) return void into.set(key, { ...item });
  cur.cost += item.cost;
  cur.calls += item.calls;
  extra?.(cur, item);
}

function combine(parts: BurnPeriod[]): BurnPeriod {
  const out = emptyPeriod();
  const daily = new Map<string, BurnPeriod['daily'][number]>();
  const models = new Map<string, BurnPeriod['models'][number]>();
  const projects = new Map<string, BurnPeriod['projects'][number]>();
  for (const p of parts) {
    out.cost += p.cost;
    out.calls += p.calls;
    out.sessions += p.sessions;
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) out.tokens[k] += p.tokens[k];
    for (const d of p.daily) mergeBy(daily, d.date, d);
    for (const m of p.models) mergeBy(models, m.name, m, (a, b) => (a.tokens += b.tokens));
    for (const pr of p.projects) mergeBy(projects, pr.name, pr);
  }
  out.daily = [...daily.values()].sort((a, b) => a.date.localeCompare(b.date));
  out.models = [...models.values()].sort((a, b) => b.cost - a.cost);
  out.projects = [...projects.values()].sort((a, b) => b.cost - a.cost);
  return out;
}

/**
 * The caller's usage across all their machines. `today` is the caller's calendar date; a machine that
 * last pushed on an earlier date has a stale "today" snapshot, so it is left out of that period.
 */
export function summary(db: DB, actor: Actor, today?: string): BurnSummary {
  const rows = db
    .select()
    .from(codeburnDevices)
    .where(eq(codeburnDevices.userId, actor.user.id))
    .orderBy(desc(codeburnDevices.receivedAt))
    .all();
  const pushes = rows.map((r) => ({ row: r, push: burnPush.parse(JSON.parse(r.payload)) }));
  const currencies = new Set(pushes.map((p) => p.push.currency));

  const periods = Object.fromEntries(
    KEYS.map((k) => [
      k,
      combine(pushes.filter((p) => k !== 'today' || !today || p.push.localDate === today).map((p) => p.push.periods[k])),
    ]),
  ) as Record<BurnPeriodKey, BurnPeriod>;

  return {
    currency: pushes[0]?.push.currency ?? 'USD',
    mixedCurrency: currencies.size > 1,
    devices: pushes.map((p) => toDevice(p.row, p.push)),
    periods,
    // Budgets live in CodeBurn's own config; use the most recently seen one.
    budget: pushes.find((p) => p.push.budget && Object.values(p.push.budget).some((v) => v !== null))?.push.budget ?? null,
  };
}

export function removeDevice(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  const res = db
    .delete(codeburnDevices)
    .where(and(eq(codeburnDevices.id, id), eq(codeburnDevices.userId, actor.user.id)))
    .returning({ id: codeburnDevices.id })
    .all();
  if (!res.length) throw new HttpError(404, 'Machine not found');
}
