import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { SecurityReport } from '../../../shared/types';
import type { DB } from '../../db';
import { securityReports } from '../../db/schema';
import { type Actor, HttpError, assertSession, assertWrite, parse } from '../../lib/core';

/** Details that would help an attacker. The sender removes them first; this catches a slip. */
const LEAKS: [RegExp, string][] = [
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b/, 'an IP address'],
  [/\b(?:[0-9a-f]{1,4}:){4,}|\b[0-9a-f]{1,4}::[0-9a-f]/i, 'an IP or hardware address'],
  [/(?:^|[\s"'`(=])(?:~|\.{1,2})?\/[\w.@-]|\b[a-z]:\\/i, 'a file path'],
  [/[^\s@]+@[^\s@]+\.[a-z]{2,}/i, 'an email address'],
];

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .superRefine((s, ctx) => {
      for (const [pattern, what] of LEAKS) {
        if (pattern.test(s)) return ctx.addIssue({ code: 'custom', message: `Looks like it contains ${what}; leave that out` });
      }
    });
const time = z.number().int().positive();
const count = z.number().int().nonnegative();

/** What the PC's reporting script sends: always the full picture. Unknown fields are refused. */
const reportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: time,
  source: text(40),
  overall: z.enum(['ok', 'attention', 'urgent', 'unknown']),
  items: z
    .array(z.strictObject({ id: text(80), severity: z.enum(['info', 'attention', 'urgent']), title: text(160), since: time, action: text(400).nullable() }))
    .max(100),
  protections: z
    .array(z.strictObject({ name: text(80), state: z.enum(['running', 'stopped', 'unknown']), confirmedAt: time.nullable() }))
    .max(50),
  jobs: z
    .array(z.strictObject({ name: text(80), result: z.enum(['ok', 'failed', 'unknown']), lastRun: time.nullable(), nextRun: time.nullable() }))
    .max(50),
  counts: z.strictObject({ scannerOpen: count, scannerUntriaged: count, scannerOpenWeekAgo: count.nullable() }).nullable(),
});

const CLOCK_SKEW = 5 * 60_000;

function assertAdmin(actor: Actor) {
  if (actor.user.role !== 'admin') throw new HttpError(403, 'Admins only');
}

/** Replaces the caller's report, so anything resolved since the last one disappears. */
export function ingest(db: DB, actor: Actor, input: unknown) {
  assertAdmin(actor);
  assertWrite(actor);
  const body = parse(reportSchema, input);
  const receivedAt = Date.now();
  // A report dated ahead would look fresh for longer than it is.
  if (body.generatedAt > receivedAt + CLOCK_SKEW) throw new HttpError(400, 'generatedAt: is in the future; check the clock');
  const previous = find(db, actor);
  if (previous && previous.generatedAt > body.generatedAt) throw new HttpError(409, 'A newer report is already stored');

  const row = { payload: JSON.stringify(body), generatedAt: body.generatedAt, receivedAt };
  db.insert(securityReports)
    .values({ userId: actor.user.id, ...row })
    .onConflictDoUpdate({ target: securityReports.userId, set: row })
    .run();
  return { receivedAt };
}

const find = (db: DB, actor: Actor) => db.select().from(securityReports).where(eq(securityReports.userId, actor.user.id)).get();

/** For the signed-in owner only: an API token, which other agents hold, must not reveal what is unprotected. */
export function latest(db: DB, actor: Actor): SecurityReport | null {
  assertSession(actor);
  assertAdmin(actor);
  const row = find(db, actor);
  return row ? { ...reportSchema.parse(JSON.parse(row.payload)), receivedAt: row.receivedAt } : null;
}
