import { Hono } from 'hono';
import type { Env } from '../../lib/core';
import * as svc from './service';

const body = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => null);

export const costsRoutes = new Hono<Env>()
  .get('/costs', (c) => c.json(svc.listSources(c.get('db'), c.get('actor'))))
  .post('/costs', async (c) => c.json(await svc.addSource(c.get('db'), c.get('actor'), await body(c)), 201))
  .post('/costs/refresh', async (c) => c.json(await svc.refreshMine(c.get('db'), c.get('actor'))))
  .patch('/costs/:id', async (c) => c.json(await svc.updateSource(c.get('db'), c.get('actor'), c.req.param('id'), await body(c))))
  .delete('/costs/:id', (c) => {
    svc.removeSource(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  });
