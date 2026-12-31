// Minimal Model Context Protocol server over Streamable HTTP (stateless, JSON responses).
// Agents connect to POST /api/mcp with `Authorization: Bearer helm_pat_…`.
import { Hono } from 'hono';
import type { DB } from './db';
import { type Actor, type Env, HttpError } from './lib/core';
import * as todos from './apps/todos/service';
import * as pads from './apps/scratchpad/service';
import * as notes from './apps/notes/service';
import * as burn from './apps/codeburn/service';
import * as feedsSvc from './apps/feeds/service';
import * as costs from './apps/costs/service';
import { komodo } from './apps/homelab/komodo';
import { labReport } from './apps/homelab/report';
import * as homelab from './apps/homelab/service';

interface Tool {
  name: string;
  description: string;
  write: boolean;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  run: (db: DB, actor: Actor, args: any) => unknown | Promise<unknown>;
}

const str = (description: string) => ({ type: 'string', description });
const todoFields = {
  title: str('What needs doing'),
  priority: { type: 'integer', enum: [1, 2, 3], description: '1 = highest, 3 = lowest (default 3)' },
  dueDate: { type: ['string', 'null'], description: 'Due date as YYYY-MM-DD, or null for none' },
  footnotes: str('Free-form notes shown under the todo, one footnote per line'),
};
const noteFields = {
  title: str('The tip itself, short enough to read at a glance'),
  topic: str('Group such as "AI tips", "Resolutions" or a tool or game name (default "General")'),
  body: str('Optional longer explanation, in markdown'),
  priority: { enum: [1, 2, 3, 4, 'retired'], description: '1 = shown on the Overview (default), 4 = lowest, "retired" = kept but out of the way' },
};

const need = (args: any, key: string): string => {
  if (typeof args?.[key] !== 'string' || !args[key]) throw new HttpError(400, `Missing argument: ${key}`);
  return args[key];
};
const omit = (o: any, ...keys: string[]) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k)));

export const tools: Tool[] = [
  {
    name: 'list_projects',
    description: 'List the todo projects the token owner can see (their own and ones shared with them), with open/total counts.',
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: (db, a) => todos.listProjects(db, a),
  },
  {
    name: 'create_project',
    description: 'Create a new todo project owned by the token owner.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { name: str('Project name'), color: str('Optional hex color like #4fd6ee') },
      required: ['name'],
    },
    run: (db, a, args) => todos.createProject(db, a, args),
  },
  {
    name: 'list_todos',
    description: 'List todos, optionally limited to one project and/or to open or done items.',
    write: false,
    inputSchema: {
      type: 'object',
      properties: {
        projectId: str('Only this project'),
        done: { type: 'boolean', description: 'true = only done, false = only open' },
      },
    },
    run: (db, a, args) => todos.listTodos(db, a, { projectId: args?.projectId, done: args?.done }),
  },
  {
    name: 'create_todo',
    description: 'Add a todo to a project.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { projectId: str('Project to add the todo to'), ...todoFields },
      required: ['projectId', 'title'],
    },
    run: (db, a, args) => todos.createTodo(db, a, need(args, 'projectId'), omit(args, 'projectId')),
  },
  {
    name: 'update_todo',
    description: 'Change a todo: title, priority, due date, footnotes, done state, or move it to another project.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: str('Todo id'),
        ...todoFields,
        done: { type: 'boolean', description: 'Mark done (true) or reopen (false)' },
        projectId: str('Move the todo to this project'),
      },
      required: ['id'],
    },
    run: (db, a, args) => todos.updateTodo(db, a, need(args, 'id'), omit(args, 'id')),
  },
  {
    name: 'delete_todo',
    description: 'Permanently delete a todo.',
    write: true,
    inputSchema: { type: 'object', properties: { id: str('Todo id') }, required: ['id'] },
    run: (db, a, args) => (todos.deleteTodo(db, a, need(args, 'id')), { ok: true }),
  },
  {
    name: 'list_pads',
    description: 'List scratchpad pads (title, excerpt, last update) without their full content.',
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: (db, a) => pads.listPads(db, a),
  },
  {
    name: 'read_pad',
    description: 'Read the full markdown content of a pad.',
    write: false,
    inputSchema: { type: 'object', properties: { id: str('Pad id') }, required: ['id'] },
    run: (db, a, args) => pads.getPad(db, a, need(args, 'id')),
  },
  {
    name: 'create_pad',
    description: 'Create a new markdown pad.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { title: str('Pad title'), content: str('Initial markdown content') },
    },
    run: (db, a, args) => pads.createPad(db, a, args),
  },
  {
    name: 'update_pad',
    description: 'Rename a pad, replace its content, or append text to the end of it.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: str('Pad id'),
        title: str('New title'),
        content: str('Replaces the whole content'),
        append: str('Text to append on a new line at the end'),
      },
      required: ['id'],
    },
    run: (db, a, args) => pads.updatePad(db, a, need(args, 'id'), omit(args, 'id')),
  },
  {
    name: 'delete_pad',
    description: 'Permanently delete a pad the token owner owns.',
    write: true,
    inputSchema: { type: 'object', properties: { id: str('Pad id') }, required: ['id'] },
    run: (db, a, args) => (pads.deletePad(db, a, need(args, 'id')), { ok: true }),
  },
  {
    name: 'list_notes',
    description: 'List the token owner\'s notes: short tips, reminders and cheatsheet entries, grouped by topic and priority.',
    write: false,
    inputSchema: { type: 'object', properties: { topic: str('Only this topic'), priority: { enum: [1, 2, 3, 4, 'retired'], description: 'Only this priority' } } },
    run: (db, a, args) => notes.listNotes(db, a, { topic: args?.topic, priority: notes.readPriority(args?.priority) }),
  },
  {
    name: 'create_note',
    description: 'Save a short tip, reminder or shortcut. New notes start at priority 1 and stay there until the owner lowers them.',
    write: true,
    inputSchema: { type: 'object', properties: { ...noteFields }, required: ['title'] },
    run: (db, a, args) => notes.createNote(db, a, args),
  },
  {
    name: 'update_note',
    description: 'Change a note\'s title, topic, details or priority. Its id changes when the title or topic does, so use the returned one.',
    write: true,
    inputSchema: { type: 'object', properties: { id: str('Note id'), ...noteFields }, required: ['id'] },
    run: (db, a, args) => notes.updateNote(db, a, need(args, 'id'), omit(args, 'id')),
  },
  {
    name: 'delete_note',
    description: 'Permanently delete a note. Prefer update_note with priority "retired".',
    write: true,
    inputSchema: { type: 'object', properties: { id: str('Note id') }, required: ['id'] },
    run: (db, a, args) => (notes.deleteNote(db, a, need(args, 'id')), { ok: true }),
  },
  {
    name: 'get_code_burn',
    description:
      'AI coding spend reported by CodeBurn across the token owner\'s machines: cost, calls, tokens, per-day totals, and breakdowns by model and project for today, the last 7 days, the last 30 days and this month, plus any configured budgets.',
    write: false,
    inputSchema: {
      type: 'object',
      properties: { today: str('The caller\'s current date as YYYY-MM-DD, so stale machines are left out of the today figures') },
    },
    run: (db, a, args) => burn.summary(db, a, typeof args?.today === 'string' ? args.today : undefined),
  },
  {
    name: 'get_homelab',
    description: "The token owner's homelab. For admins, `server` is the server's own report: current problems, CPU, memory, disks, GPUs, busiest processes, and every container and service with its version or commit, deploy time and web addresses; check `stale` before trusting it. Also each Uptime Kuma monitor (status, response time, uptime as a 0-1 ratio, days left on its certificate), down ones first; the state of each Komodo server, stack and deployment, with its open alerts; and their saved links to services.",
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: async (db, a) => {
      const [server, uptime, komodoNow] = await Promise.all([a.user.role === 'admin' ? labReport(a) : null, homelab.uptime(db, a), komodo(db, a)]);
      return { server, uptime, komodo: komodoNow, links: homelab.listLinks(db, a) };
    },
  },
  {
    name: 'list_feed_items',
    description: 'Recent items from the token owner\'s RSS feeds (kind "rss") or followed changelogs (kind "changelog"), newest first: title, link, summary, source and read state.',
    write: false,
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['rss', 'changelog'], description: 'Which list to read (default: both)' },
        unread: { type: 'boolean', description: 'Only unread items' },
        limit: { type: 'integer', description: 'How many items (default 30, max 300)' },
      },
    },
    run: (db, a, args) => feedsSvc.listItems(db, a, { kind: args?.kind, unread: args?.unread === true, limit: args?.limit ?? 30 }),
  },
  {
    name: 'get_api_costs',
    description: 'Month-to-date spend and remaining credit (USD) for each API provider the token owner tracks, as last read by Helm.',
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: (db, a) => costs.listSources(db, a),
  },
  {
    name: 'update_manual_cost',
    description: 'Update a hand-maintained entry on the API costs page (kind "manual"): its balance, month-to-date spend or note.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: str('Source id from get_api_costs'),
        balance: { type: ['number', 'null'], description: 'Remaining credit in USD' },
        monthSpend: { type: ['number', 'null'], description: 'Month-to-date spend in USD' },
        note: str('Short note'),
      },
      required: ['id'],
    },
    run: (db, a, args) => costs.updateSource(db, a, need(args, 'id'), omit(args, 'id', 'key')),
  },
];

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

async function handle(db: DB, actor: Actor, msg: Rpc): Promise<object | null> {
  const isNotification = msg.id === undefined || msg.id === null;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });

  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return err(-32600, 'Invalid request');
  if (isNotification) return null;

  switch (msg.method) {
    case 'initialize': {
      const wanted = msg.params?.protocolVersion;
      return ok({
        protocolVersion: SUPPORTED.includes(wanted) ? wanted : SUPPORTED[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'helm', title: 'Helm dashboard', version: '0.1.0' },
        instructions:
          'Helm is a personal dashboard. Use these tools to read and manage the token owner\'s todo projects, scratchpad pads and notes (short tips and reminders that come back for review). Call list_projects first to get project ids.',
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({
        tools: tools
          .filter((t) => actor.scope === 'write' || !t.write)
          .map(({ name, description, inputSchema, write }) => ({
            name,
            description,
            inputSchema,
            annotations: { readOnlyHint: !write },
          })),
      });
    case 'tools/call': {
      const tool = tools.find((t) => t.name === msg.params?.name);
      if (!tool) return err(-32602, `Unknown tool: ${msg.params?.name}`);
      try {
        if (tool.write && actor.scope !== 'write') throw new HttpError(403, 'This token is read-only');
        const result = await tool.run(db, actor, msg.params?.arguments ?? {});
        return ok({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: false });
      } catch (e) {
        if (!(e instanceof HttpError)) console.error('mcp tool failed', tool.name, e);
        const message = e instanceof HttpError ? e.message : 'Internal error';
        return ok({ content: [{ type: 'text', text: message }], isError: true });
      }
    }
    default:
      return err(-32601, `Method not found: ${msg.method}`);
  }
}

export const mcpRoutes = new Hono<Env>()
  .post('/mcp', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }
    const db = c.get('db');
    const actor = c.get('actor');
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map((m) => handle(db, actor, m)))).filter((r) => r !== null);
      return out.length ? c.json(out) : c.body(null, 202);
    }
    const res = await handle(db, actor, body as Rpc);
    return res ? c.json(res) : c.body(null, 202);
  })
  // No server-initiated stream and no sessions in this stateless implementation.
  .on(['GET', 'DELETE'], '/mcp', (c) => c.json({ error: 'Method not allowed' }, 405, { Allow: 'POST' }));
