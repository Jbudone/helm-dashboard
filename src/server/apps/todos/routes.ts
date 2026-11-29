import { Hono } from 'hono';
import type { Env } from '../../lib/core';
import * as svc from './service';

const body = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => null);

export const todosRoutes = new Hono<Env>()
  .get('/projects', (c) => c.json(svc.listProjects(c.get('db'), c.get('actor'))))
  .post('/projects', async (c) => c.json(svc.createProject(c.get('db'), c.get('actor'), await body(c)), 201))
  .get('/projects/:id', (c) => c.json(svc.getProject(c.get('db'), c.get('actor'), c.req.param('id'))))
  .patch('/projects/:id', async (c) =>
    c.json(svc.updateProject(c.get('db'), c.get('actor'), c.req.param('id'), await body(c))),
  )
  .delete('/projects/:id', (c) => {
    svc.deleteProject(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  })
  .put('/projects/:id/members/:userId', async (c) =>
    c.json(
      svc.setProjectMember(c.get('db'), c.get('actor'), c.req.param('id'), c.req.param('userId'), await body(c)),
    ),
  )
  .delete('/projects/:id/members/:userId', (c) => {
    svc.removeProjectMember(c.get('db'), c.get('actor'), c.req.param('id'), c.req.param('userId'));
    return c.json({ ok: true });
  })
  .get('/projects/:id/todos', (c) =>
    c.json(svc.listTodos(c.get('db'), c.get('actor'), { projectId: c.req.param('id') })),
  )
  .post('/projects/:id/todos', async (c) =>
    c.json(svc.createTodo(c.get('db'), c.get('actor'), c.req.param('id'), await body(c)), 201),
  )
  .get('/todos', (c) => {
    const done = c.req.query('done');
    return c.json(
      svc.listTodos(c.get('db'), c.get('actor'), {
        projectId: c.req.query('projectId') || undefined,
        done: done === 'true' ? true : done === 'false' ? false : undefined,
      }),
    );
  })
  .get('/todos/:id', (c) => c.json(svc.getTodo(c.get('db'), c.get('actor'), c.req.param('id'))))
  .patch('/todos/:id', async (c) =>
    c.json(svc.updateTodo(c.get('db'), c.get('actor'), c.req.param('id'), await body(c))),
  )
  .delete('/todos/:id', (c) => {
    svc.deleteTodo(c.get('db'), c.get('actor'), c.req.param('id'));
    return c.json({ ok: true });
  });
