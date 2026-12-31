import { afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { openDb } from '../src/server/db';
import { securityReports } from '../src/server/db/schema';
import { createApp } from '../src/server/app';
import { assess } from '../src/shared/security';
import type { Me, SecurityReport } from '../src/shared/types';
import { APPS, enabledApps, overviewLayout } from '../src/web/apps/registry';

const db = openDb(':memory:');
const app = createApp(db);
const MIN = 60_000;
const NOW = new Date('2026-12-28T09:00:00Z').getTime();
let owner: string, friend: string, writeToken: string, readToken: string, friendToken: string;

async function call(method: string, path: string, body: unknown, auth: { cookie?: string; token?: string }) {
  const res = await app.request(`/api${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(auth.token ? { authorization: `Bearer ${auth.token}` } : auth.cookie ? { cookie: auth.cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), res };
}
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;
const tokenFor = async (cookie: string, scope: string) => (await call('POST', '/tokens', { name: scope, scope }, { cookie })).body.token;

const report = (over: object = {}) => ({
  schemaVersion: 1,
  generatedAt: Date.now(),
  source: 'PC',
  overall: 'ok',
  items: [],
  protections: [{ name: 'Secret scanner', state: 'running', confirmedAt: Date.now() }],
  jobs: [{ name: 'Daily file copy', result: 'ok', lastRun: Date.now() - 60 * MIN, nextRun: Date.now() + 60 * MIN }],
  counts: { scannerOpen: 4, scannerUntriaged: 1, scannerOpenWeekAgo: 6 },
  ...over,
});
const item = (over: object = {}) => ({ id: 'a', severity: 'attention', title: 'Disk space is low', since: Date.now(), action: 'Free some space', ...over });
const push = (body: unknown, token = writeToken) => call('POST', '/security/report', body, { token });
const get = (cookie = owner) => call('GET', '/security/report', undefined, { cookie });

beforeAll(async () => {
  owner = cookieOf((await call('POST', '/auth/register', { username: 'me', password: 'a long password 1' }, {})).res);
  const invite = await call('POST', '/invites', undefined, { cookie: owner });
  friend = cookieOf((await call('POST', '/auth/register', { username: 'friend', password: 'a long password 2', invite: invite.body.code }, {})).res);
  writeToken = await tokenFor(owner, 'write');
  readToken = await tokenFor(owner, 'read');
  friendToken = await tokenFor(friend, 'write');
});
beforeEach(() => void db.delete(securityReports).run());
afterEach(() => setSystemTime());

const viewer = (role: Me['role'], apps: string[] | null = null) => ({ role, settings: { theme: 'instrument', accent: null, apps, overview: null, lab: { quiet: [] as string[], open: false } } }) as const;

describe('who can use it', () => {
  test('nothing sent yet reads as null', async () => {
    expect(await get()).toMatchObject({ status: 200, body: null });
  });

  test('the owner sees the report that was pushed', async () => {
    expect((await push(report())).status).toBe(201);
    expect((await get()).body).toMatchObject({ source: 'PC', overall: 'ok', counts: { scannerOpen: 4 } });
  });

  test('other accounts can neither read nor push', async () => {
    expect((await get(friend)).status).toBe(403);
    expect((await push(report(), friendToken)).status).toBe(403);
  });

  test('API tokens cannot read it, not even the owner\'s', async () => {
    expect((await call('GET', '/security/report', undefined, { token: writeToken })).status).toBe(403);
    expect((await call('GET', '/security/report', undefined, { token: readToken })).status).toBe(403);
  });

  test('a read-only token cannot push', async () => {
    expect((await push(report(), readToken)).status).toBe(403);
  });

  test('the app and its card are offered to admins only', () => {
    expect(enabledApps(viewer('admin')).map((a) => a.id)).toContain('security');
    expect(enabledApps(viewer('user')).map((a) => a.id)).not.toContain('security');
    expect(enabledApps(viewer('user', ['security', 'todos'])).map((a) => a.id)).toEqual(['todos']);
    expect(overviewLayout(viewer('user')).map((w) => w.id)).not.toContain('security.status');
    expect(APPS.filter((a) => a.adminOnly).map((a) => a.id)).toEqual(['security']);
  });
});

describe('what is accepted', () => {
  test('a new report replaces the whole previous one', async () => {
    setSystemTime(NOW);
    await push(report({ overall: 'attention', items: [item()] }));
    expect((await get()).body.items).toHaveLength(1);
    setSystemTime(NOW + 15 * MIN);
    await push(report());
    expect((await get()).body.items).toEqual([]);
  });

  test('a delayed older report cannot overwrite a newer one', async () => {
    setSystemTime(NOW + 60 * MIN);
    await push(report({ source: 'newer' }));
    expect((await push(report({ source: 'older', generatedAt: Date.now() - MIN }))).status).toBe(409);
    expect((await get()).body.source).toBe('newer');
  });

  test('unknown fields are refused at every level', async () => {
    const extra = { path: 'x' };
    expect((await push(report(extra))).status).toBe(400);
    expect((await push(report({ items: [item(extra)] }))).status).toBe(400);
    expect((await push(report({ protections: [{ name: 'A', state: 'running', confirmedAt: null, ...extra }] }))).status).toBe(400);
    expect((await push(report({ jobs: [{ name: 'A', result: 'ok', lastRun: null, nextRun: null, ...extra }] }))).status).toBe(400);
    expect((await push(report({ counts: { scannerOpen: 1, scannerUntriaged: 1, scannerOpenWeekAgo: null, ...extra } }))).status).toBe(400);
  });

  test('text with an IP address, file path or email is refused, without repeating it', async () => {
    for (const leak of ['192.168.1.20', '/home/someone/.env', '~/.ssh/id_ed25519', 'C:\\Users\\someone', 'someone@example.com', 'fe80::1ff:fe23:4567:890a']) {
      const res = await push(report({ items: [item({ title: `Check ${leak} now` })] }));
      expect(res.status).toBe(400);
      expect(res.body.error).not.toContain(leak);
    }
  });

  test('ordinary wording is not mistaken for a leak', async () => {
    const res = await push(report({ items: [item({ title: 'npm/bun sandbox: 24/7 check failed at 09:15:30', action: 'Update to 1.2.3 and/or restart' })] }));
    expect(res.status).toBe(201);
  });

  test('a report dated in the future is refused, so it cannot stay fresh', async () => {
    expect((await push(report({ generatedAt: Date.now() + 10 * MIN }))).status).toBe(400);
  });
});

describe('how it is judged', () => {
  const stored = (over: object = {}): SecurityReport => ({ ...report({ generatedAt: NOW, protections: [], ...over }), receivedAt: NOW }) as SecurityReport;

  test('a fresh report shows the status it was sent with', () => {
    expect(assess(stored({ overall: 'attention' }), NOW + 45 * MIN)).toMatchObject({ stale: false, overall: 'attention' });
  });

  test('after 45 minutes everything becomes unknown', () => {
    const r = stored({ protections: [{ name: 'A', state: 'running', confirmedAt: NOW }] });
    const a = assess(r, NOW + 45 * MIN + 1);
    expect(a).toMatchObject({ stale: true, overall: 'unknown', running: 0 });
    expect(a.protections[0]!.state).toBe('unknown');
  });

  test('a protection nobody confirmed lately does not count as running', () => {
    const r = stored({
      protections: [
        { name: 'A', state: 'running', confirmedAt: NOW },
        { name: 'B', state: 'running', confirmedAt: NOW - 46 * MIN },
        { name: 'C', state: 'running', confirmedAt: null },
        { name: 'D', state: 'stopped', confirmedAt: NOW },
      ],
    });
    const a = assess(r, NOW);
    expect(a.running).toBe(1);
    expect(a.protections.map((p) => p.state)).toEqual(['running', 'unknown', 'unknown', 'stopped']);
  });

  test('a confirmation dated after the report does not extend its life', () => {
    const r = stored({ protections: [{ name: 'A', state: 'running', confirmedAt: NOW + 600 * MIN }] });
    expect(assess(r, NOW + 46 * MIN).protections[0]!.state).toBe('unknown');
  });

  test('items are ordered worst first and counted by severity', () => {
    const r = stored({ overall: 'urgent', items: [item({ id: '1', severity: 'info' }), item({ id: '2' }), item({ id: '3', severity: 'urgent', title: 'Worst' })] });
    const a = assess(r, NOW);
    expect(a.items.map((i) => i.id)).toEqual(['3', '2', '1']);
    expect(a).toMatchObject({ urgent: 1, attention: 1 });
  });

  test('never shows OK while an open item is worse', () => {
    expect(assess(stored({ overall: 'ok', items: [item({ severity: 'urgent' })] }), NOW).overall).toBe('urgent');
  });

  test('a job is overdue when its next run passed before the report was made', () => {
    const job = (nextRun: number | null) => ({ name: 'J', result: 'ok', lastRun: null, nextRun });
    const a = assess(stored({ jobs: [job(NOW - 16 * MIN), job(NOW - 5 * MIN), job(NOW + MIN), job(null)] }), NOW);
    expect(a.jobs.map((j) => j.overdue)).toEqual([true, false, false, false]);
  });
});
