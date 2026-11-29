// Secrets vault: a read-only window onto Infisical that shows which secrets exist and how old
// they are. Helm never asks Infisical for secret values (viewSecretValue=false) and has no field
// to carry one.
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db';
import { vaultConnections } from '../../db/schema';
import { type Actor, HttpError, assertWrite, newId, parse } from '../../lib/core';
import { fetchText } from '../../lib/net';
import { seal, unseal } from '../../lib/secrets';
import type { VaultConnection, VaultSecret } from '../../../shared/types';

const slug = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i, 'Use environment slugs like dev, staging, prod');

export const connectionInput = z.object({
  name: z.string().trim().min(1).max(60),
  siteUrl: z.string().trim().url().max(300).default('https://app.infisical.com'),
  clientId: z.string().trim().min(1).max(200),
  clientSecret: z.string().trim().min(1).max(500),
  projectId: z.string().trim().min(1).max(200),
  environments: z.array(slug).min(1).max(12),
  maxAgeDays: z.number().int().min(1).max(3650).default(90),
});

type Row = typeof vaultConnections.$inferSelect;
const toConnection = (r: Row): VaultConnection => ({
  id: r.id,
  name: r.name,
  siteUrl: r.siteUrl,
  projectId: r.projectId,
  environments: r.environments.split(','),
  maxAgeDays: r.maxAgeDays,
});

const tokens = new Map<string, { token: string; expiresAt: number }>();
const listings = new Map<string, { at: number; secrets: VaultSecret[] }>();

const mine = (db: DB, actor: Actor, id: string) => {
  const row = db.select().from(vaultConnections).where(and(eq(vaultConnections.id, id), eq(vaultConnections.userId, actor.user.id))).get();
  if (!row) throw new HttpError(404, 'Connection not found');
  return row;
};

function fail(res: { status: number; text: string }, what: string): never {
  let message = '';
  try {
    message = String(JSON.parse(res.text)?.message ?? '');
  } catch {}
  throw new HttpError(400, `Infisical refused the ${what} (${res.status})${message ? `: ${message.slice(0, 200)}` : ''}`);
}

async function accessToken(row: Row, allowPrivate: boolean): Promise<string> {
  const cached = tokens.get(row.id);
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.token;
  const res = await fetchText(`${row.siteUrl.replace(/\/+$/, '')}/api/v1/auth/universal-auth/login`, {
    allowPrivate,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: row.clientId, clientSecret: unseal(row.clientSecret) }),
  });
  if (!res.ok) fail(res, 'machine identity login');
  const data = JSON.parse(res.text);
  if (typeof data?.accessToken !== 'string') throw new HttpError(400, 'Unexpected login response from Infisical');
  tokens.set(row.id, { token: data.accessToken, expiresAt: Date.now() + (Number(data.expiresIn) || 300) * 1000 });
  return data.accessToken;
}

const stamp = (v: unknown) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

export function listConnections(db: DB, actor: Actor): VaultConnection[] {
  return db.select().from(vaultConnections).where(eq(vaultConnections.userId, actor.user.id)).orderBy(vaultConnections.createdAt).all().map(toConnection);
}

export async function addConnection(db: DB, actor: Actor, input: unknown): Promise<VaultConnection> {
  assertWrite(actor);
  const body = parse(connectionInput, input);
  const row: Row = {
    id: newId(),
    userId: actor.user.id,
    name: body.name,
    siteUrl: body.siteUrl,
    clientId: body.clientId,
    clientSecret: seal(body.clientSecret),
    projectId: body.projectId,
    environments: body.environments.join(','),
    maxAgeDays: body.maxAgeDays,
    createdAt: Date.now(),
  };
  await accessToken(row, actor.user.role === 'admin'); // prove the credentials work before saving
  db.insert(vaultConnections).values(row).run();
  return toConnection(row);
}

export function removeConnection(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  mine(db, actor, id);
  db.delete(vaultConnections).where(eq(vaultConnections.id, id)).run();
  tokens.delete(id);
  for (const k of listings.keys()) if (k.startsWith(id + ':')) listings.delete(k);
}

export async function listSecrets(db: DB, actor: Actor, id: string, environment: string): Promise<VaultSecret[]> {
  const row = mine(db, actor, id);
  if (!row.environments.split(',').includes(environment)) throw new HttpError(400, 'That environment is not part of this connection');
  const cacheKey = `${id}:${environment}`;
  const cached = listings.get(cacheKey);
  if (cached && Date.now() - cached.at < 60_000) return cached.secrets;

  const allowPrivate = actor.user.role === 'admin';
  const query = new URLSearchParams({
    projectId: row.projectId,
    environment,
    secretPath: '/',
    recursive: 'true',
    viewSecretValue: 'false',
    expandSecretReferences: 'false',
    includeImports: 'false',
  });
  const res = await fetchText(`${row.siteUrl.replace(/\/+$/, '')}/api/v4/secrets?${query}`, {
    allowPrivate,
    headers: { authorization: `Bearer ${await accessToken(row, allowPrivate)}`, accept: 'application/json' },
    maxBytes: 8 * 1024 * 1024,
  });
  if (res.status === 401) tokens.delete(id);
  if (!res.ok) fail(res, 'secret listing');
  const data = JSON.parse(res.text);
  // Copy named fields only, so nothing else from the response can travel further.
  const secrets: VaultSecret[] = (Array.isArray(data?.secrets) ? data.secrets : [])
    .filter((s: any) => typeof s?.secretKey === 'string')
    .map((s: any) => ({
      key: s.secretKey as string,
      path: typeof s.secretPath === 'string' ? s.secretPath : '/',
      version: typeof s.version === 'number' ? s.version : null,
      createdAt: stamp(s.createdAt),
      updatedAt: stamp(s.updatedAt),
    }))
    .sort((a: VaultSecret, b: VaultSecret) => a.path.localeCompare(b.path) || a.key.localeCompare(b.key));
  listings.set(cacheKey, { at: Date.now(), secrets });
  return secrets;
}
