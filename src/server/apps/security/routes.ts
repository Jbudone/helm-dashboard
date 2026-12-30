import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { type Env, HttpError } from '../../lib/core';
import * as svc from './service';

export const securityRoutes = new Hono<Env>()
  .get('/security/report', (c) => c.json(svc.latest(c.get('db'), c.get('actor'))))
  .post(
    '/security/report',
    bodyLimit({
      maxSize: 128 * 1024,
      onError: () => {
        throw new HttpError(400, 'Payload too large');
      },
    }),
    async (c) => c.json(svc.ingest(c.get('db'), c.get('actor'), await c.req.json().catch(() => null)), 201),
  );
