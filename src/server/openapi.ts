// Hand-maintained OpenAPI description of the agent-facing API, served at /api/openapi.json.

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object) => ({ content: { 'application/json': { schema } } });
const idParam = (name = 'id') => ({ name, in: 'path', required: true, schema: { type: 'string' } });

function op(summary: string, opts: { params?: object[]; body?: object; returns?: object; status?: number } = {}) {
  return {
    summary,
    ...(opts.params ? { parameters: opts.params } : {}),
    ...(opts.body ? { requestBody: { required: true, ...json(opts.body) } } : {}),
    responses: {
      [opts.status ?? 200]: { description: 'OK', ...(opts.returns ? json(opts.returns) : {}) },
      401: { description: 'Missing or invalid token' },
      403: { description: 'Not allowed (read-only token, or insufficient access)' },
      404: { description: 'Not found, or not shared with you' },
    },
  };
}

const obj = (properties: object, required?: string[]) => ({ type: 'object', properties, ...(required ? { required } : {}) });
const list = (name: string) => ({ type: 'array', items: ref(name) });
const ok = { type: 'object', properties: { ok: { type: 'boolean' } } };
const memberBody = { type: 'object', required: ['role'], properties: { role: { enum: ['viewer', 'editor'] } } };

const linkFields = { name: { type: 'string' }, url: { type: 'string', format: 'uri' }, group: { type: 'string' }, pinned: { type: 'boolean', description: 'Also show it on the Overview' } };

const paths: Record<string, Partial<Record<Method, object>>> = {
  '/me': { get: op('The token owner', { returns: ref('Me') }) },
  '/users': { get: op('Users on this server (for sharing)', { returns: list('UserRef') }) },
  '/projects': {
    get: op('List projects you own or that are shared with you', { returns: list('Project') }),
    post: op('Create a project', { body: ref('ProjectInput'), returns: ref('Project'), status: 201 }),
  },
  '/projects/{id}': {
    get: op('Get a project', { params: [idParam()], returns: ref('Project') }),
    patch: op('Rename, recolor or archive a project (owner)', { params: [idParam()], body: ref('ProjectPatch'), returns: ref('Project') }),
    delete: op('Delete a project and its todos (owner)', { params: [idParam()], returns: ok }),
  },
  '/projects/{id}/members/{userId}': {
    put: op('Share a project with a user, or change their role (owner)', { params: [idParam(), idParam('userId')], body: memberBody, returns: ref('Project') }),
    delete: op('Remove a member (owner), or leave a project (yourself)', { params: [idParam(), idParam('userId')], returns: ok }),
  },
  '/projects/{id}/todos': {
    get: op('List the todos of a project', { params: [idParam()], returns: list('Todo') }),
    post: op('Add a todo to a project', { params: [idParam()], body: ref('TodoInput'), returns: ref('Todo'), status: 201 }),
  },
  '/todos': {
    get: op('List todos across all visible projects', {
      params: [
        { name: 'projectId', in: 'query', schema: { type: 'string' } },
        { name: 'done', in: 'query', schema: { type: 'boolean' } },
      ],
      returns: list('Todo'),
    }),
  },
  '/todos/{id}': {
    get: op('Get a todo', { params: [idParam()], returns: ref('Todo') }),
    patch: op('Update a todo (including done and projectId)', { params: [idParam()], body: ref('TodoPatch'), returns: ref('Todo') }),
    delete: op('Delete a todo', { params: [idParam()], returns: ok }),
  },
  '/pads': {
    get: op('List pads (without content)', { returns: list('PadSummary') }),
    post: op('Create a pad', { body: ref('PadInput'), returns: ref('Pad'), status: 201 }),
  },
  '/pads/{id}': {
    get: op('Get a pad with its content', { params: [idParam()], returns: ref('Pad') }),
    patch: op('Rename a pad, replace its content, or append to it', { params: [idParam()], body: ref('PadPatch'), returns: ref('Pad') }),
    delete: op('Delete a pad (owner)', { params: [idParam()], returns: ok }),
  },
  '/pads/{id}/members/{userId}': {
    put: op('Share a pad with a user, or change their role (owner)', { params: [idParam(), idParam('userId')], body: memberBody, returns: ref('Pad') }),
    delete: op('Remove a member (owner), or leave a pad (yourself)', { params: [idParam(), idParam('userId')], returns: ok }),
  },
  '/notes': {
    get: op('List your notes by topic, then priority', {
      params: [
        { name: 'topic', in: 'query', schema: { type: 'string' } },
        { name: 'priority', in: 'query', schema: { enum: [1, 2, 3, 4, 'retired'] } },
      ],
      returns: list('Note'),
    }),
    post: op('Add a note', { body: ref('NoteInput'), returns: ref('Note'), status: 201 }),
  },
  '/notes/text': {
    get: op('All your notes as one markdown text', { returns: ref('NotesDoc') }),
    put: op('Replace the whole text. 400 explains a syntax error with its line; 409 means the text changed since the version you sent', { body: ref('NotesDoc'), returns: ref('NotesDoc') }),
  },
  '/notes/{id}': {
    get: op('Get a note', { params: [idParam()], returns: ref('Note') }),
    patch: op('Change a note or its priority. Its id changes when the title or topic does', { params: [idParam()], body: ref('NotePatch'), returns: ref('Note') }),
    delete: op('Delete a note', { params: [idParam()], returns: ok }),
  },
  '/codeburn': {
    get: op('AI coding spend across your machines, as reported by CodeBurn', {
      params: [{ name: 'today', in: 'query', description: 'Your current date; machines that last pushed earlier are left out of the today figures', schema: { type: 'string', format: 'date' } }],
      returns: { type: 'object', description: 'currency, devices, budget, and periods (today, week, 30days, month) each with cost, calls, sessions, tokens, daily, models, projects' },
    }),
  },
  '/codeburn/ingest': {
    post: op('Store the latest CodeBurn snapshot for one machine (sent by collectors/codeburn-push.mjs)', { body: { type: 'object' }, status: 201 }),
  },
  '/codeburn/devices/{id}': { delete: op('Forget a machine and its snapshot', { params: [idParam()], returns: ok }) },
  '/homelab/report': {
    get: op("The homelab server's own report (admins only): health, services, versions and deploy times. Check `stale` first", {
      returns: { type: 'object', description: 'configured, error, stale, problems (level bad or warn, text, on), and report: cpu, memory, disks, gpus, processes, containers, outside, links, failedUnits, backup, history, missing' },
    }),
  },
  '/homelab/links': {
    get: op('Your links to homelab services', { returns: list('LabLink') }),
    post: op('Add a link', { body: ref('LabLinkInput'), returns: ref('LabLink'), status: 201 }),
  },
  '/homelab/links/{id}': {
    patch: op('Change a link', { params: [idParam()], body: obj(linkFields), returns: ref('LabLink') }),
    delete: op('Delete a link', { params: [idParam()], returns: ok }),
  },
  '/homelab/uptime': {
    get: op('Status of your Uptime Kuma monitors, down first. Connecting it needs a signed-in browser', {
      returns: { type: 'object', description: 'url, checkedAt, error, and monitors: name, status (up, down, pending, maintenance), responseMs, uptimeDay, uptimeMonth, certDays' },
    }),
  },
  '/homelab/komodo': {
    get: op('State of your Komodo servers, stacks and deployments, and its open alerts. Connecting it needs a signed-in browser', {
      returns: { type: 'object', description: 'url, checkedAt, error, items: kind (server, stack, deployment), name, state, health (ok, bad, warn, off), updateAvailable; and alerts: level (warning, critical), title, name, since' },
    }),
  },
  '/security/report': {
    post: op('Replace the IT & security report (admin account). Send the full report each time; unknown fields are refused. Reading it needs a signed-in browser, not a token', {
      body: ref('SecurityReport'),
      returns: { type: 'object', properties: { receivedAt: { type: 'integer' } } },
      status: 201,
    }),
  },
  '/feeds': {
    get: op('RSS feeds (kind=rss) or followed changelogs (kind=changelog), with unread counts', { params: [{ name: 'kind', in: 'query', schema: { enum: ['rss', 'changelog'] } }] }),
    post: op('Follow a feed. For changelogs, url may be a GitHub owner/repo', { body: obj({ kind: { enum: ['rss', 'changelog'] }, url: { type: 'string' } }, ['kind', 'url']), status: 201 }),
  },
  '/feeds/{id}': { delete: op('Unfollow a feed and drop its items', { params: [idParam()], returns: ok }) },
  '/feeds/refresh': { post: op('Fetch your feeds now', { params: [{ name: 'kind', in: 'query', schema: { enum: ['rss', 'changelog'] } }] }) },
  '/feed-items': {
    get: op('Feed items, newest first', {
      params: [
        { name: 'kind', in: 'query', schema: { enum: ['rss', 'changelog'] } },
        { name: 'feedId', in: 'query', schema: { type: 'string' } },
        { name: 'unread', in: 'query', schema: { type: 'boolean' } },
        { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 300 } },
      ],
    }),
  },
  '/feed-items/read': {
    post: op('Mark items read or unread: by ids, by feedId, or everything of a kind', { body: obj({ ids: { type: 'array', items: { type: 'string' } }, feedId: { type: 'string' }, kind: { enum: ['rss', 'changelog'] }, read: { type: 'boolean' } }), returns: ok }),
  },
  '/costs': {
    get: op('API cost sources with month-to-date spend and remaining credit in USD (keys are never returned)'),
    post: op('Add a provider (anthropic, openai, openrouter with a key) or a manual entry', { body: { type: 'object' }, status: 201 }),
  },
  '/costs/{id}': {
    patch: op('Update a manual entry (balance, monthSpend, note), rename, or replace a provider key', { params: [idParam()], body: { type: 'object' } }),
    delete: op('Remove a cost source', { params: [idParam()], returns: ok }),
  },
  '/costs/refresh': { post: op('Re-read all providers now') },
  '/vault/connections': {
    get: op('Infisical projects you connected (credentials are never returned)'),
    post: op('Connect an Infisical project with a machine identity', { body: { type: 'object' }, status: 201 }),
  },
  '/vault/connections/{id}': { delete: op('Disconnect an Infisical project', { params: [idParam()], returns: ok }) },
  '/vault/connections/{id}/secrets': {
    get: op('Secret names, paths, versions and change dates for one environment. Values are never included', {
      params: [idParam(), { name: 'environment', in: 'query', required: true, schema: { type: 'string' } }],
    }),
  },
};

const s = { type: 'string' };
const n = { type: 'integer' };
const b = { type: 'boolean' };
const role = { enum: ['owner', 'editor', 'viewer'] };
const todoProps = {
  title: s,
  priority: { type: 'integer', minimum: 1, maximum: 3, description: '1 = highest' },
  dueDate: { type: ['string', 'null'], format: 'date' },
  footnotes: { type: 'string', description: 'Free-form notes, one footnote per line' },
};
const userRef = { id: s, username: s, displayName: s };
const noteInput = {
  title: s,
  topic: { ...s, description: 'Default "General"' },
  body: { ...s, description: 'Optional details in markdown' },
  priority: { enum: [1, 2, 3, 4, 'retired'], description: '1 = on the Overview (default), 4 = lowest, retired = kept but out of the way' },
};
const padSummary = {
  id: s, title: s, excerpt: s, updatedAt: n, createdAt: n, owner: ref('UserRef'), role,
  members: { type: 'array', items: obj({ ...userRef, role: { enum: ['viewer', 'editor'] } }) },
};

export const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Helm dashboard API',
    version: '0.1.0',
    description:
      'Create a personal access token under Settings → API tokens and send it as `Authorization: Bearer helm_pat_…`. ' +
      'A token acts as the user who created it and sees exactly what they see. Read-only tokens can only use GET. ' +
      'Timestamps are Unix milliseconds. An MCP endpoint with the same capabilities is available at POST /api/mcp.',
  },
  servers: [{ url: '/api' }],
  security: [{ bearer: [] }],
  paths,
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
    schemas: {
      UserRef: obj(userRef),
      LabLink: obj({ id: s, ...linkFields }),
      LabLinkInput: obj(linkFields, ['name', 'url']),
      SecurityReport: {
        ...obj(
          {
            schemaVersion: { const: 1 },
            generatedAt: { type: 'integer', description: 'Unix milliseconds, as are all times here' },
            source: { type: 'string', description: 'A generic label such as "PC", never a hostname' },
            overall: { enum: ['ok', 'attention', 'urgent', 'unknown'] },
            items: {
              type: 'array',
              items: obj(
                { id: s, severity: { enum: ['info', 'attention', 'urgent'] }, title: s, since: { type: 'integer' }, action: { type: ['string', 'null'] } },
                ['id', 'severity', 'title', 'since', 'action'],
              ),
            },
            protections: {
              type: 'array',
              items: obj({ name: s, state: { enum: ['running', 'stopped', 'unknown'] }, confirmedAt: { type: ['integer', 'null'] } }, ['name', 'state', 'confirmedAt']),
            },
            jobs: {
              type: 'array',
              items: obj(
                { name: s, result: { enum: ['ok', 'failed', 'unknown'] }, lastRun: { type: ['integer', 'null'] }, nextRun: { type: ['integer', 'null'] } },
                ['name', 'result', 'lastRun', 'nextRun'],
              ),
            },
            counts: {
              ...obj(
                { scannerOpen: { type: 'integer' }, scannerUntriaged: { type: 'integer' }, scannerOpenWeekAgo: { type: ['integer', 'null'] } },
                ['scannerOpen', 'scannerUntriaged', 'scannerOpenWeekAgo'],
              ),
              type: ['object', 'null'],
            },
          },
          ['schemaVersion', 'generatedAt', 'source', 'overall', 'items', 'protections', 'jobs', 'counts'],
        ),
        additionalProperties: false,
      },
      Me: obj({ ...userRef, role: { enum: ['admin', 'user'] }, settings: { type: 'object' } }),
      Project: obj({
        id: s, name: s, color: s, archived: b, createdAt: n, owner: ref('UserRef'), role,
        members: { type: 'array', items: obj({ ...userRef, role: { enum: ['viewer', 'editor'] } }) },
        openCount: n, totalCount: n,
      }),
      ProjectInput: obj({ name: s, color: s }, ['name']),
      ProjectPatch: obj({ name: s, color: s, archived: b }),
      Todo: obj({ id: s, projectId: s, ...todoProps, done: b, doneAt: { type: ['integer', 'null'] }, createdAt: n, updatedAt: n }),
      TodoInput: obj(todoProps, ['title']),
      TodoPatch: obj({ ...todoProps, done: b, projectId: s }),
      PadSummary: obj(padSummary),
      Pad: obj({ ...padSummary, content: s }),
      PadInput: obj({ title: s, content: s }),
      PadPatch: obj({ title: s, content: s, append: { type: 'string', description: 'Appended on a new line' } }),
      Note: obj({ id: s, ...noteInput, created: { type: ['string', 'null'], format: 'date' }, history: { type: 'array', items: obj({ priority: { enum: [1, 2, 3, 4, 'retired'] }, date: { ...s, format: 'date' } }) } }),
      NoteInput: obj(noteInput, ['title']),
      NotePatch: obj(noteInput),
      NotesDoc: obj({ text: s, version: n }, ['text', 'version']),
    },
  },
};
