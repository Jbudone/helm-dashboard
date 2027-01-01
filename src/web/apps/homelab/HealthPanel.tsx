import { useState } from 'react';
import type { LabPoint, LabReport } from '../../../shared/types';
import { daysUntilFull, diskName, diskPercent, duration } from '../../../shared/homelab';
import { age, timeAgo } from '../../lib/dates';
import { Panel } from '../../ui';
import { ReporterSetup } from './connections';
import type { Lab } from './data';

const GB = 1024 ** 3;
export const bytes = (n: number) =>
  n >= 1000 * GB ? `${(n / GB / 1024).toFixed(1)} TB` : n >= 10 * GB ? `${Math.round(n / GB)} GB` : n >= GB ? `${(n / GB).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`;
const pct = (n: number | null) => (n === null ? '–' : n > 0 && n < 1 ? '<1%' : `${Math.round(n)}%`);

/** The answer to "is anything wrong?": the problems, or one line saying there are none. */
export function Verdict({ lab }: { lab: Lab }) {
  if (lab.loading) return <p className="dim">Checking…</p>;
  const { report, problems } = lab;
  const blind = [
    lab.stale && report && `No report since ${new Date(report.generatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}, so the server's state is unknown.`,
    lab.error,
    lab.uptime.error && `Uptime Kuma: ${lab.uptime.error}`,
    lab.komodo.error && `Komodo: ${lab.komodo.error}`,
  ].filter((s): s is string => !!s);
  const connected = lab.configured || !!lab.uptime.data?.url || !!lab.komodo.data?.url;
  return (
    <div className="col" style={{ gap: 6 }}>
      {blind.map((text) => (
        <p key={text} className="lab-problem" style={{ color: 'var(--dim)' }}>
          <span aria-hidden="true">○</span> {text}
        </p>
      ))}
      {problems.map((p, i) => (
        <p key={i} className="lab-problem">
          <span aria-label={p.level === 'bad' ? 'Problem' : 'Worth a look'} role="img" style={{ color: p.level === 'bad' ? 'var(--bad)' : 'var(--warn)' }}>
            {p.level === 'bad' ? '■' : '▲'}
          </span>{' '}
          {p.text}
        </p>
      ))}
      {connected && blind.length === 0 && problems.length === 0 && (
        <p className="lab-problem">
          <span aria-hidden="true" style={{ color: 'var(--ok)' }}>●</span> Nothing needs a look.
        </p>
      )}
      {!connected && blind.length === 0 && <p className="dim">Nothing is connected yet.</p>}
    </div>
  );
}

function Stat({ label, value, note, meter }: { label: string; value: string; note?: string; meter?: number | null }) {
  return (
    <div className="card stat">
      <span className="tag">{label}</span>
      <span className="stat-num">{value}</span>
      {meter !== undefined && <Meter value={meter ?? 0} />}
      {note && <span className="small dim">{note}</span>}
    </div>
  );
}

const Meter = ({ value, color = 'var(--accent)' }: { value: number; color?: string }) => (
  <div className="meter" style={{ height: 6 }}>
    <i style={{ width: `${Math.min(100, value)}%`, background: color }} />
  </div>
);

function Now({ r }: { r: LabReport }) {
  const used = r.memory.total - r.memory.available;
  const swap = r.memory.swapTotal - r.memory.swapFree;
  return (
    <div className="stats lab-stats">
      <Stat label="CPU" value={pct(r.cpu.percent)} meter={r.cpu.percent} note={[`${r.cpu.cores} threads`, r.cpu.tempC !== null && `${r.cpu.tempC} °C`].filter(Boolean).join(' · ')} />
      <Stat label="Memory" value={pct((used / r.memory.total) * 100)} meter={(used / r.memory.total) * 100} note={`${bytes(used)} of ${bytes(r.memory.total)}${swap > 0 ? ` · ${bytes(swap)} swap` : ''}`} />
      {r.gpus.map((g) => (
        <Stat key={g.index} label={`GPU ${g.index}`} value={pct(g.percent)} meter={g.percent} note={[g.use, `${bytes(g.memUsed)} of ${bytes(g.memTotal)}`, g.tempC !== null && `${Math.round(g.tempC)} °C`].filter(Boolean).join(' · ')} />
      ))}
    </div>
  );
}

const diskColor = (used: number, days: number | null) =>
  used >= 90 || (days !== null && days <= 7) ? 'var(--bad)' : used >= 75 || (days !== null && days <= 30) ? 'var(--warn)' : 'var(--accent)';

function Disks({ r }: { r: LabReport }) {
  return (
    <div className="col" style={{ gap: 12 }}>
      <span className="tag">Disks</span>
      <div className="breakdowns">
        {r.disks.map((d) => {
          const used = diskPercent(d);
          const days = daysUntilFull(r, d.mount);
          return (
            <div key={d.mount} className="col" style={{ gap: 6 }}>
              <div className="row between" style={{ fontSize: 13 }}>
                <span className="ellipsis" title={d.mount}>{diskName(d.mount)}</span>
                <span className="mono small" style={{ whiteSpace: 'nowrap' }}>{Math.round(used)}%</span>
              </div>
              <Meter value={used} color={diskColor(used, days)} />
              <span className="small dim">
                {bytes(d.free)} free{days !== null && ` · full in about ${duration(days)}`}
              </span>
            </div>
          );
        })}
      </div>
      {r.dockerReclaimable !== null && r.dockerReclaimable > 5 * GB && <p className="small dim">Docker could free {bytes(r.dockerReclaimable)} of unused images and build cache.</p>}
    </div>
  );
}

interface Use { key: string; name: string; cpu: number | null; memory: number | null }

function Ranking({ title, rows, value, label }: { title: string; rows: Use[]; value: (u: Use) => number; label: (u: Use) => string }) {
  const top = [...rows].sort((a, b) => value(b) - value(a)).slice(0, 5);
  const max = Math.max(...top.map(value), 0.000001);
  return (
    <div className="col">
      <span className="small dim">{title}</span>
      {top.length === 0 && <p className="small dim">Nothing running.</p>}
      {top.map((u) => (
        <div key={u.key} className="col" style={{ gap: 6 }}>
          <div className="row between" style={{ fontSize: 13 }}>
            <span className="ellipsis" title={u.name}>{u.name}</span>
            <span className="mono small" style={{ whiteSpace: 'nowrap' }}>{label(u)}</span>
          </div>
          <Meter value={(value(u) / max) * 100} />
        </div>
      ))}
    </div>
  );
}

function Busiest({ r }: { r: LabReport }) {
  const [what, setWhat] = useState<'containers' | 'processes'>('containers');
  const containers: Use[] = r.containers.filter((c) => c.state === 'running').map((c) => ({ key: c.name, ...c }));
  const processes = (list: LabReport['processes']['cpu']): Use[] =>
    list.map((p) => ({ key: `${p.name} ${p.user}`, name: `${p.name}${p.count > 1 ? ` ×${p.count}` : ''} (${p.user})`, cpu: p.cpu, memory: p.memory }));
  const onCpu = (u: Use) => (u.cpu === null ? '–' : `${u.cpu.toFixed(1)}%`);
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row between wrap">
        <span className="tag">Using the most</span>
        <div className="segs" role="group" aria-label="Show">
          {(['containers', 'processes'] as const).map((w) => (
            <button key={w} type="button" className={`seg ${what === w ? 'on' : ''}`} aria-pressed={what === w} onClick={() => setWhat(w)}>
              {w === 'containers' ? 'Containers' : 'Processes'}
            </button>
          ))}
        </div>
      </div>
      <div className="breakdowns">
        <Ranking title="CPU, share of the whole server" rows={what === 'containers' ? containers : processes(r.processes.cpu)} value={(u) => u.cpu ?? 0} label={onCpu} />
        <Ranking title="Memory" rows={what === 'containers' ? containers : processes(r.processes.memory)} value={(u) => u.memory ?? 0} label={(u) => (u.memory === null ? '–' : bytes(u.memory))} />
      </div>
    </div>
  );
}

// ---- trends --------------------------------------------------------------------

/** One line on a fixed 0 to 100% scale. A gap in the data is a gap in the line. */
function Trend({ title, points, value, at, onHover, when }: { title: string; points: LabPoint[]; value: (p: LabPoint) => number | null; at: number | null; onHover: (i: number | null) => void; when: (t: number) => string }) {
  const first = points[0]!.t;
  const span = points[points.length - 1]!.t - first || 1;
  const x = (p: LabPoint) => ((p.t - first) / span) * 100;
  const step = points.length > 1 ? Math.min(...points.slice(1).map((p, i) => p.t - points[i]!.t)) : 0;
  let path = '';
  let before: LabPoint | null = null;
  for (const p of points) {
    const v = value(p);
    if (v !== null) path += `${before && p.t - before.t <= step * 1.5 ? 'L' : 'M'}${x(p).toFixed(2)} ${(100 - v).toFixed(2)}`;
    before = v === null ? null : p;
  }
  const shown = at === null ? null : points[at];
  const current = shown ? value(shown) : [...points].reverse().map(value).find((v) => v !== null) ?? null;
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row between" style={{ fontSize: 13 }}>
        <span className="ellipsis">{title}</span>
        <span className="mono small" style={{ whiteSpace: 'nowrap' }}>{shown && <span className="dim">{when(shown.t)} </span>}{pct(current)}</span>
      </div>
      <div
        className="lab-trend"
        onPointerLeave={() => onHover(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const t = first + ((e.clientX - box.left) / box.width) * span;
          onHover(points.reduce((best, p, i) => (Math.abs(p.t - t) < Math.abs(points[best]!.t - t) ? i : best), 0));
        }}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`${title}, now ${pct(current)}. The table below has every value.`}>
          <path d="M0 50H100" stroke="var(--line-soft)" vectorEffect="non-scaling-stroke" />
          <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {shown && <path d={`M${x(shown)} 0V100`} stroke="var(--dim)" vectorEffect="non-scaling-stroke" />}
        </svg>
      </div>
    </div>
  );
}

function Trends({ r }: { r: LabReport }) {
  const [span, setSpan] = useState<'day' | 'month'>('day');
  const [at, setAt] = useState<number | null>(null);
  const points = r.history[span];
  const when = (t: number) =>
    span === 'day' ? new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const series: { title: string; value: (p: LabPoint) => number | null }[] = [
    { title: 'CPU', value: (p) => p.cpu },
    { title: 'Memory', value: (p) => p.memory },
    ...r.history.mounts.map((m, i) => ({ title: diskName(m), value: (p: LabPoint) => p.disks[i] ?? null })),
  ];
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row between wrap">
        <span className="tag">Trends, 0 to 100%</span>
        <div className="segs" role="group" aria-label="Time range">
          {([['day', '24 hours'], ['month', '30 days']] as const).map(([id, label]) => (
            <button key={id} type="button" className={`seg ${span === id ? 'on' : ''}`} aria-pressed={span === id} onClick={() => { setSpan(id); setAt(null); }}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {points.length < 2 ? (
        <p className="small dim">{span === 'day' ? 'The first line appears about 20 minutes after the reporter starts.' : 'Fills in one day at a time from when the reporter was installed.'}</p>
      ) : (
        <>
          <div className="breakdowns">
            {series.map((s) => <Trend key={s.title} {...s} points={points} at={at !== null && at < points.length ? at : null} onHover={setAt} when={when} />)}
          </div>
          <details className="small">
            <summary className="dim">View as table</summary>
            <div style={{ overflowX: 'auto' }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>{span === 'day' ? 'Time' : 'Day'}</th>
                    {series.map((s) => <th key={s.title}>{s.title}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[...points].reverse().map((p) => (
                    <tr key={p.t}>
                      <td>{when(p.t)}</td>
                      {series.map((s) => <td key={s.title} className="mono">{pct(s.value(p))}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}

/** The same figures in a few lines, for the Overview card. Details are on hover and on the Homelab page. */
export function ServerGlance({ lab }: { lab: Lab }) {
  const r = lab.report;
  if (!r) return null;
  const used = r.memory.total - r.memory.available;
  const memory = (used / r.memory.total) * 100;
  const degrees = (t: number | null) => (t === null ? null : `${Math.round(t)} °C`);
  const main = [
    { name: 'CPU', value: r.cpu.percent, note: degrees(r.cpu.tempC), more: `${r.cpu.cores} threads` },
    { name: 'Memory', value: memory, note: `${bytes(used)} of ${bytes(r.memory.total)}`, more: '' },
    ...r.gpus.map((g) => ({ name: `GPU ${g.index}`, value: g.percent, note: g.use ?? degrees(g.tempC), more: [g.name, `${bytes(g.memUsed)} of ${bytes(g.memTotal)}`, degrees(g.tempC)].filter(Boolean).join(' · ') })),
  ];
  // The fullest first: those are the ones to watch.
  const disks = [...r.disks].sort((a, b) => diskPercent(b) - diskPercent(a));
  const facts = [
    `Up ${age(r.bootAt)}`,
    `Load ${r.cpu.load[0]!.toFixed(2)}`,
    r.backup && (r.backup.lastSuccess ? `Backup ${timeAgo(r.backup.lastSuccess)}` : 'No backup seen yet'),
    r.dockerReclaimable !== null && r.dockerReclaimable > 5 * GB && `Docker could free ${bytes(r.dockerReclaimable)}`,
  ].filter(Boolean);
  return (
    <div className={`lab-glance ${lab.stale ? 'lab-stale' : ''}`}>
      <div className="lab-gauges">
        {main.map((m) => (
          <div key={m.name} className="lab-gauge" title={m.more || undefined}>
            <span className="tag">{m.name}</span>
            <span className="stat-num">{pct(m.value)}</span>
            <Meter value={m.value ?? 0} />
            <span className="small dim ellipsis">{m.note ?? ' '}</span>
          </div>
        ))}
      </div>
      <div className="lab-disks">
        {disks.map((d) => {
          const days = daysUntilFull(r, d.mount);
          return (
            <div key={d.mount} className="lab-disk small" title={`${bytes(d.free)} free of ${bytes(d.total)}`}>
              <span className="row between" style={{ gap: 6 }}>
                <span className="ellipsis">{diskName(d.mount)}</span>
                <span className="mono">{pct(diskPercent(d))}</span>
              </span>
              <Meter value={diskPercent(d)} color={diskColor(diskPercent(d), days)} />
            </div>
          );
        })}
      </div>
      <p className="small dim">{facts.join(' · ')}</p>
    </div>
  );
}

/** The server's own figures: processor, memory, GPUs, disks, and when it last started and was backed up. */
export function ServerNow({ lab }: { lab: Lab }) {
  const r = lab.report;
  if (!r) return null;
  const facts = [`Started ${timeAgo(r.bootAt)}`, `Load ${r.cpu.load.map((n) => n.toFixed(2)).join(' ')}`, r.backup && (r.backup.lastSuccess ? `Last backup ${timeAgo(r.backup.lastSuccess)}` : 'No backup seen yet')].filter(Boolean).join(' · ');
  return (
    <div className={`col ${lab.stale ? 'lab-stale' : ''}`} style={{ gap: 20 }}>
      <Now r={r} />
      <Disks r={r} />
      <p className="small dim">{facts}</p>
    </div>
  );
}

export function HealthPanel({ lab }: { lab: Lab }) {
  const r = lab.report;
  return (
    <Panel title="Health" icon="server" tag={r ? `Reported ${timeAgo(r.generatedAt)}` : undefined}>
      <Verdict lab={lab} />
      {lab.needsSetup && <ReporterSetup />}
      <ServerNow lab={lab} />
    </Panel>
  );
}

export function UsagePanel({ lab }: { lab: Lab }) {
  if (!lab.report) return null;
  return (
    <Panel title="Usage" icon="flame">
      <div className={`col ${lab.stale ? 'lab-stale' : ''}`} style={{ gap: 20 }}>
        <Busiest r={lab.report} />
        <Trends r={lab.report} />
      </div>
    </Panel>
  );
}
