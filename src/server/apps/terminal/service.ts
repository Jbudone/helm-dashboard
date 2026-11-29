import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db';
import { sshHosts, sshKeys } from '../../db/schema';
import { type Actor, HttpError, assertSession, newId, parse } from '../../lib/core';
import type { SshHost, SshKey, TerminalInfo } from '../../../shared/types';
import { authorizedKeyLine, p256Point } from './wire';

// ---- who may use it, and whether the server can --------------------------------

/** HELM_TERMINAL: "admin" (default), "all", or "off". The terminal lets a user reach hosts from the Helm server. */
export function terminalAllowed(actor: Actor): boolean {
  const mode = process.env.HELM_TERMINAL ?? 'admin';
  return actor.via === 'session' && (mode === 'all' || (mode === 'admin' && actor.user.role === 'admin'));
}

function assertAllowed(actor: Actor) {
  assertSession(actor); // API tokens never get a shell
  if (!terminalAllowed(actor)) throw new HttpError(403, 'The terminal is not enabled for your account');
}

let client: TerminalInfo['client'] | null = null;

/** Passkey signatures from an agent are understood by the OpenSSH client from 10.3 on. */
export function sshClient(): TerminalInfo['client'] {
  if (client) return client;
  try {
    const out = Bun.spawnSync(['ssh', '-V']);
    const text = out.stderr.toString() + out.stdout.toString();
    const m = /OpenSSH_(\d+)\.(\d+)/.exec(text);
    client = m ? { version: `${m[1]}.${m[2]}`, ok: Number(m[1]) > 10 || (Number(m[1]) === 10 && Number(m[2]) >= 3) } : { version: null, ok: false };
  } catch {
    client = { version: null, ok: false };
  }
  return client;
}

// ---- keys ------------------------------------------------------------------------

const b64url = z.string().regex(/^[A-Za-z0-9_-]+$/).max(2000);
const keyInput = z.object({
  label: z.string().trim().min(1).max(60),
  credentialId: b64url,
  /** The passkey's public key as the browser exports it (SPKI DER), base64url. */
  publicKey: b64url,
  rpId: z.string().trim().min(1).max(253).regex(/^[a-z0-9.-]+$/i, 'Unexpected site name'),
});

type KeyRow = typeof sshKeys.$inferSelect;
const toKey = (r: KeyRow, username: string): SshKey => ({
  id: r.id,
  label: r.label,
  credentialId: r.credentialId,
  rpId: r.rpId,
  createdAt: r.createdAt,
  authorizedKey: authorizedKeyLine(Buffer.from(r.publicKey, 'base64'), r.rpId, `helm-${username}-${r.label}`),
});

export const keyRows = (db: DB, userId: string) => db.select().from(sshKeys).where(eq(sshKeys.userId, userId)).orderBy(sshKeys.createdAt).all();

export function addKey(db: DB, actor: Actor, input: unknown): SshKey {
  assertAllowed(actor);
  const body = parse(keyInput, input);
  const point = p256Point(Buffer.from(body.publicKey, 'base64url'));
  if (keyRows(db, actor.user.id).length >= 10) throw new HttpError(400, 'Too many passkeys; remove one first');
  const row = { id: newId(), userId: actor.user.id, label: body.label, credentialId: body.credentialId, publicKey: point.toString('base64'), rpId: body.rpId.toLowerCase() };
  db.insert(sshKeys).values(row).run();
  return toKey(db.select().from(sshKeys).where(eq(sshKeys.id, row.id)).get()!, actor.user.username);
}

export function removeKey(db: DB, actor: Actor, id: string) {
  assertAllowed(actor);
  const res = db.delete(sshKeys).where(and(eq(sshKeys.id, id), eq(sshKeys.userId, actor.user.id))).returning({ id: sshKeys.id }).all();
  if (!res.length) throw new HttpError(404, 'Passkey not found');
}

// ---- hosts -----------------------------------------------------------------------

// These end up as arguments to `ssh`, so they are restricted to plain names: nothing that could
// read as an option or reach a shell.
const hostInput = z.object({
  name: z.string().trim().min(1).max(60),
  host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9]([A-Za-z0-9.:-]*[A-Za-z0-9])?$/, 'Use a host name or IP address'),
  port: z.number().int().min(1).max(65535).default(22),
  username: z.string().trim().regex(/^[a-z_][a-z0-9_.-]{0,31}$/i, 'Use a plain login name'),
});

type HostRow = typeof sshHosts.$inferSelect;
const toHost = (r: HostRow): SshHost => ({
  id: r.id,
  name: r.name,
  host: r.host,
  port: r.port,
  username: r.username,
  hostKeyPinned: !!r.knownHosts,
  lastConnectedAt: r.lastConnectedAt,
});

export function hostRow(db: DB, userId: string, id: string): HostRow {
  const row = db.select().from(sshHosts).where(and(eq(sshHosts.id, id), eq(sshHosts.userId, userId))).get();
  if (!row) throw new HttpError(404, 'Server not found');
  return row;
}

export function addHost(db: DB, actor: Actor, input: unknown): SshHost {
  assertAllowed(actor);
  const body = parse(hostInput, input);
  if (db.select({ id: sshHosts.id }).from(sshHosts).where(eq(sshHosts.userId, actor.user.id)).all().length >= 20) {
    throw new HttpError(400, 'Too many servers');
  }
  const id = newId();
  db.insert(sshHosts).values({ id, userId: actor.user.id, ...body }).run();
  return toHost(hostRow(db, actor.user.id, id));
}

export function removeHost(db: DB, actor: Actor, id: string) {
  assertAllowed(actor);
  hostRow(db, actor.user.id, id);
  db.delete(sshHosts).where(eq(sshHosts.id, id)).run();
}

/** Drop the pinned host key, e.g. after the server was reinstalled. The next connect pins the new one. */
export function forgetHostKey(db: DB, actor: Actor, id: string): SshHost {
  assertAllowed(actor);
  hostRow(db, actor.user.id, id);
  db.update(sshHosts).set({ knownHosts: null }).where(eq(sshHosts.id, id)).run();
  return toHost(hostRow(db, actor.user.id, id));
}

export function info(db: DB, actor: Actor): TerminalInfo {
  const allowed = terminalAllowed(actor);
  return {
    allowed,
    client: sshClient(),
    keys: allowed ? keyRows(db, actor.user.id).map((r) => toKey(r, actor.user.username)) : [],
    hosts: allowed
      ? db.select().from(sshHosts).where(eq(sshHosts.userId, actor.user.id)).orderBy(sshHosts.createdAt).all().map(toHost)
      : [],
  };
}
