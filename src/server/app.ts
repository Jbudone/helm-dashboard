import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import { existsSync } from 'node:fs';
import type { DB } from './db';
import { requireAuth } from './lib/auth';
import { type Env, HttpError } from './lib/core';
import { account } from './routes/account';
import { todosRoutes } from './apps/todos/routes';
import { padsRoutes } from './apps/scratchpad/routes';
import { notesRoutes } from './apps/notes/routes';
import { codeburnRoutes } from './apps/codeburn/routes';
import { feedsRoutes } from './apps/feeds/routes';
import { costsRoutes } from './apps/costs/routes';
import { vaultRoutes } from './apps/vault/routes';
import { homelabRoutes } from './apps/homelab/routes';
import { securityRoutes } from './apps/security/routes';
import { terminalRoutes } from './apps/terminal/routes';
import { mcpRoutes } from './mcp';
import { openapi } from './openapi';

const PUBLIC = new Set(['/api/health', '/api/openapi.json', '/api/auth/status', '/api/auth/register', '/api/auth/login', '/api/auth/logout']);

export function createApp(db: DB, opts: { staticDir?: string } = {}) {
  const app = new Hono<Env>();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  app.use('/api/*', async (c, next) => {
    c.set('db', db);
    c.header('Cache-Control', 'no-store');
    if (PUBLIC.has(c.req.path)) return next();
    // MCP checks read/write per tool, since every MCP call is a POST.
    return requireAuth({ checkMethodScope: c.req.path !== '/api/mcp' })(c, next);
  });

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.get('/api/openapi.json', (c) => c.json(openapi));

  // Each dashboard app contributes its own router here.
  app.route('/api', account);
  app.route('/api', todosRoutes);
  app.route('/api', padsRoutes);
  app.route('/api', notesRoutes);
  app.route('/api', codeburnRoutes);
  app.route('/api', feedsRoutes);
  app.route('/api', costsRoutes);
  app.route('/api', vaultRoutes);
  app.route('/api', homelabRoutes);
  app.route('/api', securityRoutes);
  app.route('/api', terminalRoutes);
  app.route('/api', mcpRoutes);
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  const dir = opts.staticDir;
  if (dir && existsSync(dir)) {
    app.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
    });
    app.use('*', serveStatic({ root: dir }));
    app.get('*', serveStatic({ path: 'index.html', root: dir })); // SPA fallback
  }

  return app;
}
