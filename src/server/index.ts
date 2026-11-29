import { resolve } from 'node:path';
import { openDb } from './db';
import { createApp } from './app';
import { configureSecrets } from './lib/secrets';
import { TERMINAL_WS_PATH, terminalWebSocket } from './apps/terminal/ws';
import { refreshStale as refreshFeeds } from './apps/feeds/service';
import { refreshStale as refreshCosts } from './apps/costs/service';

const port = Number(process.env.PORT ?? 3000);
const dbPath = process.env.DATABASE_PATH ?? './data/helm.db';

const db = openDb(dbPath);
const keySource = configureSecrets(dbPath);
const app = createApp(db, { staticDir: resolve(import.meta.dir, '../../dist/web') });

const terminal = terminalWebSocket(db);

const server = Bun.serve({
  port,
  hostname: process.env.HOST ?? '0.0.0.0',
  fetch(req, srv) {
    if (new URL(req.url).pathname === TERMINAL_WS_PATH) return terminal.upgrade(req, srv);
    return app.fetch(req);
  },
  websocket: terminal.websocket,
});
console.log(`Helm listening on http://${server.hostname}:${server.port} (db: ${dbPath}, secret key from ${keySource})`);

// Background refresh for feeds, changelogs and provider costs.
let ticking = false;
const tick = async () => {
  if (ticking) return;
  ticking = true;
  try {
    await refreshFeeds(db);
    await refreshCosts(db);
  } catch (e) {
    console.error('background refresh failed', e);
  } finally {
    ticking = false;
  }
};
setTimeout(tick, 10_000);
setInterval(tick, 5 * 60_000);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    server.stop();
    process.exit(0);
  });
}
