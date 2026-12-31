import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { LabLink, UptimeSummary } from '../../../shared/types';
import type { DB } from '../../db';
import { labLinks, uptimeConnections } from '../../db/schema';
import { type Actor, HttpError, assertSession, assertWrite, newId, parse } from '../../lib/core';
import { seal, unseal } from '../../lib/secrets';
import { fetchMonitors } from './kuma';
import { reportSites } from './report';

const webUrl = z
  .string()
  .trim()
  .max(500)
  .refine((s) => URL.canParse(s) && /^https?:$/.test(new URL(s).protocol), 'Use a full address starting with http:// or https://')
  // Addresses are shown on the page and to agents, so they must not carry a sign-in.
  .refine((s) => !URL.canParse(s) || (!new URL(s).username && !new URL(s).password), 'Leave the username and password out of the address');

// ---- links -------------------------------------------------------------------

const linkFields = {
  name: z.string().trim().min(1).max(60),
  url: webUrl,
  group: z.string().trim().max(40),
  pinned: z.boolean(),
};
const newLink = z.object({ ...linkFields, group: linkFields.group.default(''), pinned: linkFields.pinned.default(false) });
const linkPatch = z.object(linkFields).partial();

type LinkRow = typeof labLinks.$inferSelect;
const toLink = ({ id, name, url, group, pinned }: LinkRow): LabLink => ({ id, name, url, group, pinned });
const mine = (actor: Actor, id: string) => and(eq(labLinks.id, id), eq(labLinks.userId, actor.user.id));

export function listLinks(db: DB, actor: Actor): LabLink[] {
  const rows = db.select().from(labLinks).where(eq(labLinks.userId, actor.user.id)).all();
  return rows.map(toLink).sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
}

export function addLink(db: DB, actor: Actor, input: unknown): LabLink {
  assertWrite(actor);
  const row = { id: newId(), userId: actor.user.id, ...parse(newLink, input) };
  return toLink(db.insert(labLinks).values(row).returning().get());
}

export function updateLink(db: DB, actor: Actor, id: string, input: unknown): LabLink {
  assertWrite(actor);
  const patch = parse(linkPatch, input);
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to change');
  const row = db.update(labLinks).set(patch).where(mine(actor, id)).returning().get();
  if (!row) throw new HttpError(404, 'Link not found');
  return toLink(row);
}

export function removeLink(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  if (!db.delete(labLinks).where(mine(actor, id)).returning().get()) throw new HttpError(404, 'Link not found');
}

// ---- uptime ------------------------------------------------------------------

/** The address of a server Helm connects to, without a trailing slash. */
export const serverUrl = webUrl.refine((s) => !/[?#]/.test(s), 'Use the address without anything after ? or #').transform((s) => s.replace(/\/+$/, ''));

const connectionInput = z.object({
  url: serverUrl,
  apiKey: z.string().trim().min(1).max(200),
});

export const FRESH_FOR = 30_000;
const latest = new Map<string, UptimeSummary>(); // by user id

/** Hides the host a monitor checks, unless this is an admin and the homelab report already shows it. */
async function visible(actor: Actor, summary: UptimeSummary): Promise<UptimeSummary> {
  const known = await reportSites(actor);
  return { ...summary, monitors: summary.monitors.map((m) => ({ ...m, site: m.site && known.has(m.site) ? m.site : null })) };
}

async function check(actor: Actor, url: string, apiKey: string): Promise<UptimeSummary> {
  const monitors = await fetchMonitors(url, apiKey, actor.user.role === 'admin');
  return { url, monitors, checkedAt: Date.now(), error: null };
}

/** Browser only: this decides where Helm's server connects and what it sends there. */
export async function connectUptime(db: DB, actor: Actor, input: unknown): Promise<UptimeSummary> {
  assertSession(actor);
  const { url, apiKey } = parse(connectionInput, input);
  const summary = await check(actor, url, apiKey); // prove it works before saving
  const row = { url, apiKey: seal(apiKey) };
  db.insert(uptimeConnections)
    .values({ userId: actor.user.id, ...row })
    .onConflictDoUpdate({ target: uptimeConnections.userId, set: row })
    .run();
  latest.set(actor.user.id, summary);
  return visible(actor, summary);
}

export function disconnectUptime(db: DB, actor: Actor) {
  assertSession(actor);
  db.delete(uptimeConnections).where(eq(uptimeConnections.userId, actor.user.id)).run();
  latest.delete(actor.user.id);
}

export async function uptime(db: DB, actor: Actor): Promise<UptimeSummary> {
  const row = db.select().from(uptimeConnections).where(eq(uptimeConnections.userId, actor.user.id)).get();
  if (!row) return { url: null, monitors: [], checkedAt: null, error: null };
  const cached = latest.get(actor.user.id);
  if (cached?.url === row.url && Date.now() - cached.checkedAt! < FRESH_FOR) return visible(actor, cached);
  let summary: UptimeSummary;
  try {
    summary = await check(actor, row.url, unseal(row.apiKey));
  } catch (e) {
    const error = e instanceof HttpError ? e.message : 'Could not read the stored Uptime Kuma key. Connect it again.';
    summary = { url: row.url, monitors: [], checkedAt: Date.now(), error };
  }
  latest.set(actor.user.id, summary);
  return visible(actor, summary);
}
