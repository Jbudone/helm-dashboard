import { afterAll, beforeAll, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { openDb } from '../src/server/db';
import { createApp } from '../src/server/app';
import { komodoConnections } from '../src/server/db/schema';
import { net } from '../src/server/lib/net';

const db = openDb(':memory:');
const app = createApp(db);
const realNet = { ...net };
const KEY = 'K-KEY_NEVER_SHOWN';
const SECRET = 'S-SECRET_NEVER_SHOWN';
let owner: string, friend: string, token: string;

const item = (type: string, name: string, info: object, template = false) => ({ id: name, type, name, template, tags: [], info });
const DATA: Record<string, unknown> = {
  ListServers: [
    item('Server', 'alpha', { state: 'Ok', address: 'https://10.9.8.7:8120', public_ip: '203.0.113.9' }),
    item('Server', 'beta', { state: 'NotOk', err: { error: 'connect 10.9.8.6 refused' } }),
    item('Server', 'gamma', { state: 'Disabled' }),
  ],
  ListStacks: [
    item('Stack', 'media', { state: 'running', services: [{ service: 'a', image: 'a:1', update_available: false }, { service: 'b', image: 'b:1', update_available: true }] }),
    item('Stack', 'docs', { state: 'unhealthy', services: [], missing_files: ['/srv/hidden/compose.yaml'] }),
    item('Stack', 'old', { state: 'down', services: [] }),
    item('Stack', 'a template', { state: 'down', services: [] }, true),
  ],
  ListDeployments: [item('Deployment', 'web', { state: 'running', update_available: true, image: 'x' }), item('Deployment', 'new', { state: 'not_deployed', update_available: false })],
  ListAlerts: {
    alerts: [
      { ts: 1000, resolved: false, level: 'WARNING', data: { type: 'ServerDisk', data: { name: 'alpha', path: '/mnt/hidden', used_gb: 9, total_gb: 10 } } },
      { ts: 2000, resolved: false, level: 'CRITICAL', data: { type: 'ServerUnreachable', data: { name: 'beta', err: { error: 'connect 10.9.8.6' } } } },
      { ts: 3000, resolved: true, level: 'CRITICAL', data: { type: 'StackUnhealthy', data: { name: 'docs' } } },
      { ts: 4000, resolved: false, level: 'OK', data: { type: 'StackAutoUpdated', data: { name: 'media' } } },
    ],
    next_page: null,
  },
};

let komodo: (type: string) => Response;
let requests: { url: string; method?: string; body: any; key: string | null; secret: string | null }[] = [];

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
  call('PUT', '/homelab/komodo', { url: 'https://komodo.example.com/', apiKey: KEY, apiSecret: SECRET, ...over }, auth);
const read = (auth?: { cookie?: string; token?: string }) => call('GET', '/homelab/komodo', undefined, auth);

beforeAll(async () => {
  net.resolve = async (host) => [host === 'komodo.lan' ? '192.168.1.20' : '93.184.216.34'];
  net.fetch = async (url, init) => {
    const headers = new Headers(init.headers);
    const body = JSON.parse(String(init.body));
    requests.push({ url, method: init.method, body, key: headers.get('x-api-key'), secret: headers.get('x-api-secret') });
    return komodo(body.type);
  };
  owner = cookieOf((await call('POST', '/auth/register', { username: 'me', password: 'a long password 1' }, {})).res);
  const invite = await call('POST', '/invites');
  friend = cookieOf((await call('POST', '/auth/register', { username: 'friend', password: 'a long password 2', invite: invite.body.code }, {})).res);
  token = (await call('POST', '/tokens', { name: 'agent', scope: 'write' })).body.token;
});
beforeEach(async () => {
  setSystemTime();
  await call('DELETE', '/homelab/komodo');
  komodo = (type) => Response.json(DATA[type]);
  requests = [];
});
afterAll(() => {
  setSystemTime();
  Object.assign(net, realNet);
});

test('reads as not connected at first', async () => {
  expect((await read()).body).toEqual({ url: null, items: [], alerts: [], checkedAt: null, error: null });
});

test('shows servers, stacks and deployments, trouble first, without templates', async () => {
  expect((await connect()).status).toBe(200);
  const { body } = await read();
  expect(body.url).toBe('https://komodo.example.com');
  expect(body.items).toEqual([
    { kind: 'server', name: 'beta', state: 'not ok', health: 'bad', updateAvailable: false },
    { kind: 'server', name: 'alpha', state: 'ok', health: 'ok', updateAvailable: false },
    { kind: 'server', name: 'gamma', state: 'disabled', health: 'off', updateAvailable: false },
    { kind: 'stack', name: 'docs', state: 'unhealthy', health: 'bad', updateAvailable: false },
    { kind: 'stack', name: 'media', state: 'running', health: 'ok', updateAvailable: true },
    { kind: 'stack', name: 'old', state: 'down', health: 'off', updateAvailable: false },
    { kind: 'deployment', name: 'web', state: 'running', health: 'ok', updateAvailable: true },
    { kind: 'deployment', name: 'new', state: 'not deployed', health: 'off', updateAvailable: false },
  ]);
});

test('shows open warnings and critical alerts, critical first', async () => {
  await connect();
  expect((await read()).body.alerts).toEqual([
    { level: 'critical', title: 'Server unreachable', name: 'beta', since: 2000 },
    { level: 'warning', title: 'Server disk', name: 'alpha', since: 1000 },
  ]);
});

test('an alert without details is still shown, and does not hide the rest', async () => {
  const alerts = [{ ts: 5, resolved: false, level: 'WARNING', data: { type: 'Custom' } }, { ts: 4, resolved: false, level: 'WARNING', data: { type: 'BuildFailed', data: { name: null } } }];
  komodo = (type) => Response.json(type === 'ListAlerts' ? { alerts } : DATA[type]);
  const { body } = await connect();
  expect(body.items).toHaveLength(8);
  expect(body.alerts).toEqual([
    { level: 'warning', title: 'Custom', name: null, since: 5 },
    { level: 'warning', title: 'Build failed', name: null, since: 4 },
  ]);
});

test('only ever sends read requests, for full lists', async () => {
  await connect();
  expect(requests.map((r) => r.body.type).sort()).toEqual(['ListAlerts', 'ListDeployments', 'ListServers', 'ListStacks']);
  for (const r of requests) expect(r).toMatchObject({ url: 'https://komodo.example.com/read', method: 'POST', key: KEY, secret: SECRET });
  expect(requests.find((r) => r.body.type === 'ListStacks')!.body.params).toEqual({ limit: 0 });
  expect(requests.find((r) => r.body.type === 'ListAlerts')!.body.params).toEqual({ query: { resolved: false } });
});

test('an unfamiliar state is a warning, not healthy', async () => {
  komodo = (type) => Response.json(type === 'ListStacks' ? [item('Stack', 'odd', { state: 'brand_new', services: [] })] : type === 'ListAlerts' ? { alerts: [] } : []);
  expect((await connect()).body.items).toEqual([{ kind: 'stack', name: 'odd', state: 'brand new', health: 'warn', updateAvailable: false }]);
});

test('never returns the key, the secret, addresses or paths, and stores both encrypted', async () => {
  const mcp = await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_homelab', arguments: {} } }, { token });
  expect(mcp.status).toBe(200);
  const connected = await connect();
  const agent = await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_homelab', arguments: {} } }, { token });
  expect(JSON.stringify(agent.body)).toContain('media');
  const all = JSON.stringify([connected.body, (await read()).body, agent.body]);
  for (const hidden of [KEY, SECRET, '10.9.8', '203.0.113', 'hidden']) expect(all).not.toContain(hidden);
  const row = JSON.stringify(db.select().from(komodoConnections).get());
  expect(row).not.toContain(KEY);
  expect(row).not.toContain(SECRET);
});

test('is not saved when the key is refused or the page is not Komodo', async () => {
  const bad = [
    () => new Response('no', { status: 401 }),
    () => new Response('boom', { status: 500 }),
    () => new Response('<html>Sign in</html>'),
    () => Response.json({ hello: 1 }),
  ];
  for (const answer of bad) {
    komodo = answer;
    expect((await connect()).status).toBe(400);
  }
  expect(db.select().from(komodoConnections).all()).toEqual([]);
});

test('when Komodo stops answering, it says so and shows nothing old', async () => {
  await connect();
  setSystemTime(Date.now() + 60_000);
  komodo = () => {
    throw new Error('ECONNREFUSED 10.1.2.3');
  };
  const { status, body } = await read();
  expect(status).toBe(200);
  expect(body).toMatchObject({ items: [], alerts: [] });
  expect(body.error).toContain('Komodo');
  expect(body.error).not.toContain('10.1.2.3');
});

test('is asked at most every 30 seconds', async () => {
  await connect();
  await read();
  expect(requests).toHaveLength(4);
  setSystemTime(Date.now() + 31_000);
  await read();
  expect(requests).toHaveLength(8);
});

test('is connected and disconnected in a browser only, and is private to that account', async () => {
  expect((await connect({}, { token })).status).toBe(403);
  await connect();
  expect((await call('DELETE', '/homelab/komodo', undefined, { token })).status).toBe(403);
  expect((await read({ cookie: friend })).body.url).toBeNull();
  expect((await read({ token })).body.items).toHaveLength(8);
});

test('friends cannot point Helm at the private network', async () => {
  expect((await connect({ url: 'http://komodo.lan' }, { cookie: friend })).status).toBe(403);
  expect((await connect({ url: 'http://komodo.lan' })).status).toBe(200);
});

test('disconnecting forgets the key', async () => {
  await connect();
  expect((await call('DELETE', '/homelab/komodo')).status).toBe(200);
  expect(db.select().from(komodoConnections).all()).toEqual([]);
  expect((await read()).body.items).toEqual([]);
});
