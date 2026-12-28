import { afterEach, beforeAll, expect, setSystemTime, test } from 'bun:test';
import { openDb } from '../src/server/db';
import { createApp } from '../src/server/app';

const app = createApp(openDb(':memory:'));
const DAY = 86_400_000;
const START = new Date('2026-12-28T09:00:00Z').getTime();
let me: string, friend: string;

async function call(method: string, path: string, body?: unknown, cookie = me, token?: string) {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), res };
}
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;
const add = async (fields: object) => (await call('POST', '/notes', fields)).body;
const dueIds = async () => (await call('GET', '/notes?due=true')).body.map((n: any) => n.id);

beforeAll(async () => {
  me = cookieOf((await call('POST', '/auth/register', { username: 'me', password: 'a long password 1' }, '')).res);
  const invite = await call('POST', '/invites');
  friend = cookieOf((await call('POST', '/auth/register', { username: 'friend', password: 'a long password 2', invite: invite.body.code }, '')).res);
});
afterEach(() => setSystemTime());

test('a new note is due the next day, then after longer gaps', async () => {
  setSystemTime(START);
  const note = await add({ title: 'Ctrl+R searches history', topic: 'Shell' });
  expect(await dueIds()).not.toContain(note.id);
  setSystemTime(START + DAY - 3_600_000); // an hour earlier in the day still counts
  expect(await dueIds()).toContain(note.id);

  const kept = await call('POST', `/notes/${note.id}/review`, { outcome: 'keep' });
  expect(kept.body.level).toBe(1);
  setSystemTime(START + 2 * DAY);
  expect(await dueIds()).not.toContain(note.id);
  setSystemTime(START + 4 * DAY);
  expect(await dueIds()).toContain(note.id);
});

test('pinned notes never drift past a week', async () => {
  setSystemTime(START);
  const note = await add({ title: 'Read more' });
  for (let i = 0; i < 6; i++) await call('POST', `/notes/${note.id}/review`, { outcome: 'keep' });
  const pinned = (await call('PATCH', `/notes/${note.id}`, { pinned: true })).body;
  expect(pinned.nextReviewAt).toBeLessThanOrEqual(START + 7 * DAY);
  const again = (await call('POST', `/notes/${note.id}/review`, { outcome: 'keep' })).body;
  expect(again.nextReviewAt).toBeLessThanOrEqual(START + 7 * DAY);
});

test('got it retires; restore starts the schedule over', async () => {
  setSystemTime(START);
  const note = await add({ title: 'Parry late' });
  expect((await call('POST', `/notes/${note.id}/review`, { outcome: 'got_it' })).body.retiredAt).toBe(START);
  setSystemTime(START + 10 * DAY);
  expect(await dueIds()).not.toContain(note.id);
  expect((await call('GET', '/notes?retired=true')).body.map((n: any) => n.id)).toContain(note.id);
  expect((await call('POST', `/notes/${note.id}/review`, { outcome: 'keep' })).status).toBe(409);

  expect((await call('PATCH', `/notes/${note.id}`, { retired: false })).body).toMatchObject({ retiredAt: null, level: 0 });
  setSystemTime(START + 11 * DAY);
  expect(await dueIds()).toContain(note.id);
});

test('topics match regardless of case; bad input is refused', async () => {
  await add({ title: 'a', topic: 'Games' });
  expect((await add({ title: 'b', topic: 'games' })).topic).toBe('Games');
  expect((await add({ title: 'c' })).topic).toBe('General');
  expect((await call('POST', '/notes', { title: '  ' })).status).toBe(400);
});

test('notes are private, and read-only tokens cannot change them', async () => {
  const note = await add({ title: 'mine' });
  expect((await call('GET', '/notes', undefined, friend)).body).toEqual([]);
  for (const [method, path, body] of [
    ['GET', '', undefined],
    ['PATCH', '', { title: 'x' }],
    ['POST', '/review', { outcome: 'keep' }],
    ['DELETE', '', undefined],
  ] as const) {
    expect((await call(method, `/notes/${note.id}${path}`, body, friend)).status).toBe(404);
  }
  const { token } = (await call('POST', '/tokens', { name: 'r', scope: 'read' })).body;
  expect((await call('GET', `/notes/${note.id}`, undefined, '', token)).status).toBe(200);
  expect((await call('DELETE', `/notes/${note.id}`, undefined, '', token)).status).toBe(403);
  expect((await call('DELETE', `/notes/${note.id}`)).status).toBe(200);
});

test('agents can save and list notes over MCP', async () => {
  const { token } = (await call('POST', '/tokens', { name: 'w', scope: 'write' })).body;
  const tool = async (name: string, args: object) => {
    const res = await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, '', token);
    expect(res.body.result.isError).toBe(false);
    return JSON.parse(res.body.result.content[0].text);
  };
  const note = await tool('create_note', { title: 'Give examples', topic: 'AI tips' });
  expect((await tool('list_notes', { topic: 'ai tips' })).map((n: any) => n.id)).toEqual([note.id]);
  expect((await tool('review_note', { id: note.id, outcome: 'got_it' })).retiredAt).toBeNumber();
  expect((await tool('update_note', { id: note.id, retired: false })).retiredAt).toBeNull();
});
