import { Hono } from 'hono';
import type { Env } from '../../lib/core';
import * as svc from './service';

const body = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => null);

export const terminalRoutes = new Hono<Env>()
  .get('/terminal', (c) => c.json(svc.info(c.get('db'), c.get('actor'))))
  .post('/terminal/keys', async (c) => c.json(svc.addKey(c.get('db'), c.get('actor'), await body(c)), 201))
  .delete('/terminal/keys/:id', (c) => {
    svc.removeKey(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  })
  .post('/terminal/hosts', async (c) => c.json(svc.addHost(c.get('db'), c.get('actor'), await body(c)), 201))
  .delete('/terminal/hosts/:id', (c) => {
    svc.removeHost(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  })
  .post('/terminal/hosts/:id/forget-host-key', (c) => c.json(svc.forgetHostKey(c.get('db'), c.get('actor'), c.req.param('id'))));
