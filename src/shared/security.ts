// How a security report is judged, given its age. A report only says what was true when it was made,
// so anything too old to vouch for reads as "unknown" and never as fine.
import type { SecurityJob, SecurityProtection, SecurityReport, SecurityStatus } from './types';

const MINUTE = 60_000;
/** Reports arrive every 15 minutes; after three missed ones we no longer know. */
export const STALE_AFTER = 45 * MINUTE;
/** How late a scheduled job may start before it counts as overdue. */
const JOB_GRACE = 15 * MINUTE;

const RANK = { info: 0, ok: 0, unknown: 1, attention: 2, urgent: 3 };

export interface Assessment {
  stale: boolean;
  overall: SecurityStatus;
  urgent: number;
  attention: number;
  /** Worst first, then oldest first. */
  items: SecurityReport['items'];
  protections: SecurityProtection[];
  running: number;
  jobs: (SecurityJob & { overdue: boolean })[];
}

export function assess(r: SecurityReport, now: number): Assessment {
  const stale = now - r.generatedAt > STALE_AFTER;
  const items = [...r.items].sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.since - b.since);
  const worst = items[0]?.severity ?? 'info';
  const protections = r.protections.map((p): SecurityProtection => {
    const confirmed = p.confirmedAt === null ? null : Math.min(p.confirmedAt, r.generatedAt);
    const known = !stale && confirmed !== null && now - confirmed <= STALE_AFTER;
    return known ? p : { ...p, state: 'unknown' };
  });
  return {
    stale,
    overall: stale ? 'unknown' : worst !== 'info' && RANK[worst] > RANK[r.overall] ? worst : r.overall,
    urgent: items.filter((i) => i.severity === 'urgent').length,
    attention: items.filter((i) => i.severity === 'attention').length,
    items,
    protections,
    running: protections.filter((p) => p.state === 'running').length,
    jobs: r.jobs.map((j) => ({ ...j, overdue: j.nextRun !== null && j.nextRun + JOB_GRACE < r.generatedAt })),
  };
}
