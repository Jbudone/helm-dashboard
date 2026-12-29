// The notes format, shared by the server and the web client. All of a user's notes are one text:
//
//   # Topic
//   ## P1
//   - The note itself
//     {created: 2026-12-28, p1: 2026-12-28}
//     Optional description, in markdown.
//
// Edits change only the lines they need, so hand-made ordering and spacing survive.
import type { Note, Priority } from './types';

/** Highest first. */
export const PRIORITIES = [1, 2, 3, 4, 'retired'] as const;
export const priorityName = (p: Priority) => (p === 'retired' ? 'Retired' : `P${p}`);
const metaKey = (p: Priority) => priorityName(p).toLowerCase();
const priorityOf = (name: string) => PRIORITIES.find((p) => metaKey(p) === name.toLowerCase());
export const DEFAULT_TOPIC = 'General';

export class NotesError extends Error {}

export class NotesSyntaxError extends NotesError {
  constructor(
    /** 1-based */
    public line: number,
    public problem: string,
  ) {
    super(`Line ${line}: ${problem}`);
  }
}

interface ParsedNote extends Note {
  meta: [key: string, value: string][];
  /** Lines [start, end) hold the note; metaLine is -1 when there is no {…} line. */
  start: number;
  end: number;
  metaLine: number;
}
interface Section {
  priority: Priority;
  line: number;
  notes: ParsedNote[];
}
export interface Topic {
  name: string;
  line: number;
  sections: Section[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const quote = (s: string) => `"${s.length > 50 ? `${s.slice(0, 50)}…` : s}"`;

/** Names are unique within a topic, so topic + name identifies a note (cyrb53 hash). */
export function noteId(topic: string, title: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const ch of `${topic}\n${title}`.toLowerCase()) {
    const code = ch.codePointAt(0)!;
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
}

export function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}

function parseMeta(raw: string, line: number): ParsedNote['meta'] {
  const inner = /^\{([^{}]*)\}$/.exec(raw)?.[1];
  if (inner === undefined) {
    throw new NotesSyntaxError(line, 'a line starting with { right under a note holds its dates, like {created: 2026-12-28}. Close it with } on the same line, or start the description differently.');
  }
  if (!inner.trim()) return [];
  return inner.split(',').map((part) => {
    const m = /^([a-z][\w-]*)\s*:\s*(.+)$/i.exec(part.trim());
    if (!m) throw new NotesSyntaxError(line, `${quote(part.trim())} should look like "created: 2026-12-28", with commas between entries.`);
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if ((key === 'created' || priorityOf(key)) && !isDate(value)) {
      throw new NotesSyntaxError(line, `${quote(`${key}: ${value}`)} needs a real date, like ${key}: 2026-12-28.`);
    }
    return [key, value];
  });
}

/** Reads the text, or throws a NotesSyntaxError that says what to fix and where. */
export function parseNotes(text: string): Topic[] {
  const lines = text.split('\n');
  const topics: Topic[] = [];
  let topic: Topic | undefined;
  let section: Section | undefined;
  let note: ParsedNote | undefined;
  let body: string[] = [];

  const finish = () => {
    if (note) note.body = body.join('\n').replace(/^(\s*\n)+/, '').trimEnd();
    note = undefined;
    body = [];
  };

  lines.forEach((raw, i) => {
    const at = i + 1;
    const line = raw.trimEnd();
    if (!line) {
      if (note) body.push('');
      return;
    }

    if (/^( {2}|\t)/.test(line)) {
      if (!note) throw new NotesSyntaxError(at, `${quote(line.trim())} is indented but isn't under a note. Start a note with "- ".`);
      if (i === note.start + 1 && line.trim().startsWith('{')) {
        note.meta = parseMeta(line.trim(), at);
        note.metaLine = i;
      } else {
        body.push(line.replace(/^( {2}|\t)/, ''));
      }
      note.end = i + 1;
      return;
    }

    const heading = /^(#+)\s*(.*)$/.exec(line);
    if (heading) {
      finish();
      const name = oneLine(heading[2]!);
      if (heading[1] === '#') {
        if (!name) throw new NotesSyntaxError(at, 'this topic needs a name, like "# Shell".');
        const twin = topics.find((t) => same(t.name, name));
        if (twin) throw new NotesSyntaxError(at, `the topic ${quote(name)} already starts on line ${twin.line + 1}. Put its notes together there.`);
        topic = { name, line: i, sections: [] };
        section = undefined;
        topics.push(topic);
      } else if (heading[1] === '##') {
        if (!topic) throw new NotesSyntaxError(at, `${quote(line)} needs a topic above it, like "# Shell".`);
        const priority = priorityOf(name);
        if (!priority) throw new NotesSyntaxError(at, `${quote(line)} isn't a priority. Use "## P1" to "## P4", or "## Retired".`);
        const twin = topic.sections.find((s) => s.priority === priority);
        if (twin) throw new NotesSyntaxError(at, `${quote(topic.name)} already has a ${priorityName(priority)} list on line ${twin.line + 1}. Put these notes there.`);
        section = { priority, line: i, notes: [] };
        topic.sections.push(section);
      } else {
        throw new NotesSyntaxError(at, `${quote(line)} has too many #. Use "# Topic" or "## P1". To put a heading in a description, indent it by two spaces.`);
      }
      return;
    }

    const bullet = /^[-*](?:\s+(.*))?$/.exec(line);
    if (bullet) {
      finish();
      const title = oneLine(bullet[1] ?? '');
      if (!topic) throw new NotesSyntaxError(at, 'this note needs a topic above it, like "# Shell", and then "## P1".');
      if (!section) throw new NotesSyntaxError(at, `this note needs a priority above it. Add "## P1" under "# ${topic.name}".`);
      if (!title) throw new NotesSyntaxError(at, 'this note is empty. Write it after the "- ".');
      const twin = topic.sections.flatMap((s) => s.notes).find((n) => same(n.title, title));
      if (twin) throw new NotesSyntaxError(at, `${quote(title)} is already in ${quote(topic.name)} on line ${twin.start + 1}. Reword or remove one of them.`);
      note = { id: noteId(topic.name, title), topic: topic.name, priority: section.priority, title, body: '', created: null, history: [], meta: [], start: i, end: i + 1, metaLine: -1 };
      section.notes.push(note);
      return;
    }

    throw new NotesSyntaxError(
      at,
      note
        ? `${quote(line)} isn't part of a note. Indent it by two spaces to add it to ${quote(note.title)}, or start it with "- " to make it a note.`
        : `${quote(line)} isn't a topic, priority or note. Start it with "# ", "## " or "- ".`,
    );
  });
  finish();

  for (const n of topics.flatMap(notesOf)) {
    n.created = n.meta.find(([k]) => k === 'created')?.[1] ?? null;
    n.history = n.meta.flatMap(([k, date]) => {
      const priority = priorityOf(k);
      return priority ? [{ priority, date }] : [];
    });
  }
  return topics;
}

const notesOf = (t: Topic) => t.sections.flatMap((s) => s.notes);

/** A topic's notes at one priority. */
export const notesAt = (t: Topic, p: Priority): Note[] => t.sections.find((s) => s.priority === p)?.notes ?? [];

/** Every note, highest priority first within each topic, without the parser's line numbers. */
export const allNotes = (topics: Topic[]): Note[] =>
  topics
    .flatMap((t) => PRIORITIES.flatMap((p) => notesAt(t, p)))
    .map(({ id, topic, priority, title, body, created, history }) => ({ id, topic, priority, title, body, created, history }));

/** Fills in missing dates, and records a new one for each note whose priority changed since the last. */
export function stampNotes(text: string, today: string): string {
  const lines = text.split('\n');
  for (const n of parseNotes(text).flatMap(notesOf).reverse()) {
    const meta = [...n.meta];
    if (!n.created) meta.unshift(['created', today]);
    if (n.history.at(-1)?.priority !== n.priority) {
      const last = meta.at(-1);
      const undoes = n.history.at(-2)?.priority === n.priority && last?.[0] === metaKey(n.history.at(-1)!.priority) && last[1] === today;
      // Moving a note and back on the same day leaves no trace.
      if (undoes) meta.pop();
      else meta.push([metaKey(n.priority), today]);
    } else if (n.created) {
      continue;
    }
    lines.splice(n.start + 1, n.metaLine < 0 ? 0 : 1, metaText(meta));
  }
  return lines.join('\n');
}

const metaText = (meta: ParsedNote['meta']) => `  {${meta.map(([k, v]) => `${k}: ${v}`).join(', ')}}`;

function noteLines(title: string, meta: ParsedNote['meta'], body: string): string[] {
  const text = body.replace(/\r\n?/g, '\n').replace(/^(\s*\n)+/, '').trimEnd();
  // The {…} line always comes first, so a description may itself start with "{".
  return [`- ${title}`, metaText(meta), ...(text ? text.split('\n').map((l) => (l.trim() ? `  ${l}` : '')) : [])];
}

/** Puts a note first in its list, creating the topic and list when needed. */
function insert(text: string, topicName: string, priority: Priority, block: string[]): string {
  const lines = text.split('\n');
  const topics = parseNotes(text);
  const topic = topics.find((t) => same(t.name, topicName));
  if (!topic) {
    const before = text.trimEnd();
    return `${before}${before ? '\n\n' : ''}# ${topicName}\n## ${priorityName(priority)}\n${block.join('\n')}\n`;
  }
  const section = topic.sections.find((s) => s.priority === priority);
  if (section) {
    lines.splice(section.notes[0]?.start ?? section.line + 1, 0, ...block);
    return lines.join('\n');
  }
  let at = topic.sections.find((s) => PRIORITIES.indexOf(s.priority) > PRIORITIES.indexOf(priority))?.line;
  if (at === undefined) {
    at = topics[topics.indexOf(topic) + 1]?.line ?? lines.length;
    while (!lines[at - 1]!.trim()) at--;
  }
  lines.splice(at, 0, `## ${priorityName(priority)}`, ...block);
  return lines.join('\n');
}

function find(topics: Topic[], id: string): ParsedNote {
  const note = topics.flatMap(notesOf).find((n) => n.id === id);
  if (!note) throw new NotesError('This note no longer exists');
  return note;
}

function cleanTitle(topics: Topic[], topic: string, wanted: string, self?: string): string {
  const title = oneLine(wanted);
  if (!title) throw new NotesError('A note needs some text');
  const twin = topics.find((t) => same(t.name, topic));
  if (twin && notesOf(twin).some((n) => same(n.title, title) && n.id !== self)) {
    throw new NotesError(`${quote(title)} is already in ${quote(twin.name)}`);
  }
  return title;
}

/** Reuses an existing topic's spelling, so "games" joins "Games". */
function cleanTopic(topics: Topic[], wanted: string): string {
  // Leading # would change the heading level.
  const name = oneLine(wanted).replace(/^[#\s]+/, '') || DEFAULT_TOPIC;
  return topics.find((t) => same(t.name, name))?.name ?? name;
}

export interface NoteFields {
  title: string;
  topic?: string;
  body?: string;
  priority?: Priority;
}

export function addNote(text: string, fields: NoteFields, today: string): string {
  const topics = parseNotes(text);
  const topic = cleanTopic(topics, fields.topic ?? '');
  const title = cleanTitle(topics, topic, fields.title);
  const priority = fields.priority ?? 1;
  const meta: ParsedNote['meta'] = [['created', today], [metaKey(priority), today]];
  return insert(text, topic, priority, noteLines(title, meta, fields.body ?? ''));
}

export function editNote(text: string, id: string, patch: Partial<NoteFields>, today: string): string {
  const topics = parseNotes(text);
  const note = find(topics, id);
  const topic = patch.topic === undefined ? note.topic : cleanTopic(topics, patch.topic);
  const title = cleanTitle(topics, topic, patch.title ?? note.title, id);
  const priority = patch.priority ?? note.priority;
  const block = noteLines(title, note.meta, patch.body ?? note.body);
  if (topic === note.topic && priority === note.priority) {
    const lines = text.split('\n');
    lines.splice(note.start, note.end - note.start, ...block);
    return stampNotes(lines.join('\n'), today);
  }
  const without = topic === note.topic ? cut(text, note) : removeNote(text, id);
  return stampNotes(insert(without, topic, priority, block), today);
}

function cut(text: string, note: ParsedNote): string {
  const lines = text.split('\n');
  lines.splice(note.start, note.end - note.start);
  return lines.join('\n');
}

/** Removes a note, and its topic when that was the last note in it. */
export function removeNote(text: string, id: string): string {
  const topics = parseNotes(text);
  const note = find(topics, id);
  const i = topics.findIndex((t) => t.name === note.topic);
  if (notesOf(topics[i]!).length > 1) return cut(text, note);
  const lines = text.split('\n');
  lines.splice(topics[i]!.line, (topics[i + 1]?.line ?? lines.length) - topics[i]!.line);
  return lines.join('\n');
}

/** The line (from 0) a note starts on, even in text with a mistake elsewhere. */
export function lineOf(text: string, note: Pick<Note, 'id' | 'title'>): number {
  try {
    return find(parseNotes(text), note.id).start;
  } catch {
    return Math.max(0, text.split('\n').findIndex((l) => l.trimEnd() === `- ${note.title}`));
  }
}
