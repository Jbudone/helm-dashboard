import { Hono } from 'hono';
import { and, count, desc, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { apiTokens, invites, sessions, users } from '../db/schema';
import {
  TOKEN_PREFIX,
  assertSameOrigin,
  checkLoginThrottle,
  clearLoginThrottle,
  endSession,
  recordLoginFailure,
  startSession,
} from '../lib/auth';
import { type Env, HttpError, assertSession, hexColor, newId, newSecret, parse, sha256 } from '../lib/core';
import type { ApiToken, Invite, Me, UserSettings } from '../../shared/types';

const DEFAULT_SETTINGS: UserSettings = { theme: 'instrument', accent: null, apps: null, overview: null, lab: { quiet: [], open: false } };

const settingsSchema = z.object({
  theme: z.enum(['instrument', 'terminal', 'editorial', 'bento']),
  accent: hexColor.nullable(),
  apps: z.array(z.string().max(40)).max(50).nullable(),
  overview: z
    .array(z.object({ id: z.string().max(80), size: z.enum(['full', 'half']), hidden: z.boolean() }))
    .max(100)
    .nullable(),
  lab: z.object({ quiet: z.array(z.string().max(300)).max(500), open: z.boolean() }),
});

const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_.-]{1,31}$/, 'Use 2-32 letters, digits, dots, dashes or underscores');
const password = z.string().min(10, 'Use at least 10 characters').max(200);

function readSettings(raw: string): UserSettings {
  try {
    const r = settingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...JSON.parse(raw) });
    if (r.success) return r.data;
  } catch {}
  return DEFAULT_SETTINGS;
}

function toMe(u: typeof users.$inferSelect): Me {
  return { id: u.id, username: u.username, displayName: u.displayName, role: u.role, settings: readSettings(u.settings) };
}

const clientKey = (ip: string | undefined, name: string) => `${ip ?? 'local'}|${name}`;

export const account = new Hono<Env>();

// ---- public -----------------------------------------------------------------

account.get('/auth/status', (c) => {
  const n = c.get('db').select({ n: count() }).from(users).get()!.n;
  return c.json({ needsSetup: n === 0 });
});

account.post('/auth/register', async (c) => {
  assertSameOrigin(c);
  const db = c.get('db');
  const body = parse(
    z.object({
      username,
      password,
      displayName: z.string().trim().min(1).max(60).optional(),
      invite: z.string().max(100).optional(),
    }),
    await c.req.json().catch(() => null),
  );

  const user = db.transaction((tx) => {
    const isFirst = tx.select({ n: count() }).from(users).get()!.n === 0;
    let invite: typeof invites.$inferSelect | undefined;
    if (!isFirst) {
      invite = body.invite
        ? tx
            .select()
            .from(invites)
            .where(and(eq(invites.code, body.invite), isNull(invites.usedBy), gt(invites.expiresAt, Date.now())))
            .get()
        : undefined;
      if (!invite) throw new HttpError(403, 'A valid invite is required to register');
    }
    if (tx.select().from(users).where(eq(users.username, body.username)).get()) {
      throw new HttpError(409, 'That username is taken');
    }
    const row = {
      id: newId(),
      username: body.username,
      displayName: body.displayName ?? body.username,
      passwordHash: Bun.password.hashSync(body.password),
      role: isFirst ? ('admin' as const) : ('user' as const),
    };
    tx.insert(users).values(row).run();
    if (invite) tx.update(invites).set({ usedBy: row.id }).where(eq(invites.code, invite.code)).run();
    return tx.select().from(users).where(eq(users.id, row.id)).get()!;
  });

  startSession(c, user.id);
  return c.json(toMe(user), 201);
});

account.post('/auth/login', async (c) => {
  assertSameOrigin(c);
  const db = c.get('db');
  const body = parse(
    z.object({ username: z.string().trim().toLowerCase().max(64), password: z.string().max(200) }),
    await c.req.json().catch(() => null),
  );
  const key = clientKey(c.req.header('x-forwarded-for')?.split(',')[0]?.trim(), body.username);
  checkLoginThrottle(key);

  const user = db.select().from(users).where(eq(users.username, body.username)).get();
  const ok = user ? await Bun.password.verify(body.password, user.passwordHash) : false;
  if (!user || !ok) {
    recordLoginFailure(key);
    throw new HttpError(401, 'Wrong username or password');
  }
  clearLoginThrottle(key);
  startSession(c, user.id);
  return c.json(toMe(user));
});

account.post('/auth/logout', (c) => {
  assertSameOrigin(c);
  endSession(c);
  return c.json({ ok: true });
});

// ---- signed in --------------------------------------------------------------

// Authentication for everything below is applied once, in app.ts.
const authed = new Hono<Env>();

const self = (c: { get: (k: 'db' | 'actor') => any }) =>
  c.get('db').select().from(users).where(eq(users.id, c.get('actor').user.id)).get() as typeof users.$inferSelect;

authed.get('/me', (c) => c.json(toMe(self(c))));

authed.patch('/me', async (c) => {
  const actor = c.get('actor');
  assertSession(actor);
  const db = c.get('db');
  const body = parse(
    z.object({
      displayName: z.string().trim().min(1).max(60).optional(),
      currentPassword: z.string().max(200).optional(),
      newPassword: password.optional(),
    }),
    await c.req.json().catch(() => null),
  );
  const me = self(c);
  const patch: Partial<typeof users.$inferInsert> = {};
  if (body.displayName) patch.displayName = body.displayName;
  if (body.newPassword) {
    if (!body.currentPassword || !(await Bun.password.verify(body.currentPassword, me.passwordHash))) {
      throw new HttpError(403, 'Current password is wrong');
    }
    patch.passwordHash = await Bun.password.hash(body.newPassword);
  }
  if (Object.keys(patch).length) db.update(users).set(patch).where(eq(users.id, me.id)).run();
  if (patch.passwordHash) {
    // Sign out everywhere else, then keep this browser signed in.
    db.delete(sessions).where(eq(sessions.userId, me.id)).run();
    startSession(c, me.id);
  }
  return c.json(toMe(self(c)));
});

authed.put('/me/settings', async (c) => {
  // `lab` came later: a tab or script that doesn't know it keeps what is saved.
  const sent = parse(settingsSchema.partial({ lab: true }), await c.req.json().catch(() => null));
  const body: UserSettings = { ...sent, lab: sent.lab ?? readSettings(self(c).settings).lab };
  c.get('db').update(users).set({ settings: JSON.stringify(body) }).where(eq(users.id, c.get('actor').user.id)).run();
  return c.json(body);
});

/** Directory of users, for sharing pickers. */
authed.get('/users', (c) =>
  c.json(
    c
      .get('db')
      .select({ id: users.id, username: users.username, displayName: users.displayName })
      .from(users)
      .orderBy(users.displayName)
      .all(),
  ),
);

// ---- API tokens (session only) -----------------------------------------------

const toToken = (t: typeof apiTokens.$inferSelect): ApiToken => ({
  id: t.id,
  name: t.name,
  prefix: t.prefix,
  scope: t.scope,
  lastUsedAt: t.lastUsedAt,
  createdAt: t.createdAt,
});

authed.get('/tokens', (c) => {
  const actor = c.get('actor');
  assertSession(actor);
  const rows = c
    .get('db')
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.userId, actor.user.id))
    .orderBy(desc(apiTokens.createdAt))
    .all();
  return c.json(rows.map(toToken));
});

authed.post('/tokens', async (c) => {
  const actor = c.get('actor');
  assertSession(actor);
  const body = parse(
    z.object({ name: z.string().trim().min(1).max(60), scope: z.enum(['read', 'write']).default('write') }),
    await c.req.json().catch(() => null),
  );
  const secret = TOKEN_PREFIX + newSecret(24);
  const row = {
    id: newId(),
    userId: actor.user.id,
    name: body.name,
    scope: body.scope,
    tokenHash: sha256(secret),
    prefix: secret.slice(0, TOKEN_PREFIX.length + 4),
  };
  const db = c.get('db');
  db.insert(apiTokens).values(row).run();
  const saved = db.select().from(apiTokens).where(eq(apiTokens.id, row.id)).get()!;
  // The secret is returned exactly once; only its hash is stored.
  return c.json({ ...toToken(saved), token: secret }, 201);
});

authed.delete('/tokens/:id', (c) => {
  const actor = c.get('actor');
  assertSession(actor);
  c.get('db')
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, c.req.param('id')), eq(apiTokens.userId, actor.user.id)))
    .run();
  return c.json({ ok: true });
});

// ---- invites (admin, session only) -------------------------------------------

function assertAdmin(c: { get: (k: 'actor') => Env['Variables']['actor'] }) {
  const actor = c.get('actor');
  assertSession(actor);
  if (actor.user.role !== 'admin') throw new HttpError(403, 'Admins only');
}

authed.get('/invites', (c) => {
  assertAdmin(c);
  const rows = c
    .get('db')
    .select({ invite: invites, user: users })
    .from(invites)
    .leftJoin(users, eq(users.id, invites.usedBy))
    .orderBy(desc(invites.createdAt))
    .all();
  const out: Invite[] = rows.map(({ invite, user }) => ({
    code: invite.code,
    expiresAt: invite.expiresAt,
    createdAt: invite.createdAt,
    usedBy: user ? { id: user.id, username: user.username, displayName: user.displayName } : null,
  }));
  return c.json(out);
});

authed.post('/invites', (c) => {
  assertAdmin(c);
  const row = { code: newSecret(18), createdBy: c.get('actor').user.id, expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 };
  c.get('db').insert(invites).values(row).run();
  const out: Invite = { code: row.code, expiresAt: row.expiresAt, createdAt: Date.now(), usedBy: null };
  return c.json(out, 201);
});

authed.delete('/invites/:code', (c) => {
  assertAdmin(c);
  c.get('db').delete(invites).where(and(eq(invites.code, c.req.param('code')), isNull(invites.usedBy))).run();
  return c.json({ ok: true });
});

account.route('/', authed);
