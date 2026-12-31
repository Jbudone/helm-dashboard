// Reads a Komodo server with an API key. Every call goes to /read, which cannot change anything.
// Komodo's answers include addresses, paths and error text; only names and states are copied out.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { KomodoAlert, KomodoHealth, KomodoItem, KomodoSummary } from '../../../shared/types';
import type { DB } from '../../db';
import { komodoConnections } from '../../db/schema';
import { type Actor, HttpError, assertSession, parse } from '../../lib/core';
import { fetchText } from '../../lib/net';
import { seal, unseal } from '../../lib/secrets';
import { FRESH_FOR, serverUrl } from './service';

interface Access {
  url: string;
  apiKey: string;
  apiSecret: string;
  allowPrivate: boolean;
}

// ---- Komodo's answers --------------------------------------------------------

const resources = z.array(
  z.object({
    name: z.string(),
    template: z.boolean().optional(),
    info: z.object({
      state: z.string(),
      update_available: z.boolean().optional(),
      services: z.array(z.object({ update_available: z.boolean().optional() })).optional(),
    }),
  }),
);
const openAlerts = z.object({
  alerts: z.array(
    z.object({ ts: z.number(), resolved: z.boolean(), level: z.string(), data: z.object({ type: z.string(), data: z.object({ name: z.string().nullish() }).nullish() }) }),
  ),
});

// Any state not listed here (deploying, unknown, or one added later) is a warning.
const HEALTH: Record<string, KomodoHealth> = {
  ok: 'ok', running: 'ok',
  notok: 'bad', unhealthy: 'bad', dead: 'bad', restarting: 'bad',
  disabled: 'off', down: 'off', stopped: 'off', paused: 'off', exited: 'off', not_deployed: 'off',
};
const ORDER: Record<KomodoHealth, number> = { bad: 0, warn: 1, ok: 2, off: 3 };

/** "NotOk", "not_deployed" and "ServerUnreachable" as words. */
const words = (s: string) => s.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const sentence = (s: string) => words(s).replace(/^./, (c) => c.toUpperCase());

const toItems = (kind: KomodoItem['kind'], rows: z.infer<typeof resources>): KomodoItem[] =>
  rows
    .filter((r) => !r.template)
    .map(({ name, info }) => ({
      kind,
      name,
      state: words(info.state),
      health: HEALTH[info.state.toLowerCase()] ?? 'warn',
      updateAvailable: Boolean(info.update_available || info.services?.some((s) => s.update_available)),
    }))
    .sort((a, b) => ORDER[a.health] - ORDER[b.health] || a.name.localeCompare(b.name));

const toAlerts = ({ alerts }: z.infer<typeof openAlerts>): KomodoAlert[] =>
  alerts
    .filter((a) => !a.resolved && (a.level === 'CRITICAL' || a.level === 'WARNING'))
    .map((a): KomodoAlert => ({
      level: a.level === 'CRITICAL' ? 'critical' : 'warning',
      title: sentence(a.data.type),
      name: a.data.data?.name ?? null,
      since: a.ts,
    }))
    .sort((a, b) => (a.level === b.level ? b.since - a.since : a.level === 'critical' ? -1 : 1));

async function ask<T>(to: Access, type: string, params: object, schema: z.ZodType<T>): Promise<T> {
  let res;
  try {
    res = await fetchText(`${to.url}/read`, {
      method: 'POST',
      allowPrivate: to.allowPrivate,
      headers: { 'content-type': 'application/json', 'x-api-key': to.apiKey, 'x-api-secret': to.apiSecret },
      body: JSON.stringify({ type, params }),
      timeoutMs: 8_000,
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "Could not reach Komodo. Check the address, and that Helm's server can connect to it.");
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(400, 'Komodo refused the API key');
  if (!res.ok) throw new HttpError(400, `Komodo answered with an error (${res.status}). Check the API key and secret.`);
  let json: unknown;
  try {
    json = JSON.parse(res.text);
  } catch {
    json = null;
  }
  const answer = schema.safeParse(json);
  if (!answer.success) throw new HttpError(400, "That address answered, but not the way Komodo does. A login page in front of it can cause this.");
  return answer.data;
}

async function check(to: Access): Promise<KomodoSummary> {
  const all = { limit: 0 }; // otherwise Komodo stops at 50
  const [servers, stacks, deployments, alerts] = await Promise.all([
    ask(to, 'ListServers', all, resources),
    ask(to, 'ListStacks', all, resources),
    ask(to, 'ListDeployments', all, resources),
    ask(to, 'ListAlerts', { query: { resolved: false } }, openAlerts),
  ]);
  return {
    url: to.url,
    items: [...toItems('server', servers), ...toItems('stack', stacks), ...toItems('deployment', deployments)],
    alerts: toAlerts(alerts),
    checkedAt: Date.now(),
    error: null,
  };
}

// ---- the connection ----------------------------------------------------------

const connectionInput = z.object({
  url: serverUrl,
  apiKey: z.string().trim().min(1).max(200),
  apiSecret: z.string().trim().min(1).max(200),
});
const latest = new Map<string, KomodoSummary>(); // by user id

/** Browser only: this decides where Helm's server connects and what it sends there. */
export async function connectKomodo(db: DB, actor: Actor, input: unknown): Promise<KomodoSummary> {
  assertSession(actor);
  const given = parse(connectionInput, input);
  const summary = await check({ ...given, allowPrivate: actor.user.role === 'admin' }); // prove it works before saving
  const row = { url: given.url, apiKey: seal(given.apiKey), apiSecret: seal(given.apiSecret) };
  db.insert(komodoConnections)
    .values({ userId: actor.user.id, ...row })
    .onConflictDoUpdate({ target: komodoConnections.userId, set: row })
    .run();
  latest.set(actor.user.id, summary);
  return summary;
}

export function disconnectKomodo(db: DB, actor: Actor) {
  assertSession(actor);
  db.delete(komodoConnections).where(eq(komodoConnections.userId, actor.user.id)).run();
  latest.delete(actor.user.id);
}

export async function komodo(db: DB, actor: Actor): Promise<KomodoSummary> {
  const row = db.select().from(komodoConnections).where(eq(komodoConnections.userId, actor.user.id)).get();
  if (!row) return { url: null, items: [], alerts: [], checkedAt: null, error: null };
  const cached = latest.get(actor.user.id);
  if (cached?.url === row.url && Date.now() - cached.checkedAt! < FRESH_FOR) return cached;
  let summary: KomodoSummary;
  try {
    summary = await check({ url: row.url, apiKey: unseal(row.apiKey), apiSecret: unseal(row.apiSecret), allowPrivate: actor.user.role === 'admin' });
  } catch (e) {
    const error = e instanceof HttpError ? e.message : 'Could not read the stored Komodo key. Connect it again.';
    summary = { url: row.url, items: [], alerts: [], checkedAt: Date.now(), error };
  }
  latest.set(actor.user.id, summary);
  return summary;
}
