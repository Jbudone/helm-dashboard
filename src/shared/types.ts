// Types shared by the server and the web client.

export type Role = 'admin' | 'user';
export type Scope = 'read' | 'write';
export type MemberRole = 'viewer' | 'editor';
export type AccessRole = 'owner' | MemberRole;

export type ThemeId = 'instrument' | 'terminal' | 'editorial' | 'bento';
export type WidgetSize = 'full' | 'half';

export interface OverviewItem {
  id: string; // widget id, "<app>.<widget>"
  size: WidgetSize;
  hidden: boolean;
}

export interface UserSettings {
  theme: ThemeId;
  accent: string | null; // null = the theme's default accent
  apps: string[] | null; // enabled app ids, in menu order; null = all
  overview: OverviewItem[] | null; // null = default layout
  lab: { quiet: string[]; open: boolean }; // homelab services put aside (LabService.key), and whether that list is open
}

export interface Me {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  settings: UserSettings;
}

export interface UserRef {
  id: string;
  username: string;
  displayName: string;
}

export interface Member extends UserRef {
  role: MemberRole;
}

export interface Project {
  id: string;
  name: string;
  color: string;
  archived: boolean;
  createdAt: number;
  owner: UserRef;
  role: AccessRole; // the caller's access
  members: Member[];
  openCount: number;
  totalCount: number;
}

export interface Todo {
  id: string;
  projectId: string;
  title: string;
  priority: 1 | 2 | 3;
  dueDate: string | null; // YYYY-MM-DD
  footnotes: string;
  done: boolean;
  doneAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface PadSummary {
  id: string;
  title: string;
  excerpt: string;
  updatedAt: number;
  createdAt: number;
  owner: UserRef;
  role: AccessRole;
  members: Member[];
}

export interface Pad extends PadSummary {
  content: string;
}

export interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  scope: Scope;
  lastUsedAt: number | null;
  createdAt: number;
}

export interface Invite {
  code: string;
  expiresAt: number;
  createdAt: number;
  usedBy: UserRef | null;
}

// ---- Code burn ---------------------------------------------------------------

export type BurnPeriodKey = 'today' | 'week' | '30days' | 'month';

export interface BurnTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface BurnPeriod {
  cost: number;
  calls: number;
  sessions: number;
  tokens: BurnTokens;
  daily: { date: string; cost: number; calls: number }[];
  models: { name: string; cost: number; calls: number; tokens: number }[];
  projects: { name: string; cost: number; calls: number }[];
}

export interface BurnDevice {
  id: string;
  name: string;
  generatedAt: number;
  receivedAt: number;
  codeburnVersion: string | null;
  /** The machine's own calendar date when it last pushed (YYYY-MM-DD). */
  localDate: string;
}

export interface BurnSummary {
  currency: string;
  /** True when machines report in different currencies; totals then mix them. */
  mixedCurrency: boolean;
  devices: BurnDevice[];
  /** Totals across all of the user's machines. `today` only counts machines that pushed today. */
  periods: Record<BurnPeriodKey, BurnPeriod>;
  budget: { daily: number | null; weekly: number | null; monthly: number | null } | null;
}

// ---- IT & security ------------------------------------------------------------

export type SecurityStatus = 'ok' | 'attention' | 'urgent' | 'unknown';

export interface SecurityItem {
  id: string;
  severity: 'info' | 'attention' | 'urgent';
  title: string;
  since: number;
  /** What to do about it. */
  action: string | null;
}

export interface SecurityProtection {
  name: string;
  state: 'running' | 'stopped' | 'unknown';
  /** When something last checked that it was running. */
  confirmedAt: number | null;
}

export interface SecurityJob {
  name: string;
  result: 'ok' | 'failed' | 'unknown';
  lastRun: number | null;
  nextRun: number | null;
}

export interface SecurityReport {
  schemaVersion: 1;
  generatedAt: number;
  receivedAt: number;
  /** A generic label such as "PC", never a hostname. */
  source: string;
  overall: SecurityStatus;
  items: SecurityItem[];
  protections: SecurityProtection[];
  jobs: SecurityJob[];
  counts: { scannerOpen: number; scannerUntriaged: number; scannerOpenWeekAgo: number | null } | null;
}

// ---- Homelab -----------------------------------------------------------------

export interface LabLink {
  id: string;
  name: string;
  url: string;
  /** Heading it is listed under; empty for none. */
  group: string;
  /** Pinned links also appear on the Overview. */
  pinned: boolean;
}

export type MonitorStatus = 'up' | 'down' | 'pending' | 'maintenance';

export interface UptimeMonitor {
  name: string;
  status: MonitorStatus;
  responseMs: number | null;
  /** 0 to 1. Uptime Kuma reports these from version 2. */
  uptimeDay: number | null;
  uptimeMonth: number | null;
  certDays: number | null;
  /** The host it checks, only when the homelab report already lists that host. */
  site: string | null;
}

export interface UptimeSummary {
  /** Where Uptime Kuma is, or null when not connected. */
  url: string | null;
  /** Down first. Empty when the last check failed, so nothing old passes for current. */
  monitors: UptimeMonitor[];
  checkedAt: number | null;
  error: string | null;
}

/** bad needs attention; warn is changing or unclear; off is stopped on purpose, or disabled. */
export type KomodoHealth = 'ok' | 'bad' | 'warn' | 'off';

export interface KomodoItem {
  kind: 'server' | 'stack' | 'deployment';
  name: string;
  /** Komodo's own word for it, such as "running" or "not deployed". */
  state: string;
  health: KomodoHealth;
  updateAvailable: boolean;
}

export interface KomodoAlert {
  level: 'warning' | 'critical';
  title: string;
  /** What it is about, when Komodo says. */
  name: string | null;
  since: number;
}

export interface KomodoSummary {
  /** Where Komodo is, or null when not connected. */
  url: string | null;
  /** Servers, stacks, then deployments, each with trouble first. Empty when the last check failed. */
  items: KomodoItem[];
  alerts: KomodoAlert[];
  checkedAt: number | null;
  error: string | null;
}

/** Where a service runs from and how it is doing. All times are in ms, sizes in bytes, percentages 0 to 100. */
export interface LabContainer {
  name: string;
  /** Its compose project and service, when it has them. */
  stack: string | null;
  service: string | null;
  state: string;
  health: 'healthy' | 'unhealthy' | 'starting' | null;
  exitCode: number | null;
  restarts: number;
  startedAt: number | null;
  /** When the container was created, which is what a deploy does. */
  deployedAt: number;
  commit: string | null;
  commitUrl: string | null;
  version: string | null;
  /** Only when it records neither a commit nor a version. */
  builtAt: number | null;
  /** Share of the whole machine. */
  cpu: number | null;
  memory: number | null;
  /** Stopped, and listed as fine to be stopped. */
  parked: boolean;
  /** A one-off that ended well. */
  finished: boolean;
}

export interface LabProcess {
  name: string;
  user: string;
  count: number;
  cpu: number | null;
  memory: number;
}

export interface LabPoint {
  t: number;
  cpu: number | null;
  memory: number | null;
  /** Percent used, in the order of `history.mounts`. */
  disks: (number | null)[];
}

/** What deploy/homelab-report.py writes every minute. */
export interface LabReport {
  schemaVersion: 1;
  generatedAt: number;
  bootAt: number;
  cpu: { cores: number; percent: number | null; avg30: number | null; load: number[]; tempC: number | null };
  memory: { total: number; available: number; swapTotal: number; swapFree: number };
  disks: { mount: string; total: number; used: number; free: number }[];
  dockerReclaimable: number | null;
  gpus: { index: number; name: string; percent: number | null; memUsed: number; memTotal: number; tempC: number | null; use?: string | null }[]; // use: who has it, when services take turns
  processes: { cpu: LabProcess[]; memory: LabProcess[] };
  containers: LabContainer[];
  /** Services that don't run in Docker. */
  outside: { name: string; up: boolean; parked: boolean }[];
  /** `service` is the name of a container or of a service outside Docker. */
  links: { service: string; label: string; url: string }[];
  failedUnits: string[];
  backup: { lastSuccess: number | null; watchedSince: number } | null;
  history: { mounts: string[]; day: LabPoint[]; month: LabPoint[] };
  /** Sources the reporter could not read. */
  missing: ('docker' | 'systemd' | 'gpu' | 'caddy')[];
}

export interface LabProblem {
  level: 'bad' | 'warn';
  text: string;
  /** The container or outside service it is about. */
  on: string | null;
}

export interface LabReportAnswer {
  configured: boolean;
  report: LabReport | null;
  /** Too old to say how things are now. */
  stale: boolean;
  problems: LabProblem[];
  error: string | null;
}

// ---- Feeds & changelogs ---------------------------------------------------------

export type FeedKind = 'rss' | 'changelog';

export interface Feed {
  id: string;
  kind: FeedKind;
  url: string;
  title: string;
  siteUrl: string | null;
  lastFetchedAt: number | null;
  lastError: string | null;
  unread: number;
}

export interface FeedItem {
  id: string;
  feedId: string;
  feedTitle: string;
  title: string;
  url: string | null;
  summary: string;
  publishedAt: number;
  read: boolean;
}

// ---- API costs ------------------------------------------------------------------

export type CostKind = 'anthropic' | 'openai' | 'openrouter' | 'manual';

export interface CostSource {
  id: string;
  kind: CostKind;
  name: string;
  note: string;
  /** Month-to-date spend in USD, when the provider reports it. */
  monthSpend: number | null;
  /** Remaining credit in USD, when the provider reports it. */
  balance: number | null;
  fetchedAt: number | null;
  error: string | null;
}

// ---- Secrets vault --------------------------------------------------------------

export interface VaultConnection {
  id: string;
  name: string;
  siteUrl: string;
  projectId: string;
  environments: string[];
  maxAgeDays: number;
}

/** Deliberately has no value field: Helm asks Infisical for names and dates only. */
export interface VaultSecret {
  key: string;
  path: string;
  version: number | null;
  createdAt: number | null;
  updatedAt: number | null;
}

// ---- Terminal -------------------------------------------------------------------

export interface SshKey {
  id: string;
  label: string;
  credentialId: string;
  rpId: string;
  createdAt: number;
  /** The line to add to ~/.ssh/authorized_keys on the server. */
  authorizedKey: string;
}

export interface SshHost {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  hostKeyPinned: boolean;
  lastConnectedAt: number | null;
}

export interface TerminalInfo {
  /** False when this account may not use the terminal (HELM_TERMINAL). */
  allowed: boolean;
  /** The server's own `ssh` client; passkey logins need 10.3 or newer. */
  client: { version: string | null; ok: boolean };
  keys: SshKey[];
  hosts: SshHost[];
}

/** Browser -> server, as JSON text frames. Keystrokes travel as binary frames. */
export type TerminalClientMessage =
  | { t: 'start'; hostId: string; cols: number; rows: number }
  | { t: 'resize'; cols: number; rows: number }
  | { t: 'signed'; id: number; authenticatorData: string; clientDataJSON: string; signature: string }
  | { t: 'sign-failed'; id: number; message: string };

/** Server -> browser, as JSON text frames. Terminal output travels as binary frames. */
export type TerminalServerMessage =
  | { t: 'sign'; id: number; challenge: string; credentialId: string; rpId: string }
  | { t: 'exit'; code: number | null }
  | { t: 'error'; message: string };

// ---- Notes ----------------------------------------------------------------------

/** 1 = always on the Overview, 4 = lowest. Retired notes are kept but out of the way. */
export type Priority = 1 | 2 | 3 | 4 | 'retired';

/** One note, as read from the user's notes text (format: src/shared/notes.ts). */
export interface Note {
  /** Derived from topic + title, so it changes when either does. */
  id: string;
  topic: string;
  priority: Priority;
  title: string;
  /** Optional longer description, in markdown. */
  body: string;
  /** YYYY-MM-DD */
  created: string | null;
  /** Every priority the note has had, oldest first. */
  history: { priority: Priority; date: string }[];
}

/** All of a user's notes. `version` goes up with every save. */
export interface NotesDoc {
  text: string;
  version: number;
}
