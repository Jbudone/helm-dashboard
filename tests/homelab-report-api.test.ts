import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/server/db';
import { createApp } from '../src/server/app';
import { net } from '../src/server/lib/net';
import { STALE_AFTER, daysUntilFull, isStale, labServices, reportProblems, splitServices } from '../src/shared/homelab';
import type { KomodoItem, LabContainer, LabReport, UptimeMonitor } from '../src/shared/types';

const NOW = Date.now();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const box = (name: string, over: Partial<LabContainer> = {}): LabContainer => ({
  name, stack: name, service: name, state: 'running', health: null, exitCode: null, restarts: 0, startedAt: NOW - DAY, deployedAt: NOW - DAY,
  commit: null, commitUrl: null, version: '1.0', builtAt: null, cpu: 1, memory: 1000, parked: false, finished: false, ...over,
});
const report = (over: Partial<LabReport> = {}): LabReport => ({
  schemaVersion: 1, generatedAt: NOW, bootAt: NOW - DAY,
  cpu: { cores: 4, percent: 5, avg30: 5, load: [0.1, 0.1, 0.1], tempC: 50 },
  memory: { total: 1000, available: 600, swapTotal: 0, swapFree: 0 },
  disks: [{ mount: '/', total: 1000, used: 100, free: 900 }], dockerReclaimable: null, gpus: [], processes: { cpu: [], memory: [] },
  containers: [], outside: [], links: [], failedUnits: [], backup: null, history: { mounts: ['/'], day: [], month: [] }, missing: [], ...over,
});
const levels = (over: Partial<LabReport>) => reportProblems(report(over), NOW).map((p) => p.level);
const monitor = (name: string, over: Partial<UptimeMonitor> = {}): UptimeMonitor => ({ name, status: 'up', responseMs: 1, uptimeDay: 1, uptimeMonth: 1, certDays: null, site: null, ...over });

describe('what is worth a look', () => {
  test('a healthy server has no problems', () => expect(levels({ containers: [box('a')] })).toEqual([]));

  test('disks', () => {
    const disk = (used: number) => ({ disks: [{ mount: '/', total: 1000, used, free: 1000 - used }] });
    expect([levels(disk(749)), levels(disk(750)), levels(disk(899)), levels(disk(900))]).toEqual([[], ['warn'], ['warn'], ['bad']]);
    expect(reportProblems(report(disk(790)), NOW)[0]!.text).toBe('System disk is 79% full');
  });

  test('disk forecast', () => {
    const filling = (perDay: number, points: number, now = 50): Partial<LabReport> => ({
      disks: [{ mount: '/', total: 1000, used: now * 10, free: 1000 - now * 10 }],
      history: { mounts: ['/'], day: [], month: Array.from({ length: points }, (_, i) => ({ t: NOW - (points - 1 - i) * DAY, cpu: null, memory: 1, disks: [now - (points - 1 - i) * perDay] })) },
    });
    expect(daysUntilFull(report(filling(5, 5)), '/')).toBeCloseTo(10, 0);
    expect(levels(filling(5, 5))).toEqual(['warn']); // 10 days
    expect(levels(filling(10, 5))).toEqual(['bad']); // 5 days
    expect(levels(filling(1, 5))).toEqual([]); // 50 days
    expect(daysUntilFull(report(filling(5, 4)), '/')).toBeNull();
    expect(daysUntilFull(report(filling(0, 14)), '/')).toBeNull();
    expect(daysUntilFull(report(filling(-2, 14)), '/')).toBeNull();
    expect(daysUntilFull(report(), '/elsewhere')).toBeNull();
  });

  test('memory and CPU', () => {
    const mem = (available: number) => ({ memory: { total: 1000, available, swapTotal: 0, swapFree: 0 } });
    expect([levels(mem(150)), levels(mem(149)), levels(mem(50)), levels(mem(49))]).toEqual([[], ['warn'], ['warn'], ['bad']]);
    const cpu = (avg30: number | null) => ({ cpu: { cores: 4, percent: 100, avg30, load: [1, 1, 1], tempC: 95 } });
    expect([levels(cpu(null)), levels(cpu(89.9)), levels(cpu(90))]).toEqual([[], [], ['warn']]);
  });

  test('GPUs', () => {
    const gpu = (tempC: number | null) => ({ gpus: [{ index: 1, name: 'Card', percent: 1, memUsed: 1, memTotal: 2, tempC }] });
    expect([levels(gpu(null)), levels(gpu(84)), levels(gpu(85)), levels(gpu(90))]).toEqual([[], [], ['warn'], ['bad']]);
  });

  test('containers', () => {
    const one = (over: Partial<LabContainer>) => levels({ containers: [box('a', over)] });
    expect(one({ health: 'unhealthy' })).toEqual(['bad']);
    expect(one({ state: 'restarting' })).toEqual(['bad']);
    expect(one({ state: 'exited', exitCode: 1 })).toEqual(['bad']);
    expect(one({ state: 'exited', exitCode: 0, parked: true })).toEqual([]);
    expect(one({ state: 'exited', exitCode: 0, finished: true })).toEqual([]);
    expect(one({ restarts: 2, startedAt: NOW - 59 * MIN })).toEqual(['warn']);
    expect(one({ restarts: 2, startedAt: NOW - 61 * MIN })).toEqual([]);
    expect(one({ restarts: 0, startedAt: NOW - MIN })).toEqual([]);
    expect(one({ health: 'starting', startedAt: NOW - 11 * MIN })).toEqual(['warn']);
    expect(one({ health: 'starting', startedAt: NOW - 9 * MIN })).toEqual([]);
  });

  test('services outside Docker, system services and unreadable sources', () => {
    expect(levels({ outside: [{ name: 'ide', up: false, parked: false }] })).toEqual(['bad']);
    expect(levels({ outside: [{ name: 'ide', up: false, parked: true }] })).toEqual([]);
    expect(levels({ failedUnits: ['web.service'] })).toEqual(['bad']);
    expect(levels({ missing: ['docker'] })).toEqual(['bad']);
    expect(levels({ missing: ['gpu'] })).toEqual(['warn']);
  });

  test('backups', () => {
    const backup = (last: number | null, watched = 100 * HOUR) => levels({ backup: { lastSuccess: last === null ? null : NOW - last, watchedSince: NOW - watched } });
    expect([backup(26 * HOUR), backup(26 * HOUR + 1), backup(50 * HOUR), backup(50 * HOUR + 1)]).toEqual([[], ['warn'], ['warn'], ['bad']]);
    expect([backup(null, HOUR), backup(null, 27 * HOUR), backup(null, 51 * HOUR)]).toEqual([[], ['warn'], ['bad']]);
  });

  test('red comes first', () => expect(levels({ missing: ['gpu'], failedUnits: ['x.service'] })).toEqual(['bad', 'warn']));

  test('a report is old after five minutes', () => {
    expect(isStale(report({ generatedAt: NOW - STALE_AFTER }), NOW)).toBe(false);
    expect(isStale(report({ generatedAt: NOW - STALE_AFTER - 1 }), NOW)).toBe(true);
    expect(isStale(report({ generatedAt: NOW + 10 * MIN }), NOW)).toBe(true); // a wrong clock would hide its age
  });
});

test('splits services by the ones put aside, and a new one starts in the main list', () => {
  const r = report({ containers: [box('wiki'), box('a')], outside: [{ name: 'wiki', up: true, parked: false }] });
  const { main, quiet } = splitServices(labServices(r, [], [], NOW).services, ['wiki', 'long gone']);
  expect(quiet.map((s) => s.key)).toEqual(['wiki']);
  expect(main.map((s) => s.key).sort()).toEqual(['a', 'outside wiki']);
});

describe('one row per service', () => {
  const link = (service: string, label = 'Private', url = `https://${service}.example.com`) => ({ service, label, url });
  const names = (r: LabReport, monitors: UptimeMonitor[] = [], komodo: KomodoItem[] = []) =>
    labServices(r, monitors, komodo, NOW).services.map((s) => [s.name, s.supporting.map((c) => c.name)]);

  test('helpers fold under the service they belong to', () => {
    const r = report({
      containers: ['chat', 'gateway', 'gateway-db', 'models'].map((n) => box(`ai-${n}-1`, { stack: 'ai', service: n })),
      links: [link('ai-chat-1'), link('ai-gateway-1')],
    });
    expect(names(r)).toEqual([['chat', ['ai-models-1']], ['gateway', ['ai-gateway-db-1']]]);
  });

  test('a stack without addresses is one row, and a lone container is one too', () => {
    const r = report({ containers: [box('proxy', { stack: 'edge', service: 'proxy' }), box('tunnel', { stack: 'edge', service: 'tunnel' }), box('solo', { stack: null, service: null })] });
    expect(names(r)).toEqual([['edge', ['tunnel']], ['solo', []]]);
  });

  test('the only service with an address goes by the name of its stack', () => {
    const r = report({ containers: [box('manager-core-1', { stack: 'manager', service: 'core' }), box('manager-db-1', { stack: 'manager', service: 'db' })], links: [link('manager-core-1')] });
    expect(names(r)).toEqual([['manager', ['manager-db-1']]]);
  });

  test('trouble in a helper shows on the row and moves it up; parked goes last', () => {
    const r = report({
      containers: [box('a'), box('b'), box('b-db', { stack: 'b', service: 'b-db', state: 'exited', exitCode: 1 }), box('0-ide', { state: 'exited', parked: true })],
      links: [link('a'), link('b')], outside: [{ name: 'deck', up: true, parked: false }],
    });
    const rows = labServices(r, [], [], NOW).services;
    expect(rows.map((s) => [s.name, s.status])).toEqual([['b', 'bad'], ['a', 'ok'], ['deck', 'ok'], ['0-ide', 'off']]);
    expect(rows[0]!.problems[0]!.text).toContain('b-db');
  });

  test('monitors match by address, then by name, and the rest are kept', () => {
    const r = report({ containers: [box('wiki'), box('home-page')], links: [link('wiki')], outside: [{ name: 'deck', up: true, parked: false }] });
    const byUrl = monitor('Something', { site: 'wiki.example.com', status: 'down' });
    const { services, unmatched } = labServices(r, [byUrl, monitor('Home Page'), monitor('Router')], [], NOW);
    expect(services.find((s) => s.name === 'wiki')).toMatchObject({ status: 'bad', monitors: [byUrl] });
    expect(services.find((s) => s.name === 'home-page')!.monitors).toHaveLength(1);
    expect(unmatched.map((m) => m.name)).toEqual(['Router']);
  });

  test('Komodo marks updates by stack', () => {
    const item: KomodoItem = { kind: 'stack', name: 'wiki', state: 'running', health: 'ok', updateAvailable: true };
    const rows = labServices(report({ containers: [box('wiki'), box('a')] }), [], [item], NOW).services;
    expect(rows.map((s) => [s.name, s.updateAvailable])).toEqual([['a', false], ['wiki', true]]);
  });
});

describe('the report endpoint', () => {
  const dir = mkdtempSync(join(tmpdir(), 'helm-report-'));
  const file = join(dir, 'report.json');
  const app = createApp(openDb(':memory:'));
  const realNet = { ...net };
  let owner: string, friend: string, token: string;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { cookie: owner }) => {
    const res = await app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' };
  };
  const get = (headers?: Record<string, string>) => call('GET', '/homelab/report', undefined, headers);

  beforeAll(async () => {
    owner = (await call('POST', '/auth/register', { username: 'me', password: 'a long password 1' }, {})).cookie;
    const invite = (await call('POST', '/invites')).body.code;
    friend = (await call('POST', '/auth/register', { username: 'friend', password: 'a long password 2', invite }, {})).cookie;
    token = (await call('POST', '/tokens', { name: 'agent', scope: 'read' })).body.token;
  });
  beforeEach(() => {
    process.env.HELM_HOMELAB_REPORT = file;
    writeFileSync(file, JSON.stringify(report()));
  });
  afterAll(() => {
    delete process.env.HELM_HOMELAB_REPORT;
    Object.assign(net, realNet);
    rmSync(dir, { recursive: true });
  });

  test('admins and their tokens can read it, others cannot', async () => {
    const mine = await get();
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ configured: true, error: null, stale: false, problems: [], report: { schemaVersion: 1 } });
    expect((await get({ authorization: `Bearer ${token}` })).status).toBe(200);
    expect((await get({ cookie: friend })).status).toBe(403);
    expect((await get({})).status).toBe(401);
  });

  test('accepts a report with and without who uses a GPU', async () => {
    const gpu = { index: 1, name: 'GPU', percent: 0, memUsed: 1, memTotal: 2, tempC: 40 };
    writeFileSync(file, JSON.stringify(report({ gpus: [gpu, { ...gpu, use: null }, { ...gpu, use: 'Chat' }] })));
    expect((await get()).body).toMatchObject({ error: null, report: { gpus: [{}, { use: null }, { use: 'Chat' }] } });
  });

  test('says when it is not set up, missing, broken or too big', async () => {
    writeFileSync(file, '{"half":');
    expect((await get()).body).toMatchObject({ configured: true, report: null, error: expect.stringContaining('read') });
    writeFileSync(file, JSON.stringify({ ...report(), extra: 'SECRET' }));
    const refused = await get();
    expect(refused.body.report).toBeNull();
    expect(refused.body.error).toBeTruthy();
    writeFileSync(file, JSON.stringify(report()) + ' '.repeat(1024 * 1024));
    expect((await get()).body).toMatchObject({ report: null, error: expect.stringContaining('big') });
    process.env.HELM_HOMELAB_REPORT = join(dir, 'nowhere.json');
    expect((await get()).body).toMatchObject({ configured: true, report: null, error: expect.stringContaining('no report') });
    delete process.env.HELM_HOMELAB_REPORT;
    expect((await get()).body).toMatchObject({ configured: false, report: null, error: null });
  });

  test('refuses addresses that are not plain web addresses', async () => {
    for (const url of ['javascript:alert(1)', 'https://user:pass@example.com']) {
      writeFileSync(file, JSON.stringify(report({ links: [{ service: 'a', label: 'x', url }] })));
      expect((await get()).body.report).toBeNull();
    }
  });

  test('accepts what the reporter writes', async () => {
    const run = Bun.spawnSync(['python3', join(import.meta.dir, '../deploy/homelab-report.py'), 'check'], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    writeFileSync(file, run.stdout);
    expect((await get()).body).toMatchObject({ error: null, report: { schemaVersion: 1 } });
  });

  test("a monitor's address is shown only when the report already lists it, and only to admins", async () => {
    writeFileSync(file, JSON.stringify(report({ containers: [box('wiki')], links: [{ service: 'wiki', label: 'Private', url: 'https://wiki.example.com' }] })));
    const m = (id: number, url: string) => `monitor_status{monitor_id="${id}",monitor_name="M${id}",monitor_type="http",monitor_url="${url}",monitor_hostname="null",monitor_port="null"} 1`;
    net.resolve = async () => ['93.184.216.34'];
    net.fetch = async () => new Response(['# HELP monitor_status x', m(1, 'https://wiki.example.com/login'), m(2, 'https://hidden.example.com'), m(3, 'http://wiki:3000')].join('\n'));
    const sites = async (cookie: string) => {
      const res = await call('PUT', '/homelab/uptime', { url: 'https://uptime.example.com', apiKey: 'k' }, { cookie });
      const again = await call('GET', '/homelab/uptime', undefined, { cookie });
      expect(again.body.monitors).toEqual(res.body.monitors);
      return res.body.monitors.map((x: UptimeMonitor) => x.site);
    };
    expect(await sites(owner)).toEqual(['wiki.example.com', null, 'wiki']);
    expect(await sites(friend)).toEqual([null, null, null]);
  });
});
