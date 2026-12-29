import { beforeAll, expect, test } from 'bun:test';
import { openDb } from '../src/server/db';
import { notes as oldNotes, users } from '../src/server/db/schema';
import { createApp } from '../src/server/app';
import { NotesSyntaxError, addNote, allNotes, editNote, parseNotes, lineOf, removeNote, stampNotes } from '../src/shared/notes';

const DAY1 = '2026-12-28';
const DAY2 = '2026-12-29';
const DOC = `# Shell

## P1
- Ctrl+R searches history
  {created: 2026-12-01, p1: 2026-12-01}
  Press **again** for older.

      indented code
- Second


## P3
- Old one
  {created: 2026-11-01, p1: 2026-11-01, p3: 2026-12-02, from: reddit}

# Games
## P2
- Parry late
`;
const byTitle = (text: string, title: string) => allNotes(parseNotes(text)).find((n) => n.title === title)!;

test('reads topics, priorities, dates and descriptions', () => {
  expect(allNotes(parseNotes(DOC)).map((n) => [n.topic, n.priority, n.title])).toEqual([
    ['Shell', 1, 'Ctrl+R searches history'],
    ['Shell', 1, 'Second'],
    ['Shell', 3, 'Old one'],
    ['Games', 2, 'Parry late'],
  ]);
  expect(byTitle(DOC, 'Ctrl+R searches history').body).toBe('Press **again** for older.\n\n    indented code');
  expect(byTitle(DOC, 'Old one').history).toEqual([{ priority: 1, date: '2026-11-01' }, { priority: 3, date: '2026-12-02' }]);
  expect(parseNotes('')).toEqual([]);
});

test.each([
  ['# A\n## P5', 2, '"## P5" isn\'t a priority'],
  ['# A\n## P1\n- x\nstray', 4, 'Indent it by two spaces'],
  ['- x', 1, 'needs a topic above'],
  ['# A\n- x', 2, 'needs a priority above'],
  ['## P1', 1, 'needs a topic above'],
  ['# A\n## P1\n- x\n- X', 4, 'on line 3'],
  ['# A\n# a', 2, 'on line 1'],
  ['# A\n## P1\n## P1', 3, 'on line 2'],
  ['# A\n## P1\n-', 3, 'empty'],
  ['# A\n## P1\n- x\n  {created: soon}', 4, 'real date'],
  ['# A\n## P1\n- x\n  {created: 2026-02-30}', 4, 'real date'],
  ['# A\n## P1\n- x\n  {created: 2026-02-03', 4, 'Close it with }'],
  ['# A\n## P1\n- x\n  {what}', 4, 'should look like'],
  ['# A\n### x', 2, 'too many #'],
  ['# A\n  x', 2, "isn't under a note"],
  ['#', 1, 'needs a name'],
])('explains the mistake in %j', (text, line, message) => {
  let error: unknown;
  try {
    parseNotes(text);
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(NotesSyntaxError);
  expect((error as NotesSyntaxError).line).toBe(line);
  expect((error as Error).message).toContain(message);
});

test('dates are filled in once, and extra metadata is kept', () => {
  const stamped = stampNotes(DOC, DAY1);
  expect(stamped).toContain(`- Second\n  {created: ${DAY1}, p1: ${DAY1}}\n`);
  expect(stamped).toContain('p3: 2026-12-02, from: reddit}');
  expect(stampNotes(stamped, DAY2)).toBe(stamped);
  // Moved by hand: the new priority gets a date.
  expect(stampNotes('# A\n## P2\n- x\n  {created: 2026-12-01, p1: 2026-12-01}', DAY1)).toContain(`p1: 2026-12-01, p2: ${DAY1}}`);
});

test('moving a note records it, and leaves the rest of the text alone', () => {
  const base = stampNotes(DOC, DAY1);
  const id = byTitle(base, 'Ctrl+R searches history').id;
  const moved = editNote(base, id, { priority: 2 }, DAY2);
  expect(byTitle(moved, 'Ctrl+R searches history')).toMatchObject({ id, priority: 2, body: 'Press **again** for older.\n\n    indented code' });
  expect(moved).toContain(`{created: 2026-12-01, p1: 2026-12-01, p2: ${DAY2}}`);
  expect(moved.indexOf('## P2')).toBeLessThan(moved.indexOf('## P3'));
  expect(moved).toContain('from: reddit}\n\n# Games');
  // Back on the same day leaves no trace; a day later it does.
  expect(byTitle(editNote(moved, id, { priority: 1 }, DAY2), 'Ctrl+R searches history').history).toHaveLength(1);
  expect(byTitle(editNote(moved, id, { priority: 1 }, '2026-12-30'), 'Ctrl+R searches history').history).toHaveLength(3);
});

test('any description survives a round trip', () => {
  for (const body of ['{not: metadata}', '# Heading\n- list\n\n  - nested', '\ttabbed', '```\ncode\n\n\nmore\n```', '{', '  two spaces first']) {
    const text = addNote('', { title: 'x', body }, DAY1);
    expect(byTitle(text, 'x').body).toBe(body);
    expect(byTitle(editNote(text, byTitle(text, 'x').id, { priority: 3, topic: 'B' }, DAY2), 'x').body).toBe(body);
  }
});

test('adding, removing and changing topic', () => {
  let text = addNote('', { title: 'a', topic: 'Games' }, DAY1);
  expect(text).toBe(`# Games\n## P1\n- a\n  {created: ${DAY1}, p1: ${DAY1}}\n`);
  text = addNote(text, { title: 'b', topic: 'games' }, DAY1);
  expect(allNotes(parseNotes(text)).map((n) => n.title)).toEqual(['b', 'a']);
  expect(() => addNote(text, { title: 'A', topic: 'Games' }, DAY1)).toThrow('already in "Games"');
  expect(addNote(text, { title: 'c', topic: '# odd\nname' }, DAY1)).toContain('\n# odd name\n');
  text = addNote(text, { title: 'c', topic: 'Shell' }, DAY1);
  // Moving the only note out of a topic removes the topic.
  const moved = editNote(text, byTitle(text, 'c').id, { topic: 'Games' }, DAY1);
  expect(parseNotes(moved).map((t) => t.name)).toEqual(['Games']);
  for (const title of ['a', 'b', 'c']) text = removeNote(text, byTitle(text, title).id);
  expect(text.trim()).toBe('');
});

test('retired notes go last, with their date', () => {
  const id = byTitle(DOC, 'Old one').id;
  const text = editNote(stampNotes(DOC, DAY1), id, { priority: 'retired' }, DAY2);
  expect(text).toContain(`## P3\n## Retired\n- Old one\n  {created: 2026-11-01, p1: 2026-11-01, p3: 2026-12-02, from: reddit, retired: ${DAY2}}`);
  expect(byTitle(editNote(text, id, { priority: 4 }, '2026-12-30'), 'Old one').history).toHaveLength(4);
});

test('finds the line of a note, even with a mistake elsewhere', () => {
  const note = byTitle(DOC, 'Second');
  expect(lineOf(DOC, note)).toBe(8);
  expect(lineOf(`${DOC}\n## P9`, note)).toBe(8);
});

// ---- API -------------------------------------------------------------------------

const db = openDb(':memory:');
const app = createApp(db);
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

beforeAll(async () => {
  me = cookieOf((await call('POST', '/auth/register', { username: 'me', password: 'a long password 1' }, '')).res);
  const invite = await call('POST', '/invites');
  friend = cookieOf((await call('POST', '/auth/register', { username: 'friend', password: 'a long password 2', invite: invite.body.code }, '')).res);
});

test('the text saves with dates filled in, and refuses mistakes and stale versions', async () => {
  const { text, version } = (await call('GET', '/notes/text')).body;
  expect(text).toBe('');
  const saved = await call('PUT', '/notes/text', { text: '# A\r\n## P1\r\n- x', version, today: DAY1 });
  expect(saved.body).toEqual({ text: `# A\n## P1\n- x\n  {created: ${DAY1}, p1: ${DAY1}}`, version: version + 1 });
  expect((await call('PUT', '/notes/text', { text: '', version })).status).toBe(409);
  const bad = await call('PUT', '/notes/text', { text: '# A\n## P9', version: version + 1 });
  expect(bad.status).toBe(400);
  expect(bad.body.error).toStartWith('Line 2: ');
  expect((await call('GET', '/notes/text')).body).toEqual(saved.body);
});

test('single notes can be added, changed and deleted', async () => {
  const note = (await call('POST', '/notes', { title: 'one', topic: 'Api' })).body;
  expect(note).toMatchObject({ topic: 'Api', priority: 1, title: 'one' });
  const renamed = (await call('PATCH', `/notes/${note.id}`, { title: 'two', priority: 3 })).body;
  expect(renamed).toMatchObject({ title: 'two', priority: 3 });
  expect((await call('GET', '/notes?topic=api&priority=3')).body).toEqual([renamed]);
  expect((await call('GET', `/notes/${note.id}`)).status).toBe(404);
  const retired = (await call('PATCH', `/notes/${renamed.id}`, { priority: 'retired' })).body;
  expect((await call('GET', '/notes?priority=retired')).body).toEqual([retired]);
  expect((await call('GET', '/notes?priority=9')).status).toBe(400);
  expect((await call('POST', '/notes', { title: 'TWO', topic: 'api' })).status).toBe(400);
  expect((await call('PATCH', `/notes/${renamed.id}`, { priority: 5 })).status).toBe(400);
  expect((await call('DELETE', `/notes/${renamed.id}`)).status).toBe(200);
  expect((await call('GET', '/notes?topic=api')).body).toEqual([]);
});

test('notes are private, and read-only tokens cannot change them', async () => {
  const note = (await call('POST', '/notes', { title: 'mine' })).body;
  expect((await call('GET', '/notes', undefined, friend)).body).toEqual([]);
  expect((await call('PATCH', `/notes/${note.id}`, { title: 'x' }, friend)).status).toBe(404);
  const { token } = (await call('POST', '/tokens', { name: 'r', scope: 'read' })).body;
  const doc = await call('GET', '/notes/text', undefined, '', token);
  expect(doc.status).toBe(200);
  expect((await call('PUT', '/notes/text', doc.body, '', token)).status).toBe(403);
  expect((await call('DELETE', `/notes/${note.id}`, undefined, '', token)).status).toBe(403);
});

test('agents can save, lower and list notes over MCP', async () => {
  const { token } = (await call('POST', '/tokens', { name: 'w', scope: 'write' })).body;
  const tool = async (name: string, args: object) => {
    const res = await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, '', token);
    expect(res.body.result.isError).toBe(false);
    return JSON.parse(res.body.result.content[0].text);
  };
  const note = await tool('create_note', { title: 'Give examples', topic: 'AI tips' });
  expect((await tool('update_note', { id: note.id, priority: 2 })).history).toHaveLength(2);
  expect((await tool('list_notes', { topic: 'ai tips', priority: 2 })).map((n: any) => n.id)).toEqual([note.id]);
});

test('notes from the old app are carried over once', async () => {
  const invite = await call('POST', '/invites');
  const cookie = cookieOf((await call('POST', '/auth/register', { username: 'old', password: 'a long password 3', invite: invite.body.code }, '')).res);
  const userId = db.select().from(users).all().find((u) => u.username === 'old')!.id;
  const at = (d: string) => new Date(`${d}T12:00:00`).getTime();
  const row = (id: string, title: string, extra: object = {}) => ({ id, userId, topic: 'Shell', title, nextReviewAt: 0, createdAt: at(DAY1), ...extra });
  db.insert(oldNotes).values([row('1', 'Same'), row('2', 'same', { body: 'line\n\nmore', topic: 'shell' }), row('3', 'Done', { retiredAt: at(DAY2) })]).run();
  const list = (await call('GET', '/notes', undefined, cookie)).body;
  expect(list.map((n: any) => [n.topic, n.title, n.priority]).sort()).toEqual([['Shell', 'Done', 'retired'], ['Shell', 'Same', 1], ['Shell', 'same (2)', 1]]);
  expect(list.find((n: any) => n.title === 'same (2)').body).toBe('line\n\nmore');
  expect(list.find((n: any) => n.title === 'Done').history).toEqual([{ priority: 1, date: DAY1 }, { priority: 'retired', date: DAY2 }]);
  for (const n of list) await call('DELETE', `/notes/${n.id}`, undefined, cookie);
  expect((await call('GET', '/notes', undefined, cookie)).body).toEqual([]);
});
