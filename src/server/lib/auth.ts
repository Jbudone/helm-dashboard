import { eq, and, gt, lt } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { DB } from '../db';
import { apiTokens, sessions, users } from '../db/schema';
import { type Actor, type Env, HttpError, newSecret, sha256 } from './core';

export const SESSION_COOKIE = 'helm_session';
export const TOKEN_PREFIX = 'helm_pat_';
const SESSION_TTL = 30 * 24 * 60 * 60 * 1000;

function isHttps(c: Context) {
  return c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:';
}

export function startSession(c: Context<Env>, userId: string) {
  const db = c.get('db');
  const token = newSecret();
  db.insert(sessions).values({ id: sha256(token), userId, expiresAt: Date.now() + SESSION_TTL }).run();
  db.delete(sessions).where(lt(sessions.expiresAt, Date.now())).run();
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttps(c),
    path: '/',
    maxAge: SESSION_TTL / 1000,
  });
}

export function endSession(c: Context<Env>) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) c.get('db').delete(sessions).where(eq(sessions.id, sha256(token))).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

function actorFromToken(db: DB, token: string): Actor | null {
  const row = db
    .select({ token: apiTokens, user: users })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, sha256(token)))
    .get();
  if (!row) return null;
  // Throttle the bookkeeping write to once a minute per token.
  if (!row.token.lastUsedAt || Date.now() - row.token.lastUsedAt > 60_000) {
    db.update(apiTokens).set({ lastUsedAt: Date.now() }).where(eq(apiTokens.id, row.token.id)).run();
  }
  const { id, username, displayName, role } = row.user;
  return { user: { id, username, displayName, role }, via: 'token', scope: row.token.scope };
}

function actorFromSession(db: DB, token: string): Actor | null {
  const row = db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sha256(token)), gt(sessions.expiresAt, Date.now())))
    .get();
  if (!row) return null;
  const { id, username, displayName, role } = row.user;
  return { user: { id, username, displayName, role }, via: 'session', scope: 'write' };
}

/** For WebSocket handshakes, which never pass through the Hono middleware. Session cookies only. */
export function sessionActorFromCookieHeader(db: DB, header: string | null): Actor | null {
  const m = header ? new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`).exec(header) : null;
  return m ? actorFromSession(db, decodeURIComponent(m[1]!)) : null;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Resolves the caller from `Authorization: Bearer helm_pat_…` or the session cookie.
 * `checkMethodScope: false` is for endpoints (MCP) that enforce read/write per operation.
 */
export function requireAuth(opts: { checkMethodScope?: boolean } = {}): MiddlewareHandler<Env> {
  const checkMethodScope = opts.checkMethodScope ?? true;
  return async (c, next) => {
    const db = c.get('db');
    const header = c.req.header('authorization');
    let actor: Actor | null = null;

    if (header) {
      const m = /^Bearer\s+(\S+)$/i.exec(header);
      actor = m ? actorFromToken(db, m[1]!) : null;
      if (!actor) throw new HttpError(401, 'Invalid API token');
    } else {
      const cookie = getCookie(c, SESSION_COOKIE);
      actor = cookie ? actorFromSession(db, cookie) : null;
      if (!actor) throw new HttpError(401, 'Not signed in');
      // Cookie auth: refuse cross-site writes.
      if (MUTATING.has(c.req.method)) assertSameOrigin(c);
    }

    if (checkMethodScope && actor.scope === 'read' && MUTATING.has(c.req.method)) {
      throw new HttpError(403, 'This token is read-only');
    }
    c.set('actor', actor);
    await next();
  };
}

export function assertSameOrigin(c: Context) {
  const origin = c.req.header('origin');
  if (!origin) return;
  const host = c.req.header('x-forwarded-host') ?? c.req.header('host');
  let originHost: string | null = null;
  try {
    originHost = new URL(origin).host;
  } catch {}
  if (!host || originHost !== host) throw new HttpError(403, 'Cross-origin request refused');
}

// --- login throttling (in-memory; fine for a single small instance) ---------

const attempts = new Map<string, { count: number; resetAt: number }>();
const WINDOW = 10 * 60 * 1000;
const MAX_ATTEMPTS = 10;

export function checkLoginThrottle(key: string) {
  const now = Date.now();
  const a = attempts.get(key);
  if (a && a.resetAt > now && a.count >= MAX_ATTEMPTS) {
    throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  }
}

export function recordLoginFailure(key: string) {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.resetAt <= now) attempts.set(key, { count: 1, resetAt: now + WINDOW });
  else a.count++;
  if (attempts.size > 5000) for (const [k, v] of attempts) if (v.resetAt <= now) attempts.delete(k);
}

export const clearLoginThrottle = (key: string) => attempts.delete(key);
