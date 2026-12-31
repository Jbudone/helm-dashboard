import { type Context, Hono } from 'hono';
import type { Env } from '../../lib/core';
import { connectKomodo, disconnectKomodo, komodo } from './komodo';
import { labReport } from './report';
import * as svc from './service';

const body = (c: Context<Env>) => c.req.json().catch(() => null);

export const homelabRoutes = new Hono<Env>()
  .get('/homelab/report', async (c) => c.json(await labReport(c.get('actor'))))
  .get('/homelab/links', (c) => c.json(svc.listLinks(c.get('db'), c.get('actor'))))
  .post('/homelab/links', async (c) => c.json(svc.addLink(c.get('db'), c.get('actor'), await body(c)), 201))
  .patch('/homelab/links/:id', async (c) => c.json(svc.updateLink(c.get('db'), c.get('actor'), c.req.param('id'), await body(c))))
  .delete('/homelab/links/:id', (c) => {
    svc.removeLink(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  })
  .get('/homelab/uptime', async (c) => c.json(await svc.uptime(c.get('db'), c.get('actor'))))
  .put('/homelab/uptime', async (c) => c.json(await svc.connectUptime(c.get('db'), c.get('actor'), await body(c))))
  .delete('/homelab/uptime', (c) => {
    svc.disconnectUptime(c.get('db'), c.get('actor'));
    return c.json({ ok: true });
  })
  .get('/homelab/komodo', async (c) => c.json(await komodo(c.get('db'), c.get('actor'))))
  .put('/homelab/komodo', async (c) => c.json(await connectKomodo(c.get('db'), c.get('actor'), await body(c))))
  .delete('/homelab/komodo', (c) => {
    disconnectKomodo(c.get('db'), c.get('actor'));
    return c.json({ ok: true });
  });
