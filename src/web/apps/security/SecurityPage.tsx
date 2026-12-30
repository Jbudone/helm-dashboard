import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { type Assessment, assess } from '../../../shared/security';
import type { SecurityReport, SecurityStatus } from '../../../shared/types';
import { api, errorText } from '../../api';
import { timeAgo } from '../../lib/dates';
import { Panel } from '../../ui';

type Tone = 'ok' | 'warn' | 'bad' | 'dim';
const STATUS: Record<SecurityStatus, { label: string; mark: string; tone: Tone }> = {
  ok: { label: 'OK', mark: '●', tone: 'ok' },
  attention: { label: 'Needs attention', mark: '▲', tone: 'warn' },
  urgent: { label: 'Urgent', mark: '■', tone: 'bad' },
  unknown: { label: 'Unknown', mark: '○', tone: 'dim' },
};
const SEVERITY = { urgent: STATUS.urgent, attention: { ...STATUS.attention, label: 'Attention' }, info: { label: 'Info', mark: '·', tone: 'dim' as Tone } };
const STATE = {
  running: { label: 'Running', mark: '●', tone: 'ok' as Tone },
  stopped: { label: 'Not running', mark: '■', tone: 'bad' as Tone },
  unknown: STATUS.unknown,
};
const RESULT = {
  ok: { label: 'Succeeded', mark: '●', tone: 'ok' as Tone },
  failed: { label: 'Failed', mark: '■', tone: 'bad' as Tone },
  unknown: STATUS.unknown,
};

/** Wide enough that the details wrap below the name on a phone instead of squeezing it. */
const NAME = { flexBasis: 220, overflowWrap: 'anywhere' } as const;

const dateTime = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The latest report, judged again every half minute so it turns grey even when the server can't be reached. */
function useSecurity() {
  const query = useQuery({ queryKey: ['security'], queryFn: () => api<SecurityReport | null>('/security/report'), refetchInterval: 60_000 });
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const report = query.data ?? null;
  return { query, report, view: report && assess(report, Math.max(now, query.dataUpdatedAt)) };
}

/** `old` greys it out: the label is what the last report said, not what is true now. */
function Mark({ of: { label, mark, tone }, old }: { of: { label: string; mark: string; tone: Tone }; old?: boolean }) {
  const color = `var(--${old ? 'dim' : tone})`;
  return (
    <span className="badge" style={{ color, borderColor: `color-mix(in srgb, ${color} 45%, transparent)` }}>
      <span aria-hidden="true">{mark}</span> {label}
    </span>
  );
}

const Time = ({ at }: { at: number }) => <time dateTime={new Date(at).toISOString()} title={dateTime(at)}>{timeAgo(at)}</time>;

const NoReport = () => <p className="dim">No report yet. Your PC sends one here once its reporting script is set up.</p>;

const tally = (v: Assessment) =>
  [v.urgent && `${v.urgent} urgent`, v.attention && `${v.attention} need${v.attention === 1 ? 's' : ''} attention`].filter(Boolean).join(' · ') || 'Nothing needs attention';

function Status({ report, view }: { report: SecurityReport; view: Assessment }) {
  return (
    <div className="row between wrap">
      <Mark of={STATUS[view.overall]} />
      <span className="small dim">
        {view.stale ? <>No report since {dateTime(report.generatedAt)}</> : <>Last report <Time at={report.generatedAt} /></>}
      </span>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="col" style={{ gap: 4 }} aria-label={title}>
      <h3>{title}</h3>
      {note && <p className="small dim">{note}</p>}
      <div>{children}</div>
    </section>
  );
}

export function SecurityPage() {
  const { query, report, view } = useSecurity();
  return (
    <Panel title="IT & security" icon="shield" tag={report?.source}>
      {query.error && <p className="error">{errorText(query.error)}</p>}
      {query.isSuccess && !report && <div className="empty"><NoReport /></div>}
      {report && view && (
        <>
          <Status report={report} view={view} />
          {view.stale && <p className="small dim">Your PC may be asleep or offline. Everything below is from its last report.</p>}

          <Section title="Needs attention">
            {view.items.length === 0 && <p className="dim">{view.stale ? 'Nothing was open in the last report.' : 'Nothing needs attention.'}</p>}
            {view.items.map((i) => (
              <div className="table-row" key={i.id} style={{ alignItems: 'flex-start' }}>
                <span className="grow" style={NAME}>
                  {i.title}
                  {i.action && <span className="small dim" style={{ display: 'block' }}>{i.action}</span>}
                </span>
                <span className="small dim">since {dateTime(i.since)}</span>
                <Mark of={SEVERITY[i.severity]} old={view.stale} />
              </div>
            ))}
          </Section>

          {view.protections.length > 0 && (
            <Section title="Protections">
              {view.protections.map((p, n) => (
                <div className="table-row" key={n}>
                  <span className="grow" style={NAME}>{p.name}</span>
                  <span className="small dim">{p.confirmedAt === null ? 'never confirmed' : <>last confirmed <Time at={p.confirmedAt} /></>}</span>
                  <Mark of={STATE[p.state]} />
                </div>
              ))}
            </Section>
          )}

          {view.jobs.length > 0 && (
            <Section title="Scheduled jobs" note="Whether each job ran, not whether its result can be relied on.">
              {view.jobs.map((j, n) => (
                <div className="table-row" key={n}>
                  <span className="grow" style={NAME}>{j.name}</span>
                  <span className="small dim">
                    {j.lastRun === null ? 'not run yet' : <>ran <Time at={j.lastRun} /></>}
                    {j.nextRun !== null && ` · next ${dateTime(j.nextRun)}`}
                  </span>
                  {j.overdue && <Mark of={{ label: 'Overdue', mark: '▲', tone: 'warn' }} old={view.stale} />}
                  <Mark of={RESULT[j.result]} old={view.stale} />
                </div>
              ))}
            </Section>
          )}

          {report.counts && (
            <Section title="Secret scanner" note="Counts only. Open the scanner on your PC for details.">
              <div className="table-row">
                <span className="grow">Open findings</span>
                {report.counts.scannerOpenWeekAgo !== null && <span className="small dim">{report.counts.scannerOpenWeekAgo} a week earlier</span>}
                <span className="mono">{report.counts.scannerOpen}</span>
              </div>
              <div className="table-row">
                <span className="grow">Not yet reviewed</span>
                <span className="mono">{report.counts.scannerUntriaged}</span>
              </div>
            </Section>
          )}
        </>
      )}
    </Panel>
  );
}

/** Overview widget. Says how many protections run, not which one is down: the Overview is often on screen. */
export function SecurityWidget() {
  const { query, report, view } = useSecurity();
  const worst = view?.items.find((i) => i.severity !== 'info');
  return (
    <Panel title="IT & security" icon="shield" actions={<Link to="/security" className="chip">Details</Link>}>
      {query.error && !report && <p className="error">{errorText(query.error)}</p>}
      {query.isSuccess && !report && <NoReport />}
      {report && view && (
        <>
          <Status report={report} view={view} />
          {!view.stale && (
            <div>
              <div className="table-row">
                <span className="grow" style={{ overflowWrap: 'anywhere' }}>
                  {tally(view)}
                  {worst && <span className="small dim" style={{ display: 'block' }}>{worst.title}</span>}
                </span>
              </div>
              {view.protections.length > 0 && (
                <div className="table-row">
                  <span className="grow">Protections running</span>
                  <span className="mono">{view.running} of {view.protections.length}</span>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
