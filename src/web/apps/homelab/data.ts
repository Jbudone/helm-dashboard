// The three sources behind the Homelab page, put together.
import { useQuery } from '@tanstack/react-query';
import type { KomodoSummary, LabProblem, LabReportAnswer, UptimeSummary } from '../../../shared/types';
import { isStale, komodoProblems, labServices, monitorProblems, redFirst, reportProblems } from '../../../shared/homelab';
import { api, errorText } from '../../api';
import { useUser } from '../../hooks';

export const LINKS = [['homelab', 'links']];
export const UPTIME = [['homelab', 'uptime'], ['homelab', 'report']];
export const KOMODO = [['homelab', 'komodo']];
const REPORT = ['homelab', 'report'];

export function useLab() {
  const admin = useUser().role === 'admin';
  const answer = useQuery({ queryKey: REPORT, queryFn: () => api<LabReportAnswer>('/homelab/report'), refetchInterval: 30_000, enabled: admin });
  const uptimeQuery = useQuery({ queryKey: UPTIME[0]!, queryFn: () => api<UptimeSummary>('/homelab/uptime'), refetchInterval: 60_000 });
  const komodoQuery = useQuery({ queryKey: KOMODO[0]!, queryFn: () => api<KomodoSummary>('/homelab/komodo'), refetchInterval: 60_000 });

  // Statuses are dropped when Helm itself stops answering, so an open tab never shows old ones as current.
  const uptimeError = uptimeQuery.error ? errorText(uptimeQuery.error) : (uptimeQuery.data?.error ?? null);
  const komodoError = komodoQuery.error ? errorText(komodoQuery.error) : (komodoQuery.data?.error ?? null);
  const monitors = uptimeError ? [] : (uptimeQuery.data?.monitors ?? []);
  const items = komodoError ? [] : (komodoQuery.data?.items ?? []);
  const alerts = komodoError ? [] : (komodoQuery.data?.alerts ?? []);

  // Reading dataUpdatedAt makes every check redraw the page, so a report ages even when its content stays the same.
  const now = Math.max(Date.now(), answer.dataUpdatedAt);
  const report = answer.data?.report ?? null;
  const error = answer.error ? errorText(answer.error) : (answer.data?.error ?? null);
  const stale = report !== null && (isStale(report, now) || answer.error !== null);
  const fresh = report !== null && !stale;

  const { services, unmatched } = report ? labServices(report, monitors, items, now) : { services: [], unmatched: monitors };
  const problems: LabProblem[] = redFirst([...(fresh ? reportProblems(report, now) : []), ...monitors.flatMap(monitorProblems), ...komodoProblems(items, alerts, report !== null)]);
  const running = services.filter((s) => s.status !== 'off').length;
  return {
    admin,
    loading: (admin && answer.isPending) || uptimeQuery.isPending || komodoQuery.isPending,
    configured: answer.data?.configured ?? false,
    needsSetup: admin && answer.data?.configured === false,
    report,
    error,
    stale,
    now,
    services,
    unmatched,
    problems,
    counts: fresh ? `${running} ${running === 1 ? 'service' : 'services'}` : undefined,
    uptime: { data: uptimeQuery.data, error: uptimeError },
    komodo: { data: komodoQuery.data, error: komodoError },
  };
}
export type Lab = ReturnType<typeof useLab>;
