// Feeds, changelogs, API costs and vault, with all outbound traffic mocked.
import { beforeAll, describe, expect, test } from 'bun:test';
import { openDb } from '../src/server/db';
import { createApp } from '../src/server/app';
import { isPrivateAddress, net } from '../src/server/lib/net';
import { providers } from '../src/server/apps/costs/providers';
import { parseFeed, changelogUrl } from '../src/server/apps/feeds/parse';
import { seal, unseal } from '../src/server/lib/secrets';
import { costSources, vaultConnections } from '../src/server/db/schema';

const db = openDb(':memory:');
const app = createApp(db);

async function call(method: string, path: string, body?: unknown, cookie?: string) {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, res };
}
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Example &amp; Co</title><link>https://blog.example.com/</link>
<item><title>Second post</title><link>https://blog.example.com/2</link><guid>p2</guid><pubDate>Fri, 13 Nov 2026 10:00:00 GMT</pubDate>
<description><![CDATA[<p>Hello <b>world</b><script>alert(1)</script> &amp; more</p>]]></description></item>
<item><title>Bad link</title><link>javascript:alert(1)</link><guid>p1</guid><pubDate>Thu, 12 Nov 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;
const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Release notes from tool</title>
<link rel="alternate" href="https://github.com/acme/tool/releases"/>
<entry><id>tag:1</id><title>v2.0.0</title><link rel="alternate" href="https://github.com/acme/tool/releases/tag/v2.0.0"/><updated>2026-11-10T00:00:00Z</updated><content type="html">&lt;p&gt;Big release&lt;/p&gt;</content></entry></feed>`;

const pages: Record<string, { status?: number; body: string; location?: string }> = {
  'https://blog.example.com/feed.xml': { body: RSS },
  'https://github.com/acme/tool/releases.atom': { body: ATOM },
  'https://blog.example.com/not-a-feed': { body: '<html><body>hi</body></html>' },
  'https://blog.example.com/moved': { status: 302, body: '', location: 'http://10.0.0.5/internal' },
};
const requests: { url: string; init: RequestInit }[] = [];

let admin: string, friend: string;

beforeAll(async () => {
  net.resolve = async (host) => (host === 'intranet.example.com' ? ['192.168.1.20'] : ['93.184.216.34']);
  net.fetch = async (url, init) => {
    requests.push({ url, init });
    const u = new URL(url);
    if (u.pathname === '/api/v1/auth/universal-auth/login') {
      const body = JSON.parse(String(init.body));
      return body.clientSecret === 'right-secret'
        ? Response.json({ accessToken: 'tok', expiresIn: 600, tokenType: 'Bearer' })
        : Response.json({ message: 'Invalid credentials' }, { status: 401 });
    }
    if (u.pathname === '/api/v4/secrets') {
      return Response.json({
        secrets: [
          { secretKey: 'STRIPE_SECRET_KEY', secretValue: 'sk_live_SHOULD_NEVER_APPEAR', secretPath: '/', version: 3, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z' },
          { secretKey: 'DATABASE_URL', secretValue: 'postgres://SHOULD_NEVER_APPEAR', secretPath: '/db', version: 1, createdAt: '2026-06-01T00:00:00Z', updatedAt: '2026-06-01T00:00:00Z' },
        ],
      });
    }
    const page = pages[url];
    if (!page) return new Response('nope', { status: 404 });
    return new Response(page.body, { status: page.status ?? 200, headers: page.location ? { location: page.location } : {} });
  };

  const a = await call('POST', '/auth/register', { username: 'admin', password: 'a long password 1' });
  admin = cookieOf(a.res);
  const invite = await call('POST', '/invites', undefined, admin);
  friend = cookieOf((await call('POST', '/auth/register', { username: 'friend', password: 'a long password 2', invite: invite.body.code })).res);
});

describe('feed parsing', () => {
  test('RSS: text only, unsafe links dropped', () => {
    const f = parseFeed(RSS, 'https://blog.example.com/feed.xml');
    expect(f.title).toBe('Example & Co');
    expect(f.items[0]).toMatchObject({ guid: 'p2', title: 'Second post', url: 'https://blog.example.com/2', summary: 'Hello world & more' });
    expect(f.items[1]!.url).toBeNull();
  });
  test('Atom and changelog shorthands', () => {
    expect(parseFeed(ATOM, 'https://github.com/acme/tool/releases.atom').items[0]).toMatchObject({ title: 'v2.0.0', summary: 'Big release' });
    expect(changelogUrl('acme/tool')).toBe('https://github.com/acme/tool/releases.atom');
    expect(changelogUrl('https://github.com/acme/tool/')).toBe('https://github.com/acme/tool/releases.atom');
    expect(changelogUrl('https://example.com/changelog.xml')).toBe('https://example.com/changelog.xml');
  });
  test('private address detection', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1']) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('feeds and changelogs', () => {
  let feedId: string;

  test('subscribe, list, read state', async () => {
    const f = await call('POST', '/feeds', { kind: 'rss', url: 'https://blog.example.com/feed.xml' }, friend);
    expect(f.status).toBe(201);
    expect(f.body).toMatchObject({ title: 'Example & Co', unread: 2, lastError: null });
    feedId = f.body.id;
    expect((await call('POST', '/feeds', { kind: 'rss', url: 'https://blog.example.com/feed.xml' }, friend)).status).toBe(409);

    const items = (await call('GET', '/feed-items?kind=rss', undefined, friend)).body;
    expect(items.map((i: any) => i.title)).toEqual(['Second post', 'Bad link']);

    await call('POST', '/feed-items/read', { ids: [items[0].id] }, friend);
    expect((await call('GET', '/feed-items?kind=rss&unread=true', undefined, friend)).body).toHaveLength(1);
    await call('POST', '/feed-items/read', { kind: 'rss' }, friend);
    expect((await call('GET', '/feeds?kind=rss', undefined, friend)).body[0].unread).toBe(0);
  });

  test('refresh adds nothing twice and keeps read state', async () => {
    expect((await call('POST', '/feeds/refresh?kind=rss', undefined, friend)).body.refreshed).toBe(1);
    const items = (await call('GET', '/feed-items?kind=rss', undefined, friend)).body;
    expect(items).toHaveLength(2);
    expect(items.every((i: any) => i.read)).toBe(true);
  });

  test('changelogs are a separate list', async () => {
    const c = await call('POST', '/feeds', { kind: 'changelog', url: 'acme/tool' }, friend);
    expect(c.body.url).toBe('https://github.com/acme/tool/releases.atom');
    expect((await call('GET', '/feed-items?kind=changelog', undefined, friend)).body[0].title).toBe('v2.0.0');
    expect((await call('GET', '/feeds?kind=rss', undefined, friend)).body).toHaveLength(1);
  });

  test('bad feeds are refused and not kept', async () => {
    expect((await call('POST', '/feeds', { kind: 'rss', url: 'https://blog.example.com/not-a-feed' }, friend)).status).toBe(400);
    expect((await call('POST', '/feeds', { kind: 'rss', url: 'ftp://blog.example.com/x' }, friend)).status).toBe(400);
    expect((await call('GET', '/feeds?kind=rss', undefined, friend)).body).toHaveLength(1);
  });

  test('non-admins cannot point the server at private addresses, even via redirect', async () => {
    expect((await call('POST', '/feeds', { kind: 'rss', url: 'http://127.0.0.1:8080/feed' }, friend)).status).toBe(403);
    expect((await call('POST', '/feeds', { kind: 'rss', url: 'https://intranet.example.com/feed' }, friend)).status).toBe(403);
    expect((await call('POST', '/feeds', { kind: 'rss', url: 'https://blog.example.com/moved' }, friend)).status).toBe(403);
    expect(requests.some((r) => r.url.includes('10.0.0.5') || r.url.includes('127.0.0.1') || r.url.includes('intranet'))).toBe(false);
  });

  test('feeds are private to their owner', async () => {
    expect((await call('GET', '/feeds', undefined, admin)).body).toEqual([]);
    expect((await call('DELETE', `/feeds/${feedId}`, undefined, admin)).status).toBe(404);
    expect((await call('DELETE', `/feeds/${feedId}`, undefined, friend)).status).toBe(200);
  });
});

describe('API costs', () => {
  test('provider sources read through the provider and never return the key', async () => {
    providers.anthropic = async (key) => {
      if (key !== 'sk-ant-admin-test-key') throw new Error('401: invalid x-api-key');
      return { monthSpend: 42.5, balance: null };
    };
    providers.openrouter = async () => ({ monthSpend: null, balance: 74.75 });

    const a = await call('POST', '/costs', { kind: 'anthropic', name: 'Anthropic', key: 'sk-ant-admin-test-key' }, friend);
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ monthSpend: 42.5, balance: null, error: null });
    expect(JSON.stringify(a.body)).not.toContain('sk-ant');

    const stored = db.select().from(costSources).all()[0]!;
    expect(stored.secret).not.toContain('sk-ant');
    expect(unseal(stored.secret!)).toBe('sk-ant-admin-test-key');

    const bad = await call('POST', '/costs', { kind: 'anthropic', name: 'Wrong', key: 'sk-ant-admin-wrong' }, friend);
    expect(bad.body.error).toContain('401');
    expect((await call('PATCH', `/costs/${bad.body.id}`, { key: 'sk-ant-admin-test-key' }, friend)).body.error).toBeNull();

    await call('POST', '/costs', { kind: 'openrouter', name: 'OpenRouter', key: 'sk-or-management' }, friend);
    const all = (await call('POST', '/costs/refresh', undefined, friend)).body;
    expect(all.map((s: any) => s.balance)).toEqual([null, null, 74.75]);
  });

  test('manual entries, validation and privacy', async () => {
    const m = await call('POST', '/costs', { kind: 'manual', name: 'Fal', balance: 12.5, note: 'prepaid' }, friend);
    expect(m.body).toMatchObject({ kind: 'manual', balance: 12.5, monthSpend: null });
    expect((await call('PATCH', `/costs/${m.body.id}`, { balance: 9, monthSpend: 3.5 }, friend)).body).toMatchObject({ balance: 9, monthSpend: 3.5 });
    expect((await call('POST', '/costs', { kind: 'anthropic', name: 'x' }, friend)).status).toBe(400);
    expect((await call('GET', '/costs', undefined, admin)).body).toEqual([]);
    expect((await call('DELETE', `/costs/${m.body.id}`, undefined, admin)).status).toBe(404);
  });

  test('sealed values do not open with tampering', () => {
    const s = seal('secret');
    expect(unseal(s)).toBe('secret');
    expect(() => unseal(s.slice(0, -2) + 'AA')).toThrow();
  });
});

describe('vault', () => {
  const conn = { name: 'Atlas', siteUrl: 'https://infisical.example.com', clientId: 'cid', clientSecret: 'right-secret', projectId: 'proj', environments: ['dev', 'prod'] };

  test('connection is checked before it is saved, and the client secret is sealed', async () => {
    expect((await call('POST', '/vault/connections', { ...conn, clientSecret: 'wrong' }, friend)).status).toBe(400);
    const c = await call('POST', '/vault/connections', conn, friend);
    expect(c.status).toBe(201);
    expect(JSON.stringify(c.body)).not.toContain('right-secret');
    expect(db.select().from(vaultConnections).all()[0]!.clientSecret).not.toContain('right-secret');
  });

  test('lists names and dates only; values are neither requested nor passed on', async () => {
    const id = (await call('GET', '/vault/connections', undefined, friend)).body[0].id;
    const res = await call('GET', `/vault/connections/${id}/secrets?environment=prod`, undefined, friend);
    expect(res.status).toBe(200);
    expect(res.body.map((s: any) => s.key)).toEqual(['STRIPE_SECRET_KEY', 'DATABASE_URL']);
    expect(Object.keys(res.body[0]).sort()).toEqual(['createdAt', 'key', 'path', 'updatedAt', 'version']);
    expect(JSON.stringify(res.body)).not.toContain('SHOULD_NEVER_APPEAR');

    const listing = requests.find((r) => r.url.includes('/api/v4/secrets'))!;
    expect(new URL(listing.url).searchParams.get('viewSecretValue')).toBe('false');

    expect((await call('GET', `/vault/connections/${id}/secrets?environment=staging`, undefined, friend)).status).toBe(400);
    expect((await call('GET', `/vault/connections/${id}/secrets?environment=prod`, undefined, admin)).status).toBe(404);
  });

  test('a self-hosted Infisical on a private address needs an admin', async () => {
    const lan = { ...conn, name: 'LAN', siteUrl: 'https://intranet.example.com' };
    expect((await call('POST', '/vault/connections', lan, friend)).status).toBe(403);
    expect((await call('POST', '/vault/connections', lan, admin)).status).toBe(201);
  });
});

describe('terminal', () => {
  const { generateKeyPairSync, sign, createHash, verify } = require('node:crypto');
  const { keyBlob, p256Point, webauthnSignature, agentConnection, SIG_TYPE } = require('../src/server/apps/terminal/wire');
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki: Buffer = pair.publicKey.export({ format: 'der', type: 'spki' });
  const key = { label: 'bitwarden', credentialId: 'Y3JlZA', publicKey: spki.toString('base64url'), rpId: 'helm.example.com' };

  test('admins only by default; never API tokens', async () => {
    expect((await call('GET', '/terminal', undefined, friend)).body).toMatchObject({ allowed: false, keys: [], hosts: [] });
    expect((await call('POST', '/terminal/keys', key, friend)).status).toBe(403);
    const token = (await call('POST', '/tokens', { name: 't' }, admin)).body.token;
    const res = await app.request('/api/terminal/hosts', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'x', host: 'example.com', username: 'root' }),
    });
    expect(res.status).toBe(403);
  });

  test('a passkey becomes an authorized_keys line bound to the site', async () => {
    const k = await call('POST', '/terminal/keys', key, admin);
    expect(k.status).toBe(201);
    const [type, blob, comment] = k.body.authorizedKey.split(' ');
    expect(type).toBe('sk-ecdsa-sha2-nistp256@openssh.com');
    expect(Buffer.from(blob, 'base64').equals(keyBlob(p256Point(spki), 'helm.example.com'))).toBe(true);
    expect(Buffer.from(blob, 'base64').includes(Buffer.from('helm.example.com'))).toBe(true);
    expect(comment).toBe('helm-admin-bitwarden');
    // not a P-256 key
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' });
    expect((await call('POST', '/terminal/keys', { ...key, publicKey: rsa.toString('base64url') }, admin)).status).toBe(400);
  });

  test('host fields cannot smuggle ssh options or shell syntax', async () => {
    const bad = [
      { host: '-oProxyCommand=sh', username: 'root' },
      { host: 'example.com', username: '-oProxyCommand=sh' },
      { host: 'example.com;id', username: 'root' },
      { host: 'a b', username: 'root' },
      { host: 'example.com', username: 'root@evil' },
    ];
    for (const b of bad) expect((await call('POST', '/terminal/hosts', { name: 'x', ...b }, admin)).status).toBe(400);
    const ok = await call('POST', '/terminal/hosts', { name: 'lab', host: 'lab.example.com', port: 2222, username: 'josh' }, admin);
    expect(ok.body).toMatchObject({ host: 'lab.example.com', port: 2222, hostKeyPinned: false });
  });

  test('a WebAuthn assertion is packed into the signature sshd expects, via the agent protocol', async () => {
    const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
    const blob = keyBlob(p256Point(spki), 'helm.example.com');
    const data = Buffer.from('ssh login data to be signed');

    // what the browser and authenticator do
    const assert = (challenge: Buffer) => {
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: challenge.toString('base64url'), origin: 'https://helm.example.com', crossOrigin: false }));
      const authenticatorData = Buffer.concat([createHash('sha256').update('helm.example.com').digest(), Buffer.from([0x05]), u32(7)]);
      const signature = sign('sha256', Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]), pair.privateKey);
      return { authenticatorData, clientDataJSON, signature };
    };

    const replies: Buffer[] = [];
    const feed = agentConnection([{ blob, comment: 'k' }], async (_k: unknown, d: Buffer) => webauthnSignature(assert(d)), (b: Buffer) => replies.push(b));
    feed(Buffer.concat([u32(1), Buffer.from([11])])); // list identities
    feed(Buffer.concat([u32(1 + 4 + blob.length + 4 + data.length + 4), Buffer.from([13]), u32(blob.length), blob, u32(data.length), data, u32(0)]));
    await Bun.sleep(20);

    expect(replies[0]![4]).toBe(12);
    expect(replies[0]!.includes(blob)).toBe(true);
    const reply = replies[1]!;
    expect(reply[4]).toBe(14);

    // walk the signature blob: type, ecdsa(r,s), flags, counter, origin, clientData, extensions
    let o = 9; // frame length, type byte, outer string length
    const read = () => { const n = reply.readUInt32BE(o); const v = reply.subarray(o + 4, o + 4 + n); o += 4 + n; return v; };
    expect(read().toString()).toBe(SIG_TYPE);
    const rs = read();
    expect(reply[o]).toBe(0x05);
    expect(reply.readUInt32BE(o + 1)).toBe(7);
    o += 5;
    expect(read().toString()).toBe('https://helm.example.com');
    const clientData = read();
    expect(JSON.parse(clientData.toString()).challenge).toBe(data.toString('base64url'));
    expect(read().length).toBe(0);
    expect(o).toBe(reply.length);

    // and the r,s pair really is the passkey's signature over authData || sha256(clientData)
    let p = 0;
    const mp = () => { const n = rs.readUInt32BE(p); const v = rs.subarray(p + 4, p + 4 + n); p += 4 + n; return v.length === 33 ? v.subarray(1) : Buffer.concat([Buffer.alloc(32 - v.length), v]); };
    const p1363 = Buffer.concat([mp(), mp()]);
    const signed = Buffer.concat([createHash('sha256').update('helm.example.com').digest(), Buffer.from([0x05]), u32(7), createHash('sha256').update(clientData).digest()]);
    expect(verify('sha256', signed, { key: pair.publicKey, dsaEncoding: 'ieee-p1363' }, p1363)).toBe(true);

    // an unknown key is refused
    const other: Buffer[] = [];
    const feed2 = agentConnection([], async () => null, (b: Buffer) => other.push(b));
    feed2(Buffer.concat([u32(1 + 4 + blob.length + 4 + data.length + 4), Buffer.from([13]), u32(blob.length), blob, u32(data.length), data, u32(0)]));
    await Bun.sleep(5);
    expect(other[0]![4]).toBe(5);
  });
});
