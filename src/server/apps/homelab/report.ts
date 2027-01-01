// Reads the file that deploy/homelab-report.py writes on the server Helm runs on.
import { readFile, stat } from 'node:fs/promises';
import { z } from 'zod';
import { isStale, reportProblems } from '../../../shared/homelab';
import type { LabReport, LabReportAnswer } from '../../../shared/types';
import { type Actor, HttpError } from '../../lib/core';

const MAX_SIZE = 1024 * 1024;
const text = (max = 100) => z.string().min(1).max(max);
const time = z.number().int().nonnegative();
const size = z.number().nonnegative();
const percent = z.number().min(0).max(100).nullable();
const webAddress = z
  .string()
  .max(500)
  .refine((s) => URL.canParse(s) && /^https?:$/.test(new URL(s).protocol) && !new URL(s).username && !new URL(s).password, 'Not a plain web address');

const process_ = z.strictObject({ name: z.string().max(100), user: text(), count: z.number().int().positive(), cpu: percent, memory: size });
const points = z.array(z.strictObject({ t: time, cpu: percent, memory: percent, disks: z.array(percent).max(100) })).max(200);

/** Unknown fields are refused, so nothing the reporter should not send can reach the page. */
const reportSchema: z.ZodType<LabReport> = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: time,
  bootAt: time,
  cpu: z.strictObject({ cores: z.number().int().positive(), percent, avg30: percent, load: z.array(size).length(3), tempC: z.number().nullable() }),
  memory: z.strictObject({ total: size, available: size, swapTotal: size, swapFree: size }),
  disks: z.array(z.strictObject({ mount: text(200), total: size, used: size, free: size })).max(100),
  dockerReclaimable: size.nullable(),
  gpus: z.array(z.strictObject({ index: z.number().int(), name: text(), percent, memUsed: size, memTotal: size, tempC: z.number().nullable(), use: text().nullish() })).max(32),
  processes: z.strictObject({ cpu: z.array(process_).max(50), memory: z.array(process_).max(50) }),
  containers: z
    .array(
      z.strictObject({
        name: text(),
        stack: text().nullable(),
        service: text().nullable(),
        state: text(20),
        health: z.enum(['healthy', 'unhealthy', 'starting']).nullable(),
        exitCode: z.number().int().nullable(),
        restarts: z.number().int().nonnegative(),
        startedAt: time.nullable(),
        deployedAt: time,
        commit: z.string().regex(/^[0-9a-f]{7,64}$/).nullable(),
        commitUrl: webAddress.nullable(),
        version: text(60).nullable(),
        builtAt: time.nullable(),
        cpu: size.nullable(),
        memory: size.nullable(),
        parked: z.boolean(),
        finished: z.boolean(),
      }),
    )
    .max(500),
  outside: z.array(z.strictObject({ name: text(), up: z.boolean(), parked: z.boolean() })).max(200),
  links: z.array(z.strictObject({ service: text(), label: text(30), url: webAddress })).max(1000),
  failedUnits: z.array(text()).max(50),
  backup: z.strictObject({ lastSuccess: time.nullable(), watchedSince: time }).nullable(),
  history: z.strictObject({ mounts: z.array(text(200)).max(100), day: points, month: points }),
  missing: z.array(z.enum(['docker', 'systemd', 'gpu', 'caddy'])).max(4),
});

async function load(): Promise<{ configured: boolean; report: LabReport | null; error: string | null }> {
  const path = process.env.HELM_HOMELAB_REPORT;
  if (!path) return { configured: false, report: null, error: null };
  const failed = (error: string) => ({ configured: true, report: null, error });
  let content: string;
  try {
    if ((await stat(path)).size > MAX_SIZE) return failed('The homelab report is too big to be right.');
    content = await readFile(path, 'utf8');
  } catch (e) {
    return (e as { code?: string }).code === 'ENOENT'
      ? failed('There is no report yet. Check that the reporter runs, and that its folder is mounted into Helm.')
      : failed('Helm is not allowed to read the homelab report.');
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    json = null;
  }
  const parsed = reportSchema.safeParse(json);
  if (parsed.success) return { configured: true, report: parsed.data, error: null };
  const where = parsed.error.issues[0]?.path.join('.');
  return failed(`Helm could not read the homelab report${where ? ` (${where})` : ''}. The reporter and Helm may be from different versions.`);
}

/** Admins only, their API tokens included, so agents can check on the server too. */
export async function labReport(actor: Actor): Promise<LabReportAnswer> {
  if (actor.user.role !== 'admin') throw new HttpError(403, 'Admins only');
  const now = Date.now();
  const found = await load();
  return { ...found, stale: found.report ? isStale(found.report, now) : false, problems: found.report ? reportProblems(found.report, now) : [] };
}

/** Hosts an admin can already see in the report: web addresses, containers and compose services. */
export async function reportSites(actor: Actor): Promise<Set<string>> {
  const report = actor.user.role === 'admin' ? (await load()).report : null;
  if (!report) return new Set();
  return new Set([...report.links.map((l) => new URL(l.url).hostname), ...report.containers.flatMap((c) => [c.name, c.service ?? c.name])].map((s) => s.toLowerCase()));
}
