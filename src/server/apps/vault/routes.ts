import { Hono } from 'hono';
import type { Env } from '../../lib/core';
import * as svc from './service';

export const vaultRoutes = new Hono<Env>()
  .get('/vault/connections', (c) => c.json(svc.listConnections(c.get('db'), c.get('actor'))))
  .post('/vault/connections', async (c) =>
    c.json(await svc.addConnection(c.get('db'), c.get('actor'), await c.req.json().catch(() => null)), 201),
  )
  .delete('/vault/connections/:id', (c) => {
    svc.removeConnection(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  })
  .get('/vault/connections/:id/secrets', async (c) =>
    c.json(await svc.listSecrets(c.get('db'), c.get('actor'), c.req.param('id'), c.req.query('environment') ?? '')),
  );
