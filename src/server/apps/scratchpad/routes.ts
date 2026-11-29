import { Hono } from 'hono';
import type { Env } from '../../lib/core';
import * as svc from './service';

const body = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => null);

export const padsRoutes = new Hono<Env>()
  .get('/pads', (c) => c.json(svc.listPads(c.get('db'), c.get('actor'))))
  .post('/pads', async (c) => c.json(svc.createPad(c.get('db'), c.get('actor'), await body(c)), 201))
  .get('/pads/:id', (c) => c.json(svc.getPad(c.get('db'), c.get('actor'), c.req.param('id'))))
  .patch('/pads/:id', async (c) =>
    c.json(svc.updatePad(c.get('db'), c.get('actor'), c.req.param('id'), await body(c))),
  )
  .delete('/pads/:id', (c) => {
    svc.deletePad(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  })
  .put('/pads/:id/members/:userId', async (c) =>
    c.json(svc.setPadMember(c.get('db'), c.get('actor'), c.req.param('id'), c.req.param('userId'), await body(c))),
  )
  .delete('/pads/:id/members/:userId', (c) => {
    svc.removePadMember(c.get('db'), c.get('actor'), c.req.param('id'), c.req.param('userId'));
    return c.json({ ok: true });
  });
