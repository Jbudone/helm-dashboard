import type { Server, ServerWebSocket, WebSocketHandler } from 'bun';
import type { DB } from '../../db';
import { sessionActorFromCookieHeader } from '../../lib/auth';
import type { Actor } from '../../lib/core';
import { terminalAllowed } from './service';
import { TerminalSession } from './session';

interface Data {
  actor: Actor;
  session?: TerminalSession;
}

export const TERMINAL_WS_PATH = '/api/terminal/ws';

/** WebSocket endpoint for terminal sessions. Signed-in browsers on the same origin only; never API tokens. */
export function terminalWebSocket(db: DB) {
  /** Returns a Response when the request was for the terminal but refused, undefined when upgraded. */
  const upgrade = (req: Request, server: Server<Data>): Response | undefined => {
    const origin = req.headers.get('origin');
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
    let originHost: string | null = null;
    try {
      originHost = origin ? new URL(origin).host : null;
    } catch {}
    // Browsers always send Origin on WebSocket handshakes; requiring a match stops other sites
    // from opening a terminal with the user's cookie.
    if (!originHost || originHost !== host) return new Response('Cross-origin request refused', { status: 403 });
    const actor = sessionActorFromCookieHeader(db, req.headers.get('cookie'));
    if (!actor) return new Response('Not signed in', { status: 401 });
    if (!terminalAllowed(actor)) return new Response('The terminal is not enabled for your account', { status: 403 });
    return server.upgrade(req, { data: { actor } }) ? undefined : new Response('Expected a WebSocket', { status: 426 });
  };

  const websocket: WebSocketHandler<Data> = {
    maxPayloadLength: 1024 * 1024,
    idleTimeout: 0,
    open(ws: ServerWebSocket<Data>) {
      ws.data.session = new TerminalSession(db, ws.data.actor, {
        sendText: (json) => void ws.send(json),
        sendBinary: (data) => void ws.send(data),
        close: () => ws.close(),
      });
    },
    message(ws, message) {
      if (typeof message === 'string') ws.data.session?.onText(message);
      else ws.data.session?.onBinary(message);
    },
    close(ws) {
      ws.data.session?.close();
    },
  };

  return { upgrade, websocket };
}
