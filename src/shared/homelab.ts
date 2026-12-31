import type { KomodoAlert, KomodoItem, LabContainer, LabProblem, LabReport, UptimeMonitor } from './types';

/** Rounds down, so anything short of perfect never reads as 100%. The inner round removes float noise (0.57 * 10,000 is 5699.99…). */
export const percent = (ratio: number) => `${(Math.floor(Math.round(ratio * 1e8) / 1e4) / 100).toFixed(ratio === 1 ? 0 : 2)}%`;

// ---- what is worth a look ------------------------------------------------------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Reports arrive every minute. After this long, one no longer says how things are. */
export const STALE_AFTER = 5 * MINUTE;
export const CERT_SOON = 14;

/** A report from the future is as untrustworthy as an old one: it would look fresh for too long. */
export const isStale = (r: LabReport, now: number) => Math.abs(now - r.generatedAt) > STALE_AFTER;

export const diskName = (mount: string) => (mount === '/' ? 'System disk' : mount);
export const diskPercent = (d: { used: number; free: number }) => (d.used + d.free > 0 ? (d.used / (d.used + d.free)) * 100 : 0);

/** Days until a disk is full, from a straight line through its last 14 daily points. Null when it isn't filling up. */
export function daysUntilFull(r: LabReport, mount: string): number | null {
  const at = r.history.mounts.indexOf(mount);
  const disk = r.disks.find((d) => d.mount === mount);
  const points = r.history.month.slice(-14).flatMap((p) => (at >= 0 && p.disks[at] != null ? [{ x: p.t / DAY, y: p.disks[at]! }] : []));
  if (!disk || points.length < 5) return null;
  const mean = (f: (p: { x: number; y: number }) => number) => points.reduce((s, p) => s + f(p), 0) / points.length;
  const mx = mean((p) => p.x);
  const my = mean((p) => p.y);
  const slope = mean((p) => (p.x - mx) * (p.y - my)) / mean((p) => (p.x - mx) ** 2);
  return slope > 0.01 ? Math.max(0, (100 - diskPercent(disk)) / slope) : null;
}

export function duration(days: number): string {
  if (days < 1) return 'less than a day';
  if (days < 60) return `${Math.round(days)} ${Math.round(days) === 1 ? 'day' : 'days'}`;
  return days < 730 ? `${Math.round(days / 30)} months` : 'over 2 years';
}

const MISSING: Record<LabReport['missing'][number], LabProblem> = {
  docker: { level: 'bad', text: 'The reporter cannot read Docker, so containers are not shown', on: null },
  systemd: { level: 'warn', text: 'The reporter cannot read system services', on: null },
  gpu: { level: 'warn', text: 'The reporter cannot read the GPUs', on: null },
  caddy: { level: 'warn', text: 'The reporter cannot read the Caddy files, so web addresses are missing', on: null },
};

function containerProblem(c: LabContainer, now: number): LabProblem | null {
  const say = (level: LabProblem['level'], what: string): LabProblem => ({ level, text: `${c.name} ${what}`, on: c.name });
  if (c.parked || c.finished) return null;
  if (c.state === 'restarting') return say('bad', 'keeps restarting');
  if (c.state !== 'running') return say('bad', `is ${c.state === 'exited' ? 'stopped' : c.state}${c.exitCode ? ` (exit code ${c.exitCode})` : ''}`);
  if (c.health === 'unhealthy') return say('bad', 'is unhealthy');
  const up = c.startedAt === null ? null : now - c.startedAt;
  if (up !== null && c.health === 'starting' && up > 10 * MINUTE) return say('warn', 'has been starting for over 10 minutes');
  if (up !== null && c.restarts > 0 && up < HOUR) return say('warn', 'crashed and restarted in the last hour');
  return null;
}

export const redFirst = (list: LabProblem[]) => [...list.filter((p) => p.level === 'bad'), ...list.filter((p) => p.level === 'warn')];

/** Everything in a report that needs a look, red first. */
export function reportProblems(r: LabReport, now: number): LabProblem[] {
  const out: LabProblem[] = r.missing.map((m) => MISSING[m]);
  const add = (level: LabProblem['level'] | null | false, text: string, on: string | null = null) => level && out.push({ level, text, on });
  /** Red from one limit, amber from the other. */
  const over = (value: number, warn: number, bad: number) => (value >= bad ? 'bad' : value >= warn && 'warn');

  for (const d of r.disks) {
    const used = diskPercent(d);
    const days = daysUntilFull(r, d.mount);
    const byTrend = days === null ? false : days <= 7 ? 'bad' : days <= 30 && 'warn';
    const bySize = over(used, 75, 90);
    add(bySize === 'bad' || byTrend === 'bad' ? 'bad' : bySize || byTrend, `${diskName(d.mount)} is ${Math.round(used)}% full${byTrend ? `, and full in about ${duration(days!)} at this rate` : ''}`);
  }
  const free = r.memory.total > 0 ? (r.memory.available / r.memory.total) * 100 : 100;
  add(free < 5 ? 'bad' : free < 15 && 'warn', `Only ${Math.floor(free)}% of memory is available`);
  add((r.cpu.avg30 ?? 0) >= 90 && 'warn', `CPU has been at ${Math.round(r.cpu.avg30 ?? 0)}% for half an hour`);
  for (const g of r.gpus) add(over(g.tempC ?? 0, 85, 90), `GPU ${g.index} is at ${Math.round(g.tempC ?? 0)} °C`);
  for (const c of r.containers) {
    const p = containerProblem(c, now);
    if (p) out.push(p);
  }
  for (const s of r.outside) add(!s.up && !s.parked && 'bad', `${s.name} is not running`, s.name);
  for (const unit of r.failedUnits) add('bad', `System service ${unit} has failed`);
  if (r.backup) {
    const age = now - (r.backup.lastSuccess ?? r.backup.watchedSince);
    add(age > 50 * HOUR ? 'bad' : age > 26 * HOUR && 'warn', `${r.backup.lastSuccess === null ? 'No successful backup seen for' : 'Last successful backup was'} ${Math.floor(age / HOUR)} hours${r.backup.lastSuccess === null ? '' : ' ago'}`);
  }
  return redFirst(out);
}

/** What Uptime Kuma adds about one monitor. */
export function monitorProblems(m: UptimeMonitor): LabProblem[] {
  const out: LabProblem[] = [];
  if (m.status === 'down') out.push({ level: 'bad', text: `Uptime Kuma: ${m.name} is down`, on: null });
  if (m.status === 'pending') out.push({ level: 'warn', text: `Uptime Kuma: ${m.name} is not answering, checking again`, on: null });
  if (m.certDays !== null && m.certDays <= CERT_SOON) {
    const gone = m.certDays <= 0;
    out.push({ level: gone ? 'bad' : 'warn', text: gone ? `${m.name}: certificate expired` : `${m.name}: certificate has ${Math.floor(m.certDays)} days left`, on: null });
  }
  return out;
}

/** What Komodo adds: open alerts and servers in trouble, plus stacks when there is no report to show their containers. */
export function komodoProblems(items: KomodoItem[], alerts: KomodoAlert[], hasReport: boolean): LabProblem[] {
  return [
    ...alerts.map((a): LabProblem => ({ level: a.level === 'critical' ? 'bad' : 'warn', text: `Komodo: ${a.title}${a.name ? `, ${a.name}` : ''}`, on: null })),
    ...items
      .filter((i) => (i.kind === 'server' || !hasReport) && (i.health === 'bad' || i.health === 'warn'))
      .map((i): LabProblem => ({ level: i.health === 'bad' ? 'bad' : 'warn', text: `Komodo: ${i.kind} ${i.name} is ${i.state}`, on: null })),
  ];
}

// ---- one row per service -------------------------------------------------------

export interface LabService {
  /** Tells services apart, and stays the same across deploys. */
  key: string;
  name: string;
  status: 'bad' | 'warn' | 'ok' | 'off';
  /** Null for a service outside Docker. */
  main: LabContainer | null;
  supporting: LabContainer[];
  links: LabReport['links'];
  problems: LabProblem[];
  monitors: UptimeMonitor[];
  updateAvailable: boolean;
}

const RANK = { bad: 0, warn: 1, ok: 2, off: 3 };
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const short = (c: LabContainer) => c.service ?? c.name;

export function labServices(r: LabReport, monitors: UptimeMonitor[], komodo: KomodoItem[], now: number): { services: LabService[]; unmatched: UptimeMonitor[] } {
  const linked = new Set(r.links.map((l) => l.service));
  const stacks = new Map<string, LabContainer[]>();
  for (const c of r.containers) {
    const key = c.stack ?? `\0${c.name}`; // a container without a stack stands alone
    stacks.set(key, [...(stacks.get(key) ?? []), c]);
  }

  const groups: { name: string; main: LabContainer | null; supporting: LabContainer[]; off: boolean }[] = [];
  for (const members of stacks.values()) {
    const mains = members.filter((c) => linked.has(c.name));
    const rows = (mains.length ? mains : members.slice(0, 1)).map((main) => ({
      name: mains.length > 1 || !main.stack ? short(main) : main.stack,
      main,
      supporting: [] as LabContainer[],
      off: main.parked || main.finished,
    }));
    for (const c of members) {
      if (rows.some((row) => row.main === c)) continue;
      const owner = rows.filter((row) => short(c).startsWith(short(row.main))).sort((a, b) => short(b.main).length - short(a.main).length)[0];
      (owner ?? rows[0]!).supporting.push(c);
    }
    groups.push(...rows);
  }
  for (const s of r.outside) groups.push({ name: s.name, main: null, supporting: [], off: !s.up && s.parked });

  const problems = reportProblems(r, now).filter((p) => p.on !== null);
  const updates = new Set(komodo.filter((i) => i.kind === 'stack' && i.updateAvailable).map((i) => i.name));
  const rows = groups.map(({ name, main, supporting, off }) => {
    const members = [main, ...supporting].filter((c) => c !== null);
    const names = main ? members.map((c) => c.name) : [name];
    const links = r.links.filter((l) => names.includes(l.service));
    return {
      row: {
        key: main?.name ?? `outside ${name}`,
        name, main, supporting, links, off,
        problems: problems.filter((p) => names.includes(p.on!)),
        monitors: [] as UptimeMonitor[],
        updateAvailable: main?.stack ? updates.has(main.stack) : false,
      },
      sites: new Set([...links.map((l) => new URL(l.url).hostname), ...members.flatMap((c) => [c.name, short(c)])].map((s) => s.toLowerCase())),
      known: new Set([name, ...names, ...links.map((l) => new URL(l.url).hostname.split('.')[0]!)].map(plain)),
    };
  });

  const unmatched: UptimeMonitor[] = [];
  for (const m of monitors) {
    const found = rows.find((x) => m.site !== null && x.sites.has(m.site)) ?? rows.find((x) => x.known.has(plain(m.name)));
    if (found) found.row.monitors.push(m);
    else unmatched.push(m);
  }

  const services = rows.map(({ row: { off, ...row } }): LabService => {
    const all = redFirst([...row.problems, ...row.monitors.flatMap(monitorProblems)]);
    return { ...row, problems: all, status: all[0]?.level ?? (off ? 'off' : 'ok') };
  });
  return { services: services.sort((a, b) => RANK[a.status] - RANK[b.status] || a.name.localeCompare(b.name)), unmatched };
}

/** The services shown first, and the ones a user has put aside. */
export function splitServices(services: LabService[], aside: string[]): { main: LabService[]; quiet: LabService[] } {
  const isAside = new Set(aside);
  return { main: services.filter((s) => !isAside.has(s.key)), quiet: services.filter((s) => isAside.has(s.key)) };
}
