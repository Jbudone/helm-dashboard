import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { type Env, HttpError } from '../../lib/core';
import * as svc from './service';

export const codeburnRoutes = new Hono<Env>()
  .get('/codeburn', (c) => {
    const today = c.req.query('today');
    if (today && !/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new HttpError(400, 'today: expected YYYY-MM-DD');
    return c.json(svc.summary(c.get('db'), c.get('actor'), today));
  })
  .post(
    '/codeburn/ingest',
    bodyLimit({
      maxSize: 1024 * 1024,
      onError: () => {
        throw new HttpError(400, 'Payload too large');
      },
    }),
    async (c) => c.json(svc.ingest(c.get('db'), c.get('actor'), await c.req.json().catch(() => null)), 201),
  )
  .delete('/codeburn/devices/:id', (c) => {
    svc.removeDevice(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  });
