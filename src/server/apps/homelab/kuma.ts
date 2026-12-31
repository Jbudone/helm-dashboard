// Reads Uptime Kuma's /metrics page (Prometheus text), the one read-only view of every monitor
// that takes an API key. The host each one checks is kept in `site`; service.ts decides who may see it.
import type { MonitorStatus, UptimeMonitor } from '../../../shared/types';
import { HttpError } from '../../lib/core';
import { fetchText } from '../../lib/net';

const STATUS: Record<string, MonitorStatus> = { 0: 'down', 1: 'up', 2: 'pending', 3: 'maintenance' };
const ORDER: Record<MonitorStatus, number> = { down: 0, pending: 1, maintenance: 2, up: 3 };

const LINE = /^(monitor_status|monitor_response_time|monitor_uptime_ratio|monitor_cert_days_remaining)\{(.*)\} (\S+)/;
const LABEL = /(\w+)="((?:[^"\\]|\\.)*)"/g;
/** The host a monitor checks. Kuma fills unused labels with "null" or a bare "https://". */
function siteOf(labels: Record<string, string>): string | null {
  const url = labels.monitor_url ?? '';
  const host = URL.canParse(url) ? new URL(url).hostname : labels.monitor_hostname;
  return host && host !== 'null' ? host.toLowerCase() : null;
}
const unescape = (s: string) => s.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));

/** The monitors on a metrics page, down first, or null if it isn't one from Uptime Kuma. */
export function parseMetrics(text: string): UptimeMonitor[] | null {
  if (!/^(?:# HELP )?monitor_status\b/m.test(text)) return null;
  const found = new Map<string, Omit<UptimeMonitor, 'status'> & { status?: MonitorStatus }>();
  for (const line of text.split('\n')) {
    const m = LINE.exec(line);
    if (!m) continue;
    const labels = Object.fromEntries([...m[2]!.matchAll(LABEL)].map((l) => [l[1]!, unescape(l[2]!)]));
    if (labels.monitor_type === 'group') continue; // repeats the state of the monitors inside it
    // Version 1 has no monitor_id, so fall back on what tells its monitors apart.
    const key = labels.monitor_id ?? '';
    const id = JSON.stringify([key, labels.monitor_name, labels.monitor_type, labels.monitor_url, labels.monitor_hostname, labels.monitor_port]);
    const monitor = found.get(id) ?? { name: labels.monitor_name ?? 'Unnamed', responseMs: null, uptimeDay: null, uptimeMonth: null, certDays: null, site: siteOf(labels) };
    found.set(id, monitor);
    const value = Number(m[3]);
    if (!Number.isFinite(value)) continue;
    if (m[1] === 'monitor_status') monitor.status = STATUS[value];
    else if (m[1] === 'monitor_response_time') monitor.responseMs = value < 0 ? null : value;
    else if (m[1] === 'monitor_cert_days_remaining') monitor.certDays = value;
    else if (labels.window === '1d') monitor.uptimeDay = value;
    else if (labels.window === '30d') monitor.uptimeMonth = value;
  }
  return [...found.values()]
    .filter((m): m is UptimeMonitor => m.status !== undefined)
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.name.localeCompare(b.name));
}

export async function fetchMonitors(url: string, apiKey: string, allowPrivate: boolean): Promise<UptimeMonitor[]> {
  let res;
  try {
    res = await fetchText(`${url}/metrics`, {
      allowPrivate,
      headers: { authorization: `Basic ${Buffer.from(`:${apiKey}`).toString('base64')}` },
      timeoutMs: 8_000,
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "Could not reach Uptime Kuma. Check the address, and that Helm's server can connect to it.");
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(400, 'Uptime Kuma refused the API key');
  if (!res.ok) throw new HttpError(400, `Uptime Kuma answered with an error (${res.status})`);
  const monitors = parseMetrics(res.text);
  if (!monitors) throw new HttpError(400, "That address answered, but not with Uptime Kuma's metrics. A login page in front of it can cause this.");
  return monitors;
}
