import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db';
import { noteDocs, notes as oldNotes } from '../../db/schema';
import { type Actor, HttpError, assertWrite, parse } from '../../lib/core';
import { NotesError, PRIORITIES, addNote, allNotes, editNote, isDate, parseNotes, removeNote, stampNotes } from '../../../shared/notes';
import type { Note, NotesDoc, Priority } from '../../../shared/types';

const MAX_TEXT = 500_000;

/** The caller's date, so notes made in the evening aren't dated tomorrow by a server on UTC. */
const today = z.string().refine(isDate, 'Expected a date like 2026-12-28').optional();
const title = z.string().trim().min(1).max(300);
const topic = z.string().trim().max(60);
const body = z.string().max(20_000);
const priority = z.literal(PRIORITIES, 'Expected 1, 2, 3, 4 or "retired"');

const noteInput = z.object({ title, topic: topic.optional(), body: body.optional(), priority: priority.optional(), today });
const notePatch = noteInput.partial();
const docInput = z.object({ text: z.string().max(MAX_TEXT, 'Your notes are too long to save'), version: z.number().int(), today });

const dateOf = (ms: number) => {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

/** Turns the format's own errors into a 400 with the same message. */
function edit<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof NotesError) throw new HttpError(400, e.message);
    throw e;
  }
}

/** The note in `after` that `before` doesn't have. */
function added(before: string, after: string): Note | undefined {
  const known = new Set(allNotes(parseNotes(before)).map((n) => n.id));
  return allNotes(parseNotes(after)).find((n) => !known.has(n.id));
}

/** Notes from the old review-based app: active ones become P1, retired ones stay retired. */
function convertOldNotes(db: DB, actor: Actor): string {
  const rows = db.select().from(oldNotes).where(eq(oldNotes.userId, actor.user.id)).orderBy(oldNotes.topic, oldNotes.createdAt).all();
  let text = '';
  for (const row of rows) {
    // Two notes could share a name before.
    const add = (n: number): string => {
      try {
        return addNote(text, { ...row, title: n === 1 ? row.title : `${row.title} (${n})` }, dateOf(row.createdAt));
      } catch (e) {
        if (e instanceof NotesError && n < 1000) return add(n + 1);
        throw e;
      }
    };
    const next = add(1);
    text = row.retiredAt ? editNote(next, added(text, next)!.id, { priority: 'retired' }, dateOf(row.retiredAt)) : next;
  }
  return text;
}

export function getDoc(db: DB, actor: Actor): NotesDoc {
  const read = () => db.select({ text: noteDocs.text, version: noteDocs.version }).from(noteDocs).where(eq(noteDocs.userId, actor.user.id)).get();
  const doc = read();
  if (doc) return doc;
  db.insert(noteDocs).values({ userId: actor.user.id, text: convertOldNotes(db, actor) }).onConflictDoNothing().run();
  return read()!;
}

function save(db: DB, actor: Actor, text: string, version: number): NotesDoc {
  if (text.length > MAX_TEXT) throw new HttpError(400, 'Your notes are full');
  const doc = db
    .update(noteDocs)
    .set({ text, version: version + 1, updatedAt: Date.now() })
    .where(and(eq(noteDocs.userId, actor.user.id), eq(noteDocs.version, version)))
    .returning({ text: noteDocs.text, version: noteDocs.version })
    .get();
  if (!doc) throw new HttpError(409, 'Your notes were changed somewhere else in the meantime');
  return doc;
}

/** Replaces the whole text, if `version` is still the latest. */
export function putDoc(db: DB, actor: Actor, input: unknown): NotesDoc {
  assertWrite(actor);
  const data = parse(docInput, input);
  getDoc(db, actor);
  const text = edit(() => stampNotes(data.text.replace(/\r\n?/g, '\n'), data.today ?? dateOf(Date.now())));
  return save(db, actor, text, data.version);
}

/** Reads a priority from a query string or tool call; anything else is refused. */
export const readPriority = (v: unknown): Priority | undefined =>
  v === undefined ? undefined : parse(priority, v === 'retired' ? v : Number(v));

export function listNotes(db: DB, actor: Actor, filter: { topic?: string; priority?: Priority } = {}): Note[] {
  return allNotes(parseNotes(getDoc(db, actor).text))
    .filter((n) => !filter.topic || n.topic.toLowerCase() === filter.topic.toLowerCase())
    .filter((n) => !filter.priority || n.priority === filter.priority);
}

export function getNote(db: DB, actor: Actor, id: string): Note {
  const note = listNotes(db, actor).find((n) => n.id === id);
  if (!note) throw new HttpError(404, 'Note not found');
  return note;
}

/** Runs an edit and returns the note it added or changed. */
function change(db: DB, actor: Actor, id: string | null, fn: (text: string) => string): Note | undefined {
  const doc = getDoc(db, actor);
  const { text } = save(db, actor, edit(() => fn(doc.text)), doc.version);
  return added(doc.text, text) ?? allNotes(parseNotes(text)).find((n) => n.id === id);
}

export function createNote(db: DB, actor: Actor, input: unknown): Note {
  assertWrite(actor);
  const { today, ...fields } = parse(noteInput, input);
  return change(db, actor, null, (text) => addNote(text, fields, today ?? dateOf(Date.now())))!;
}

export function updateNote(db: DB, actor: Actor, id: string, input: unknown): Note {
  assertWrite(actor);
  getNote(db, actor, id);
  const { today, ...patch } = parse(notePatch, input);
  return change(db, actor, id, (text) => editNote(text, id, patch, today ?? dateOf(Date.now())))!;
}

export function deleteNote(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  getNote(db, actor, id);
  change(db, actor, null, (text) => removeNote(text, id));
}
