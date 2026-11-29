import { Hono } from 'hono';
import { type Env, HttpError } from '../../lib/core';
import type { FeedKind } from '../../../shared/types';
import * as svc from './service';

const kindOf = (v: string | undefined): FeedKind | undefined => {
  if (v === undefined || v === '') return undefined;
  if (v !== 'rss' && v !== 'changelog') throw new HttpError(400, 'kind: expected rss or changelog');
  return v;
};
const body = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => null);

export const feedsRoutes = new Hono<Env>()
  .get('/feeds', (c) => c.json(svc.listFeeds(c.get('db'), c.get('actor'), kindOf(c.req.query('kind')))))
  .post('/feeds', async (c) => c.json(await svc.addFeed(c.get('db'), c.get('actor'), await body(c)), 201))
  .post('/feeds/refresh', async (c) => c.json(await svc.refreshMine(c.get('db'), c.get('actor'), kindOf(c.req.query('kind')))))
  .delete('/feeds/:id', (c) => {
    svc.removeFeed(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  })
  .get('/feed-items', (c) =>
    c.json(
      svc.listItems(c.get('db'), c.get('actor'), {
        kind: kindOf(c.req.query('kind')),
        feedId: c.req.query('feedId') || undefined,
        unread: c.req.query('unread') === 'true',
        limit: Number(c.req.query('limit')) || undefined,
      }),
    ),
  )
  .post('/feed-items/read', async (c) => c.json(svc.markRead(c.get('db'), c.get('actor'), await body(c))));
