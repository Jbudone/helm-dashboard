import { sqliteTable, text, integer, real, primaryKey, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

const now = () => Date.now();

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['admin', 'user'] }).notNull().default('user'),
  settings: text('settings').notNull().default('{}'),
  createdAt: integer('created_at').notNull().$defaultFn(now),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(), // sha256 of the cookie token
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const invites = sqliteTable('invites', {
  code: text('code').primaryKey(),
  createdBy: text('created_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  usedBy: text('used_by').references(() => users.id, { onDelete: 'set null' }),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull().$defaultFn(now),
});

export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    prefix: text('prefix').notNull(),
    scope: text('scope', { enum: ['read', 'write'] }).notNull().default('write'),
    lastUsedAt: integer('last_used_at'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('api_tokens_user_idx').on(t.userId)],
);

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull().default('#4fd6ee'),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('projects_owner_idx').on(t.ownerId)],
);

export const projectMembers = sqliteTable(
  'project_members',
  {
    projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['viewer', 'editor'] }).notNull().default('editor'),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] }), index('project_members_user_idx').on(t.userId)],
);

export const todos = sqliteTable(
  'todos',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    priority: integer('priority').notNull().default(3), // 1 (highest) .. 3
    dueDate: text('due_date'), // YYYY-MM-DD
    footnotes: text('footnotes').notNull().default(''),
    done: integer('done', { mode: 'boolean' }).notNull().default(false),
    doneAt: integer('done_at'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull().$defaultFn(now),
    updatedAt: integer('updated_at').notNull().$defaultFn(now),
  },
  (t) => [index('todos_project_idx').on(t.projectId)],
);

export const pads = sqliteTable(
  'pads',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    content: text('content').notNull().default(''),
    createdAt: integer('created_at').notNull().$defaultFn(now),
    updatedAt: integer('updated_at').notNull().$defaultFn(now),
  },
  (t) => [index('pads_owner_idx').on(t.ownerId)],
);

export const padMembers = sqliteTable(
  'pad_members',
  {
    padId: text('pad_id').notNull().references(() => pads.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['viewer', 'editor'] }).notNull().default('editor'),
  },
  (t) => [primaryKey({ columns: [t.padId, t.userId] }), index('pad_members_user_idx').on(t.userId)],
);

/** All of a user's notes as one text (format: src/shared/notes.ts). Private to its user. */
export const noteDocs = sqliteTable('note_docs', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: integer('updated_at').notNull().$defaultFn(now),
});

/** Notes from before noteDocs. Only read, once per user, to write their first text. */
export const notes = sqliteTable(
  'notes',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    topic: text('topic').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    level: integer('level').notNull().default(0),
    nextReviewAt: integer('next_review_at').notNull(),
    lastReviewedAt: integer('last_reviewed_at'),
    retiredAt: integer('retired_at'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
    updatedAt: integer('updated_at').notNull().$defaultFn(now),
  },
  (t) => [index('notes_user_idx').on(t.userId)],
);

/** Latest CodeBurn snapshot pushed by one machine of one user. */
export const codeburnDevices = sqliteTable(
  'codeburn_devices',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    payload: text('payload').notNull(), // validated BurnPush JSON
    generatedAt: integer('generated_at').notNull(),
    receivedAt: integer('received_at').notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex('codeburn_devices_user_name_idx').on(t.userId, t.name)],
);

/** An RSS/Atom subscription. `kind` separates the Feeds reader from the Changelogs timeline. */
export const feeds = sqliteTable(
  'feeds',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['rss', 'changelog'] }).notNull(),
    url: text('url').notNull(),
    title: text('title').notNull().default(''),
    siteUrl: text('site_url'),
    lastFetchedAt: integer('last_fetched_at'),
    lastError: text('last_error'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex('feeds_user_kind_url_idx').on(t.userId, t.kind, t.url)],
);

export const feedItems = sqliteTable(
  'feed_items',
  {
    id: text('id').primaryKey(),
    feedId: text('feed_id').notNull().references(() => feeds.id, { onDelete: 'cascade' }),
    guid: text('guid').notNull(),
    title: text('title').notNull(),
    url: text('url'),
    summary: text('summary').notNull().default(''),
    publishedAt: integer('published_at').notNull(),
    read: integer('read', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [uniqueIndex('feed_items_feed_guid_idx').on(t.feedId, t.guid), index('feed_items_published_idx').on(t.publishedAt)],
);

/** One provider account (or hand-maintained entry) on the API costs page. Keys are sealed at rest. */
export const costSources = sqliteTable(
  'cost_sources',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['anthropic', 'openai', 'openrouter', 'manual'] }).notNull(),
    name: text('name').notNull(),
    secret: text('secret'),
    note: text('note').notNull().default(''),
    monthSpend: real('month_spend'),
    balance: real('balance'),
    fetchedAt: integer('fetched_at'),
    error: text('error'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('cost_sources_user_idx').on(t.userId)],
);

/** A user's link to one Infisical project. Only names and dates are ever read through it. */
export const vaultConnections = sqliteTable(
  'vault_connections',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    siteUrl: text('site_url').notNull(),
    clientId: text('client_id').notNull(),
    clientSecret: text('client_secret').notNull(), // sealed
    projectId: text('project_id').notNull(),
    environments: text('environments').notNull(), // comma-separated slugs
    maxAgeDays: integer('max_age_days').notNull().default(90),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('vault_connections_user_idx').on(t.userId)],
);

/** The latest IT & security report pushed by an admin's PC. Statuses and counts only. */
export const securityReports = sqliteTable('security_reports', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  payload: text('payload').notNull(), // validated report JSON
  generatedAt: integer('generated_at').notNull(),
  receivedAt: integer('received_at').notNull(),
});

/** A shortcut to something the user runs, shown on their Homelab page. */
export const labLinks = sqliteTable(
  'lab_links',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    url: text('url').notNull(),
    group: text('group_name').notNull().default(''),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('lab_links_user_idx').on(t.userId)],
);

/** A user's Uptime Kuma. Its API key can only read metrics. */
export const uptimeConnections = sqliteTable('uptime_connections', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  apiKey: text('api_key').notNull(), // sealed
  createdAt: integer('created_at').notNull().$defaultFn(now),
});

/** A user's Komodo. Helm only sends read requests, but the key can do whatever its Komodo user may. */
export const komodoConnections = sqliteTable('komodo_connections', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  apiKey: text('api_key').notNull(), // sealed
  apiSecret: text('api_secret').notNull(), // sealed
  createdAt: integer('created_at').notNull().$defaultFn(now),
});

/** A passkey registered for SSH. Only its public half is here; the private key never leaves the user's authenticator. */
export const sshKeys = sqliteTable(
  'ssh_keys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    credentialId: text('credential_id').notNull(), // base64url
    publicKey: text('public_key').notNull(), // base64 of the uncompressed P-256 point
    rpId: text('rp_id').notNull(),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('ssh_keys_user_idx').on(t.userId)],
);

export const sshHosts = sqliteTable(
  'ssh_hosts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    host: text('host').notNull(),
    port: integer('port').notNull().default(22),
    username: text('username').notNull(),
    knownHosts: text('known_hosts'), // host key pinned on first connect
    lastConnectedAt: integer('last_connected_at'),
    createdAt: integer('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('ssh_hosts_user_idx').on(t.userId)],
);
