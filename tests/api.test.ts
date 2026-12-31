import { beforeAll, describe, expect, test } from 'bun:test';
import { openDb } from '../src/server/db';
import { createApp } from '../src/server/app';

const app = createApp(openDb(':memory:'));

type Auth = { cookie?: string; token?: string };

async function call(method: string, path: string, body?: unknown, auth: Auth = {}) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth.cookie) headers.cookie = auth.cookie;
  if (auth.token) headers.authorization = `Bearer ${auth.token}`;
  const res = await app.request(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, res };
}

const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;

let josh: Auth, sam: Auth, samId: string, joshId: string;

beforeAll(async () => {
  const first = await call('POST', '/auth/register', { username: 'Josh', password: 'correct horse battery' });
  expect(first.status).toBe(201);
  expect(first.body.role).toBe('admin');
  expect(first.body.username).toBe('josh');
  joshId = first.body.id;
  josh = { cookie: cookieOf(first.res) };

  const invite = await call('POST', '/invites', undefined, josh);
  const second = await call('POST', '/auth/register', {
    username: 'sam',
    password: 'another long password',
    invite: invite.body.code,
  });
  expect(second.status).toBe(201);
  expect(second.body.role).toBe('user');
  samId = second.body.id;
  sam = { cookie: cookieOf(second.res) };
});

describe('accounts', () => {
  test('setup is closed once a user exists', async () => {
    expect((await call('GET', '/auth/status')).body.needsSetup).toBe(false);
    const r = await call('POST', '/auth/register', { username: 'eve', password: 'long enough password' });
    expect(r.status).toBe(403);
  });

  test('an invite works only once', async () => {
    const invite = await call('POST', '/invites', undefined, josh);
    const a = await call('POST', '/auth/register', { username: 'kim', password: 'long enough password', invite: invite.body.code });
    expect(a.status).toBe(201);
    const b = await call('POST', '/auth/register', { username: 'lee', password: 'long enough password', invite: invite.body.code });
    expect(b.status).toBe(403);
  });

  test('login and bad login', async () => {
    expect((await call('POST', '/auth/login', { username: 'josh', password: 'nope nope nope' })).status).toBe(401);
    const ok = await call('POST', '/auth/login', { username: 'JOSH', password: 'correct horse battery' });
    expect(ok.status).toBe(200);
    expect((await call('GET', '/me', undefined, { cookie: cookieOf(ok.res) })).body.username).toBe('josh');
  });

  test('unauthenticated and non-admin requests are refused', async () => {
    expect((await call('GET', '/projects')).status).toBe(401);
    expect((await call('POST', '/invites', undefined, sam)).status).toBe(403);
  });

  test('cross-origin cookie writes are refused', async () => {
    const res = await app.request('/api/projects', {
      method: 'POST',
      headers: { cookie: josh.cookie!, origin: 'https://evil.example', host: 'helm.local', 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'x' }),
    });
    expect(res.status).toBe(403);
  });

  test('settings round-trip per user', async () => {
    const settings = { theme: 'terminal', accent: '#ffb454', apps: ['todos'], overview: null, lab: { quiet: ['wiki-1'], open: true } };
    expect((await call('PUT', '/me/settings', settings, sam)).status).toBe(200);
    expect((await call('GET', '/me', undefined, sam)).body.settings).toEqual(settings);
    expect((await call('GET', '/me', undefined, josh)).body.settings.theme).toBe('instrument');
    expect((await call('PUT', '/me/settings', { ...settings, theme: 'nope' }, sam)).status).toBe(400);
    // A tab or script from before a setting existed must not wipe it.
    const { lab, ...older } = settings;
    expect((await call('PUT', '/me/settings', older, sam)).body.lab).toEqual(lab);
    expect((await call('GET', '/me', undefined, sam)).body.settings).toEqual(settings);
    expect((await call('GET', '/me', undefined, josh)).body.settings.lab).toEqual({ quiet: [], open: false });
  });
});

describe('todos and sharing', () => {
  let projectId: string, todoId: string;

  test('create project and todos', async () => {
    const p = await call('POST', '/projects', { name: 'Homelab' }, josh);
    expect(p.status).toBe(201);
    expect(p.body.role).toBe('owner');
    projectId = p.body.id;

    const t = await call(
      'POST',
      `/projects/${projectId}/todos`,
      { title: 'Rotate WireGuard keys', priority: 2, dueDate: '2026-11-20', footnotes: 'Phone first\nThen laptop' },
      josh,
    );
    expect(t.status).toBe(201);
    expect(t.body).toMatchObject({ priority: 2, dueDate: '2026-11-20', done: false });
    todoId = t.body.id;

    expect((await call('POST', `/projects/${projectId}/todos`, { title: 'x', dueDate: 'tomorrow' }, josh)).status).toBe(400);
  });

  test('private by default', async () => {
    expect((await call('GET', '/projects', undefined, sam)).body).toEqual([]);
    expect((await call('GET', `/todos/${todoId}`, undefined, sam)).status).toBe(404);
    expect((await call('PATCH', `/todos/${todoId}`, { done: true }, sam)).status).toBe(404);
    expect((await call('GET', `/todos?projectId=${projectId}`, undefined, sam)).status).toBe(404);
  });

  test('viewer can read but not write; editor can write; only owner manages', async () => {
    await call('PUT', `/projects/${projectId}/members/${samId}`, { role: 'viewer' }, josh);
    const seen = await call('GET', '/projects', undefined, sam);
    expect(seen.body[0]).toMatchObject({ id: projectId, role: 'viewer', openCount: 1 });
    expect((await call('PATCH', `/todos/${todoId}`, { done: true }, sam)).status).toBe(403);

    await call('PUT', `/projects/${projectId}/members/${samId}`, { role: 'editor' }, josh);
    const done = await call('PATCH', `/todos/${todoId}`, { done: true }, sam);
    expect(done.status).toBe(200);
    expect(done.body.done).toBe(true);
    expect(done.body.doneAt).toBeGreaterThan(0);

    expect((await call('PATCH', `/projects/${projectId}`, { name: 'Mine now' }, sam)).status).toBe(403);
    expect((await call('DELETE', `/projects/${projectId}`, undefined, sam)).status).toBe(403);
    expect((await call('PUT', `/projects/${projectId}/members/${joshId}`, { role: 'viewer' }, sam)).status).toBe(403);
  });

  test('a member can leave', async () => {
    expect((await call('DELETE', `/projects/${projectId}/members/${samId}`, undefined, sam)).status).toBe(200);
    expect((await call('GET', '/projects', undefined, sam)).body).toEqual([]);
  });

  test('moving a todo needs access to the target project', async () => {
    const other = await call('POST', '/projects', { name: 'Sam only' }, sam);
    expect((await call('PATCH', `/todos/${todoId}`, { projectId: other.body.id }, josh)).status).toBe(404);
  });
});

describe('pads', () => {
  test('create, autosave, append, share', async () => {
    const pad = await call('POST', '/pads', { title: 'Ideas' }, josh);
    expect(pad.status).toBe(201);
    const id = pad.body.id;

    await call('PATCH', `/pads/${id}`, { content: '# Ideas' }, josh);
    const appended = await call('PATCH', `/pads/${id}`, { append: '- from an agent' }, josh);
    expect(appended.body.content).toBe('# Ideas\n- from an agent');

    expect((await call('GET', `/pads/${id}`, undefined, sam)).status).toBe(404);
    await call('PUT', `/pads/${id}/members/${samId}`, { role: 'viewer' }, josh);
    expect((await call('GET', `/pads/${id}`, undefined, sam)).body.role).toBe('viewer');
    expect((await call('PATCH', `/pads/${id}`, { content: 'hax' }, sam)).status).toBe(403);

    const listed = await call('GET', '/pads', undefined, sam);
    expect(listed.body[0].content).toBeUndefined();
    expect(listed.body[0].excerpt).toContain('Ideas');
  });
});

describe('API tokens and MCP', () => {
  let write: Auth, read: Auth;

  const mcp = (auth: Auth, method: string, params?: unknown) =>
    call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, auth);

  test('tokens are shown once and act as their owner', async () => {
    const w = await call('POST', '/tokens', { name: 'Hermes' }, josh);
    expect(w.status).toBe(201);
    expect(w.body.token).toStartWith('helm_pat_');
    write = { token: w.body.token };
    read = { token: (await call('POST', '/tokens', { name: 'Reader', scope: 'read' }, josh)).body.token };

    const listed = await call('GET', '/tokens', undefined, josh);
    expect(listed.body).toHaveLength(2);
    expect(JSON.stringify(listed.body)).not.toContain(w.body.token);

    expect((await call('GET', '/me', undefined, write)).body.username).toBe('josh');
    expect((await call('GET', '/me', undefined, { token: 'helm_pat_wrong' })).status).toBe(401);
  });

  test('read-only tokens cannot write; tokens cannot manage tokens or passwords', async () => {
    expect((await call('GET', '/projects', undefined, read)).status).toBe(200);
    expect((await call('POST', '/projects', { name: 'nope' }, read)).status).toBe(403);
    expect((await call('POST', '/tokens', { name: 'escalate' }, write)).status).toBe(403);
    expect((await call('PATCH', '/me', { displayName: 'x' }, write)).status).toBe(403);
  });

  test('MCP handshake and tool listing', async () => {
    const init = await mcp(write, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
    expect(init.body.result.protocolVersion).toBe('2025-06-18');
    expect((await call('POST', '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, write)).status).toBe(202);

    const all = (await mcp(write, 'tools/list')).body.result.tools.map((t: any) => t.name);
    expect(all).toContain('create_todo');
    const readOnly = (await mcp(read, 'tools/list')).body.result.tools.map((t: any) => t.name);
    expect(readOnly).toContain('list_todos');
    expect(readOnly).not.toContain('create_todo');
    expect((await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
  });

  test('MCP tools read and write real data', async () => {
    const created = await mcp(write, 'tools/call', { name: 'create_project', arguments: { name: 'Agent work' } });
    const project = JSON.parse(created.body.result.content[0].text);

    const todo = await mcp(write, 'tools/call', {
      name: 'create_todo',
      arguments: { projectId: project.id, title: 'Written by Hermes', priority: 1 },
    });
    expect(todo.body.result.isError).toBe(false);
    const todoId = JSON.parse(todo.body.result.content[0].text).id;

    await mcp(write, 'tools/call', { name: 'update_todo', arguments: { id: todoId, done: true } });
    const viaRest = await call('GET', `/todos/${todoId}`, undefined, josh);
    expect(viaRest.body).toMatchObject({ title: 'Written by Hermes', done: true, priority: 1 });

    const denied = await mcp(read, 'tools/call', { name: 'delete_todo', arguments: { id: todoId } });
    expect(denied.body.result.isError).toBe(true);
    expect((await call('GET', `/todos/${todoId}`, undefined, josh)).status).toBe(200);

    const bad = await mcp(write, 'tools/call', { name: 'create_todo', arguments: { projectId: 'missing', title: 'x' } });
    expect(bad.body.result.isError).toBe(true);
  });

  test('revoked tokens stop working', async () => {
    const t = await call('POST', '/tokens', { name: 'temp' }, josh);
    await call('DELETE', `/tokens/${t.body.id}`, undefined, josh);
    expect((await call('GET', '/me', undefined, { token: t.body.token })).status).toBe(401);
  });
});

describe('code burn', () => {
  const period = (cost: number, days: [string, number][], project = 'helm') => ({
    cost,
    calls: 10,
    sessions: 2,
    tokens: { input: 100, output: 50, cacheRead: 1000, cacheWrite: 10 },
    daily: days.map(([date, c]) => ({ date, cost: c, calls: 5 })),
    models: [{ name: 'Sonnet', cost, calls: 10, tokens: 150 }],
    projects: [{ name: project, cost, calls: 10 }],
  });
  const push = (device: string, localDate: string, todayCost: number, budget: object | null = null) => ({
    version: 1,
    device,
    localDate,
    generatedAt: Date.now(),
    codeburnVersion: '0.9.28',
    currency: 'USD',
    budget,
    periods: {
      today: period(todayCost, [[localDate, todayCost]]),
      week: period(20, [['2026-11-13', 12], ['2026-11-14', 8]]),
      '30days': period(90, [['2026-11-14', 8]]),
      month: period(60, [['2026-11-14', 8]]),
    },
  });

  let token: Auth;

  test('machines push with a token and are added together', async () => {
    token = { token: (await call('POST', '/tokens', { name: 'collector' }, josh)).body.token };
    expect((await call('GET', '/codeburn', undefined, josh)).body.devices).toEqual([]);

    const a = await call('POST', '/codeburn/ingest', push('laptop', '2026-11-14', 5, { monthly: 650 }), token);
    expect(a.status).toBe(201);
    expect((await call('POST', '/codeburn/ingest', push('desktop', '2026-11-13', 3), token)).status).toBe(201);

    const s = (await call('GET', '/codeburn?today=2026-11-14', undefined, josh)).body;
    expect(s.devices.map((d: any) => d.name).sort()).toEqual(['desktop', 'laptop']);
    expect(s.periods.week.cost).toBe(40);
    expect(s.periods.week.daily).toEqual([
      { date: '2026-11-13', cost: 24, calls: 10 },
      { date: '2026-11-14', cost: 16, calls: 10 },
    ]);
    expect(s.periods.week.models).toEqual([{ name: 'Sonnet', cost: 40, calls: 20, tokens: 300 }]);
    expect(s.periods.week.tokens.input).toBe(200);
    expect(s.budget.monthly).toBe(650);
    // the desktop last pushed yesterday, so its "today" is stale and left out
    expect(s.periods.today.cost).toBe(5);
  });

  test('a new push replaces that machine\'s snapshot', async () => {
    await call('POST', '/codeburn/ingest', push('laptop', '2026-11-14', 9), token);
    const s = (await call('GET', '/codeburn?today=2026-11-14', undefined, josh)).body;
    expect(s.devices).toHaveLength(2);
    expect(s.periods.today.cost).toBe(9);
  });

  test('usage is private, validated, and needs a write token', async () => {
    expect((await call('GET', '/codeburn', undefined, sam)).body.devices).toEqual([]);
    const read = { token: (await call('POST', '/tokens', { name: 'r', scope: 'read' }, josh)).body.token };
    expect((await call('POST', '/codeburn/ingest', push('x', '2026-11-14', 1), read)).status).toBe(403);
    expect((await call('GET', '/codeburn', undefined, read)).status).toBe(200);
    expect((await call('POST', '/codeburn/ingest', { ...push('x', '2026-11-14', 1), version: 2 }, token)).status).toBe(400);
    expect((await call('POST', '/codeburn/ingest', { version: 1, device: 'x' }, token)).status).toBe(400);
  });

  test('a machine can be forgotten, only by its owner', async () => {
    const id = (await call('GET', '/codeburn', undefined, josh)).body.devices.find((d: any) => d.name === 'desktop').id;
    expect((await call('DELETE', `/codeburn/devices/${id}`, undefined, sam)).status).toBe(404);
    expect((await call('DELETE', `/codeburn/devices/${id}`, undefined, josh)).status).toBe(200);
    expect((await call('GET', '/codeburn', undefined, josh)).body.periods.week.cost).toBe(20);
  });
});
