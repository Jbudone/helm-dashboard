import { Hono } from 'hono';
import type { Env } from '../../lib/core';
import * as svc from './service';

const body = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => null);

export const notesRoutes = new Hono<Env>()
  .get('/notes', (c) =>
    c.json(svc.listNotes(c.get('db'), c.get('actor'), { topic: c.req.query('topic'), priority: Number(c.req.query('priority')) || undefined })),
  )
  .post('/notes', async (c) => c.json(svc.createNote(c.get('db'), c.get('actor'), await body(c)), 201))
  .get('/notes/text', (c) => c.json(svc.getDoc(c.get('db'), c.get('actor'))))
  .put('/notes/text', async (c) => c.json(svc.putDoc(c.get('db'), c.get('actor'), await body(c))))
  .get('/notes/:id', (c) => c.json(svc.getNote(c.get('db'), c.get('actor'), c.req.param('id'))))
  .patch('/notes/:id', async (c) => c.json(svc.updateNote(c.get('db'), c.get('actor'), c.req.param('id'), await body(c))))
  .delete('/notes/:id', (c) => {
    svc.deleteNote(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  });
