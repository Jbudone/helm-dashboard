import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db';
import { notes } from '../../db/schema';
import { type Actor, HttpError, assertWrite, newId, parse } from '../../lib/core';
import { PINNED_MAX_LEVEL, REVIEW_DAYS, dueNotes, nextReview } from '../../../shared/notes';
import type { Note } from '../../../shared/types';

const DEFAULT_TOPIC = 'General';

const title = z.string().trim().min(1).max(300);
const topic = z.string().trim().max(60);
const body = z.string().max(20_000);

const noteInput = z.object({ title, topic: topic.default(''), body: body.default(''), pinned: z.boolean().default(false) });
const notePatch = z.object({
  title: title.optional(),
  topic: topic.optional(),
  body: body.optional(),
  pinned: z.boolean().optional(),
  retired: z.boolean().optional(),
});
const reviewInput = z.object({ outcome: z.enum(['keep', 'got_it']) });

function toNote({ userId: _userId, ...note }: typeof notes.$inferSelect): Note {
  return note;
}

const mine = (actor: Actor, id: string) => and(eq(notes.id, id), eq(notes.userId, actor.user.id));

/** Reuses an existing topic's spelling, so "games" joins "Games". */
function resolveTopic(db: DB, actor: Actor, wanted: string): string {
  if (!wanted) return DEFAULT_TOPIC;
  const known = db.selectDistinct({ topic: notes.topic }).from(notes).where(eq(notes.userId, actor.user.id)).all();
  return known.find((k) => k.topic.toLowerCase() === wanted.toLowerCase())?.topic ?? wanted;
}

export function listNotes(db: DB, actor: Actor, filter: { due?: boolean; topic?: string; retired?: boolean } = {}): Note[] {
  let out = db.select().from(notes).where(eq(notes.userId, actor.user.id)).orderBy(desc(notes.createdAt)).all().map(toNote);
  if (filter.topic) out = out.filter((n) => n.topic.toLowerCase() === filter.topic!.toLowerCase());
  if (filter.retired !== undefined) out = out.filter((n) => !!n.retiredAt === filter.retired);
  return filter.due ? dueNotes(out, Date.now()) : out;
}

export function getNote(db: DB, actor: Actor, id: string): Note {
  const row = db.select().from(notes).where(mine(actor, id)).get();
  if (!row) throw new HttpError(404, 'Note not found');
  return toNote(row);
}

export function createNote(db: DB, actor: Actor, input: unknown): Note {
  assertWrite(actor);
  const data = parse(noteInput, input);
  const id = newId();
  const now = Date.now();
  db.insert(notes)
    .values({ ...data, id, userId: actor.user.id, topic: resolveTopic(db, actor, data.topic), nextReviewAt: nextReview(0, now) })
    .run();
  return getNote(db, actor, id);
}

export function updateNote(db: DB, actor: Actor, id: string, input: unknown): Note {
  assertWrite(actor);
  const note = getNote(db, actor, id);
  const { retired, ...data } = parse(notePatch, input);
  const now = Date.now();
  const patch: Partial<typeof notes.$inferInsert> = { ...data, updatedAt: now };

  // Changing only the case of the note's own topic is a rename, not a match.
  if (data.topic !== undefined && data.topic.toLowerCase() !== note.topic.toLowerCase()) {
    patch.topic = resolveTopic(db, actor, data.topic);
  }
  if (data.pinned) {
    patch.level = Math.min(note.level, PINNED_MAX_LEVEL);
    patch.nextReviewAt = Math.min(note.nextReviewAt, nextReview(patch.level, now));
  }
  if (retired === true && !note.retiredAt) {
    patch.retiredAt = now;
  } else if (retired === false && note.retiredAt) {
    // Back from retirement: start the schedule over.
    patch.retiredAt = null;
    patch.level = 0;
    patch.nextReviewAt = nextReview(0, now);
  }
  db.update(notes).set(patch).where(mine(actor, id)).run();
  return getNote(db, actor, id);
}

/** "keep" brings the note back after a longer gap; "got_it" retires it. */
export function reviewNote(db: DB, actor: Actor, id: string, input: unknown): Note {
  assertWrite(actor);
  const note = getNote(db, actor, id);
  const { outcome } = parse(reviewInput, input);
  if (note.retiredAt) throw new HttpError(409, 'This note is retired; restore it first');
  const now = Date.now();
  if (outcome === 'got_it') {
    db.update(notes).set({ retiredAt: now, lastReviewedAt: now }).where(mine(actor, id)).run();
  } else {
    const level = Math.min(note.level + 1, note.pinned ? PINNED_MAX_LEVEL : REVIEW_DAYS.length - 1);
    db.update(notes).set({ level, nextReviewAt: nextReview(level, now), lastReviewedAt: now }).where(mine(actor, id)).run();
  }
  return getNote(db, actor, id);
}

export function deleteNote(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  getNote(db, actor, id);
  db.delete(notes).where(mine(actor, id)).run();
}
