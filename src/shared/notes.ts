// The review schedule for notes, shared by the server and the web client.
import type { Note } from './types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Days until a note comes back, by level. Each review moves it one level up. */
export const REVIEW_DAYS = [1, 3, 7, 14, 30, 60, 90];
/** Pinned notes stop at this level (weekly). */
export const PINNED_MAX_LEVEL = 2;
/** How many notes a day the Overview asks you to review. */
export const DAILY_REVIEWS = 5;

/** A few hours early, so a note reviewed at 9:00 is ready when you look at 8:30. */
export const nextReview = (level: number, now: number) => now + REVIEW_DAYS[level]! * DAY - 8 * HOUR;

export const isDue = (n: Note, now: number) => !n.retiredAt && n.nextReviewAt <= now;

/** Due notes, most overdue for their interval first, so new notes lead but old ones still get a turn. */
export function dueNotes(notes: Note[], now: number): Note[] {
  const lateness = (n: Note) => (now - n.nextReviewAt) / (REVIEW_DAYS[n.level] ?? 1);
  return notes.filter((n) => isDue(n, now)).sort((a, b) => lateness(b) - lateness(a));
}
