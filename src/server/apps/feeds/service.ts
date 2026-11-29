import { and, desc, eq, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db';
import { feedItems, feeds, users } from '../../db/schema';
import { type Actor, HttpError, assertWrite, newId, parse } from '../../lib/core';
import { fetchText } from '../../lib/net';
import type { Feed, FeedItem, FeedKind } from '../../../shared/types';
import { changelogUrl, parseFeed } from './parse';

const MAX_FEEDS = 150;
const KEEP_ITEMS = 200;
const STALE_MS = 15 * 60 * 1000;

const kind = z.enum(['rss', 'changelog']);
export const feedInput = z.object({ kind, url: z.string().trim().min(3).max(2000) });
export const readInput = z.object({
  ids: z.array(z.string()).max(500).optional(),
  feedId: z.string().optional(),
  kind: kind.optional(),
  read: z.boolean().default(true),
});

type FeedRow = typeof feeds.$inferSelect;

/** Fetches one feed and stores items it hasn't seen. Errors are recorded on the feed, not thrown. */
export async function refreshFeed(db: DB, feed: FeedRow, allowPrivate: boolean, strict = false) {
  try {
    const res = await fetchText(feed.url, {
      allowPrivate,
      headers: { accept: 'application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
    });
    if (!res.ok) throw new Error(`The feed answered ${res.status}`);
    const parsed = parseFeed(res.text, res.url);
    const now = Date.now();
    const rows = parsed.items.slice(0, KEEP_ITEMS).map((i) => ({
      id: newId(),
      feedId: feed.id,
      guid: i.guid.slice(0, 1000),
      title: i.title,
      url: i.url,
      summary: i.summary,
      publishedAt: Math.min(i.publishedAt ?? now, now),
    }));
    if (rows.length) db.insert(feedItems).values(rows).onConflictDoNothing().run();
    db.update(feeds)
      .set({ title: parsed.title || feed.title || new URL(feed.url).hostname, siteUrl: parsed.siteUrl, lastFetchedAt: now, lastError: null })
      .where(eq(feeds.id, feed.id))
      .run();
    // Keep only the newest items per feed.
    const keep = db
      .select({ id: feedItems.id })
      .from(feedItems)
      .where(eq(feedItems.feedId, feed.id))
      .orderBy(desc(feedItems.publishedAt))
      .limit(KEEP_ITEMS)
      .all()
      .map((r) => r.id);
    if (keep.length === KEEP_ITEMS) {
      db.delete(feedItems).where(and(eq(feedItems.feedId, feed.id), notInArray(feedItems.id, keep))).run();
    }
  } catch (e) {
    if (strict) throw e;
    const message = e instanceof Error ? e.message : 'Fetch failed';
    db.update(feeds).set({ lastFetchedAt: Date.now(), lastError: message.slice(0, 300) }).where(eq(feeds.id, feed.id)).run();
  }
}

export async function addFeed(db: DB, actor: Actor, input: unknown): Promise<Feed> {
  assertWrite(actor);
  const body = parse(feedInput, input);
  const url = body.kind === 'changelog' ? changelogUrl(body.url) : body.url;
  const mine = db.select({ id: feeds.id, url: feeds.url, kind: feeds.kind }).from(feeds).where(eq(feeds.userId, actor.user.id)).all();
  if (mine.some((f) => f.url === url && f.kind === body.kind)) throw new HttpError(409, 'You already follow that');
  if (mine.length >= MAX_FEEDS) throw new HttpError(400, `You can follow at most ${MAX_FEEDS} feeds`);

  const row = { id: newId(), userId: actor.user.id, kind: body.kind, url };
  db.insert(feeds).values(row).run();
  try {
    await refreshFeed(db, db.select().from(feeds).where(eq(feeds.id, row.id)).get()!, actor.user.role === 'admin', true);
  } catch (e) {
    db.delete(feeds).where(eq(feeds.id, row.id)).run();
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, `Could not read a feed at that address${e instanceof Error ? `: ${e.message}` : ''}`);
  }
  return listFeeds(db, actor, body.kind).find((f) => f.id === row.id)!;
}

export function listFeeds(db: DB, actor: Actor, k?: FeedKind): Feed[] {
  const rows = db
    .select({
      feed: feeds,
      // Spelled out by hand: inside a subquery drizzle would leave the column names unqualified.
      unread: sql<number>`(select count(*) from feed_items fi where fi.feed_id = feeds.id and fi.read = 0)`,
    })
    .from(feeds)
    .where(and(eq(feeds.userId, actor.user.id), k ? eq(feeds.kind, k) : undefined))
    .orderBy(feeds.title)
    .all();
  return rows.map(({ feed: f, unread }) => ({
    id: f.id,
    kind: f.kind,
    url: f.url,
    title: f.title || f.url,
    siteUrl: f.siteUrl,
    lastFetchedAt: f.lastFetchedAt,
    lastError: f.lastError,
    unread,
  }));
}

export function removeFeed(db: DB, actor: Actor, id: string) {
  assertWrite(actor);
  const res = db.delete(feeds).where(and(eq(feeds.id, id), eq(feeds.userId, actor.user.id))).returning({ id: feeds.id }).all();
  if (!res.length) throw new HttpError(404, 'Feed not found');
}

export function listItems(
  db: DB,
  actor: Actor,
  filter: { kind?: FeedKind; feedId?: string; unread?: boolean; limit?: number } = {},
): FeedItem[] {
  const rows = db
    .select({ item: feedItems, feedTitle: feeds.title, feedUrl: feeds.url })
    .from(feedItems)
    .innerJoin(feeds, eq(feeds.id, feedItems.feedId))
    .where(
      and(
        eq(feeds.userId, actor.user.id),
        filter.kind ? eq(feeds.kind, filter.kind) : undefined,
        filter.feedId ? eq(feeds.id, filter.feedId) : undefined,
        filter.unread ? eq(feedItems.read, false) : undefined,
      ),
    )
    .orderBy(desc(feedItems.publishedAt))
    .limit(Math.min(Math.max(filter.limit ?? 100, 1), 300))
    .all();
  return rows.map(({ item: i, feedTitle, feedUrl }) => ({
    id: i.id,
    feedId: i.feedId,
    feedTitle: feedTitle || feedUrl,
    title: i.title,
    url: i.url,
    summary: i.summary,
    publishedAt: i.publishedAt,
    read: i.read,
  }));
}

export function markRead(db: DB, actor: Actor, input: unknown) {
  assertWrite(actor);
  const body = parse(readInput, input);
  const mine = db
    .select({ id: feeds.id })
    .from(feeds)
    .where(and(eq(feeds.userId, actor.user.id), body.kind ? eq(feeds.kind, body.kind) : undefined, body.feedId ? eq(feeds.id, body.feedId) : undefined))
    .all()
    .map((f) => f.id);
  if (!mine.length) return { ok: true };
  db.update(feedItems)
    .set({ read: body.read })
    .where(and(inArray(feedItems.feedId, mine), body.ids ? inArray(feedItems.id, body.ids) : undefined))
    .run();
  return { ok: true };
}

async function refreshRows(db: DB, rows: { feed: FeedRow; role: string }[]) {
  // A few at a time, so one slow site doesn't hold up the rest.
  for (let i = 0; i < rows.length; i += 4) {
    await Promise.all(rows.slice(i, i + 4).map((r) => refreshFeed(db, r.feed, r.role === 'admin')));
  }
}

/** Refreshes the caller's feeds now (the Refresh button). */
export async function refreshMine(db: DB, actor: Actor, k?: FeedKind) {
  assertWrite(actor);
  const rows = db
    .select()
    .from(feeds)
    .where(and(eq(feeds.userId, actor.user.id), k ? eq(feeds.kind, k) : undefined))
    .all();
  await refreshRows(db, rows.map((feed) => ({ feed, role: actor.user.role })));
  return { ok: true, refreshed: rows.length };
}

/** Background tick: refresh feeds nobody has fetched for a while. */
export async function refreshStale(db: DB, limit = 24) {
  const rows = db
    .select({ feed: feeds, role: users.role })
    .from(feeds)
    .innerJoin(users, eq(users.id, feeds.userId))
    .where(or(isNull(feeds.lastFetchedAt), lt(feeds.lastFetchedAt, Date.now() - STALE_MS)))
    .orderBy(feeds.lastFetchedAt)
    .limit(limit)
    .all();
  await refreshRows(db, rows);
  return rows.length;
}
