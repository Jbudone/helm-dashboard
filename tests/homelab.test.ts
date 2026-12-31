import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { openDb } from '../src/server/db';
import { createApp } from '../src/server/app';
import { labLinks, uptimeConnections } from '../src/server/db/schema';
import { net } from '../src/server/lib/net';
import { parseMetrics } from '../src/server/apps/homelab/kuma';
import { percent } from '../src/shared/homelab';

const db = openDb(':memory:');
const app = createApp(db);
const realNet = { ...net };
const KEY = 'uk1_SHOULD_NEVER_APPEAR';
let owner: string, friend: string, token: string;

const line = (metric: string, name: string, value: string | number, extra = '', type = 'http') =>
  `${metric}{monitor_id="1",monitor_name="${name}",monitor_type="${type}",monitor_url="https://hidden.example.com",monitor_hostname="null",monitor_port="null"${extra}} ${value}`;
const METRICS = [
  '# HELP monitor_status Monitor Status (1 = UP, 0= DOWN, 2= PENDING, 3= MAINTENANCE)',
  '# TYPE monitor_status gauge',
  line('monitor_status', 'Wiki', 1),
  line('monitor_response_time', 'Wiki', 42),
  line('monitor_uptime_ratio', 'Wiki', 0.995, ',window="1d"'),
  line('monitor_uptime_ratio', 'Wiki', 0.98, ',window="30d"'),
  line('monitor_uptime_ratio', 'Wiki', 0.9, ',window="365d"'),
  line('monitor_cert_days_remaining', 'Wiki', 12),
  line('monitor_status', 'Files', 0),
  line('monitor_response_time', 'Files', -1),
  line('monitor_status', 'Media', 3),
  line('monitor_status', 'Everything', 0, '', 'group'),
  'process_cpu_user_seconds_total 12.5',
].join('\n');

let kuma: () => Response;
let requests: { url: string; auth: string | null }[] = [];

async function call(method: string, path: string, body?: unknown, auth: { cookie?: string; token?: string } = { cookie: owner }) {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(auth.token ? { authorization: `Bearer ${auth.token}` } : auth.cookie ? { cookie: auth.cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), res };
}
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;
const connect = (over: object = {}, auth?: { cookie?: string; token?: string }) =>
  call('PUT', '/homelab/uptime', { url: 'https://uptime.example.com/', apiKey: KEY, ...over }, auth);
const addLink = (over: object = {}) => call('POST', '/homelab/links', { name: 'Wiki', url: 'https://wiki.example.com', ...over });

beforeAll(async () => {
  net.resolve = async (host) => [host === 'uptime.lan' ? '192.168.1.20' : '93.184.216.34'];
  net.fetch = async (url, init) => {
    requests.push({ url, auth: new Headers(init.headers).get('authorization') });
    return kuma();
  };
  owner = cookieOf((await call('POST', '/auth/register', { username: 'me', password: 'a long password 1' }, {})).res);
  const invite = await call('POST', '/invites');
  friend = cookieOf((await call('POST', '/auth/register', { username: 'friend', password: 'a long password 2', invite: invite.body.code }, {})).res);
  token = (await call('POST', '/tokens', { name: 'agent', scope: 'write' })).body.token;
});
beforeEach(() => {
  setSystemTime();
  db.delete(labLinks).run();
  db.delete(uptimeConnections).run();
  kuma = () => new Response(METRICS);
  requests = [];
});
afterAll(() => void Object.assign(net, realNet));

describe('links', () => {
  test('can be added, changed and removed', async () => {
    const link = (await addLink({ group: 'Docs' })).body;
    expect(link).toMatchObject({ name: 'Wiki', group: 'Docs', pinned: false });
    expect((await call('PATCH', `/homelab/links/${link.id}`, { pinned: true })).body).toMatchObject({ name: 'Wiki', pinned: true });
    expect((await call('DELETE', `/homelab/links/${link.id}`)).status).toBe(200);
    expect((await call('GET', '/homelab/links')).body).toEqual([]);
  });

  test('are listed by group, then name', async () => {
    await addLink({ name: 'b', group: 'Media' });
    await addLink({ name: 'z', group: 'Docs' });
    await addLink({ name: 'A', group: 'Media' });
    expect((await call('GET', '/homelab/links')).body.map((l: any) => l.name)).toEqual(['z', 'A', 'b']);
  });

  test('only accept web addresses, when added or changed', async () => {
    expect((await addLink({ url: 'javascript:alert(1)' })).status).toBe(400);
    const link = (await addLink()).body;
    expect((await call('PATCH', `/homelab/links/${link.id}`, { url: 'data:text/html,x' })).status).toBe(400);
  });

  test('refuse a sign-in inside the address, which agents could read', async () => {
    expect((await addLink({ url: 'https://me:hunter2@wiki.example.com' })).status).toBe(400);
    expect((await addLink({ url: 'https://wiki.example.com/?page=1#top' })).status).toBe(201);
  });

  test('belong to one account', async () => {
    const link = (await addLink()).body;
    expect((await call('GET', '/homelab/links', undefined, { cookie: friend })).body).toEqual([]);
    expect((await call('PATCH', `/homelab/links/${link.id}`, { name: 'x' }, { cookie: friend })).status).toBe(404);
    expect((await call('DELETE', `/homelab/links/${link.id}`, undefined, { cookie: friend })).status).toBe(404);
  });
});

describe('uptime', () => {
  test('reads as not connected at first', async () => {
    expect((await call('GET', '/homelab/uptime')).body).toEqual({ url: null, monitors: [], checkedAt: null, error: null });
  });

  test('shows monitors after connecting, down ones first', async () => {
    expect((await connect()).status).toBe(200);
    const { body } = await call('GET', '/homelab/uptime');
    expect(body.url).toBe('https://uptime.example.com');
    expect(body.monitors.map((m: any) => [m.name, m.status])).toEqual([['Files', 'down'], ['Media', 'maintenance'], ['Wiki', 'up']]);
    expect(requests[0]).toEqual({ url: 'https://uptime.example.com/metrics', auth: `Basic ${btoa(`:${KEY}`)}` });
  });

  test('never returns the key or the addresses Uptime Kuma checks', async () => {
    const all = JSON.stringify([(await connect()).body, (await call('GET', '/homelab/uptime')).body]);
    expect(all).not.toContain(KEY);
    expect(all).not.toContain('hidden.example.com');
    expect(db.select().from(uptimeConnections).get()!.apiKey).not.toContain(KEY);
  });

  test('is not saved when the key is refused or the page is not Uptime Kuma', async () => {
    kuma = () => new Response('no', { status: 401 });
    expect((await connect()).status).toBe(400);
    kuma = () => new Response('<html>Sign in</html>');
    expect((await connect()).status).toBe(400);
    expect((await call('GET', '/homelab/uptime')).body.url).toBeNull();
  });

  test('when Uptime Kuma stops answering, it says so and shows no old statuses', async () => {
    await connect();
    setSystemTime(Date.now() + 60_000);
    kuma = () => {
      throw new Error('ECONNREFUSED 10.1.2.3');
    };
    const { status, body } = await call('GET', '/homelab/uptime');
    expect(status).toBe(200);
    expect(body.monitors).toEqual([]);
    expect(body.error).toContain('Uptime Kuma');
    expect(body.error).not.toContain('10.1.2.3');
  });

  test('is asked at most every 30 seconds', async () => {
    await connect();
    await call('GET', '/homelab/uptime');
    await call('GET', '/homelab/uptime');
    expect(requests).toHaveLength(1);
    setSystemTime(Date.now() + 31_000);
    await call('GET', '/homelab/uptime');
    expect(requests).toHaveLength(2);
  });

  test('is connected in a browser only, and is private to that account', async () => {
    expect((await connect({}, { token })).status).toBe(403);
    await connect();
    expect((await call('GET', '/homelab/uptime', undefined, { cookie: friend })).body.url).toBeNull();
  });

  test('friends cannot point Helm at the private network', async () => {
    expect((await connect({ url: 'http://uptime.lan' }, { cookie: friend })).status).toBe(403);
    expect((await connect({ url: 'http://uptime.lan' })).status).toBe(200);
  });

  test('refuses an address with a sign-in, query or fragment', async () => {
    for (const url of ['https://me:hunter2@uptime.example.com', 'https://uptime.example.com?x=1', 'https://uptime.example.com/#a'])
      expect((await connect({ url })).status).toBe(400);
    expect(requests).toEqual([]);
    expect(db.select().from(uptimeConnections).all()).toEqual([]);
  });

  test('disconnecting forgets the key', async () => {
    await connect();
    expect((await call('DELETE', '/homelab/uptime')).status).toBe(200);
    expect(db.select().from(uptimeConnections).all()).toEqual([]);
    expect((await call('GET', '/homelab/uptime')).body.monitors).toEqual([]);
  });
});

describe('reading metrics', () => {
  test('collects each monitor and leaves out groups', () => {
    const monitors = parseMetrics(METRICS)!;
    expect(monitors.map((m) => m.name)).toEqual(['Files', 'Media', 'Wiki']);
    expect(monitors[2]).toEqual({ name: 'Wiki', status: 'up', responseMs: 42, uptimeDay: 0.995, uptimeMonth: 0.98, certDays: 12, site: 'hidden.example.com' });
    expect(monitors[0]).toEqual({ name: 'Files', status: 'down', responseMs: null, uptimeDay: null, uptimeMonth: null, certDays: null, site: 'hidden.example.com' });
  });

  test('copes with quotes, braces and commas in names', () => {
    expect(parseMetrics(line('monitor_status', 'My \\"odd\\", {name}', 1))![0]!.name).toBe('My "odd", {name}');
  });

  test('tells an empty Uptime Kuma from some other page', () => {
    expect(parseMetrics('# HELP monitor_status Monitor Status')).toEqual([]);
    expect(parseMetrics('<html></html>')).toBeNull();
  });
});

test('agents can read links and uptime, but not the key', async () => {
  await connect();
  await addLink();
  const res = await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_homelab', arguments: {} } }, { token });
  const out = JSON.stringify(res.body);
  expect(out).toContain('wiki.example.com');
  expect(out).toContain('Files');
  expect(out).not.toContain(KEY);
});

test('uptime percentages are exact, and never round up to 100%', () => {
  expect([0.57, 0.995, 0.99999, 0.9999999, 1, 0].map(percent)).toEqual(['57.00%', '99.50%', '99.99%', '99.99%', '100%', '0.00%']);
});
