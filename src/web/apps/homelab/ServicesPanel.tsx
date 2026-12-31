import type { LabContainer, UptimeMonitor } from '../../../shared/types';
import { type LabService, percent } from '../../../shared/homelab';
import { timeAgo } from '../../lib/dates';
import { Panel } from '../../ui';
import type { Lab } from './data';
import { bytes } from './HealthPanel';

const MARK = {
  ok: { mark: '●', color: 'var(--ok)', label: 'Running' },
  warn: { mark: '▲', color: 'var(--warn)', label: 'Worth a look' },
  bad: { mark: '■', color: 'var(--bad)', label: 'Problem' },
  off: { mark: '○', color: 'var(--dim)', label: 'Off' },
  unknown: { mark: '○', color: 'var(--dim)', label: 'Unknown' },
};

function Mark({ status }: { status: keyof typeof MARK }) {
  const { mark, color, label } = MARK[status];
  return <span role="img" aria-label={label} title={label} style={{ color }}>{mark}</span>;
}

function Version({ c }: { c: LabContainer }) {
  // A version someone chose reads better than a commit, unless there is none.
  if (c.version) return <span className="mono small ellipsis" title={c.version}>{c.version}</span>;
  if (c.commit) {
    const id = c.commit.slice(0, 7);
    return c.commitUrl ? <a className="mono small" href={c.commitUrl} target="_blank" rel="noreferrer" title="Open this commit">{id}</a> : <span className="mono small">{id}</span>;
  }
  return <span className="small dim">{c.builtAt ? `Built ${new Date(c.builtAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}</span>;
}

const uptimeText = (m: UptimeMonitor) => (m.status === 'maintenance' ? 'In maintenance' : m.uptimeMonth !== null ? `${percent(m.uptimeMonth)} up in 30 d` : null);
const usage = (list: LabContainer[]) => {
  const running = list.filter((c) => c.memory !== null);
  return running.length ? bytes(running.reduce((n, c) => n + c.memory!, 0)) : null;
};

function Row({ s, stale }: { s: LabService; stale: boolean }) {
  // Without a current report, only what Uptime Kuma still sees can be trusted.
  const live = s.monitors.some((m) => m.status === 'down');
  const status = !stale ? s.status : live ? 'bad' : 'unknown';
  const members = [s.main, ...s.supporting].filter((c) => c !== null);
  const facts = [
    s.status === 'off' && !stale && (s.main?.finished ? 'Finished' : 'Parked'),
    ...s.monitors.map(uptimeText),
    usage(members),
    !s.main && 'Outside Docker',
  ].filter(Boolean);
  return (
    <div className="lab-row">
      <div className="lab-name">
        <Mark status={status} />
        <div style={{ minWidth: 0 }}>
          <span style={{ overflowWrap: 'anywhere' }}>{s.name}</span>
          <span className="small dim" style={{ display: 'block' }}>{facts.join(' · ')}</span>
          {!stale && s.problems.map((p, i) => <span key={i} className="small" style={{ display: 'block', overflowWrap: 'anywhere' }}>{p.text}</span>)}
        </div>
      </div>
      <div className="lab-version">
        {s.main && <Version c={s.main} />}
        {s.updateAvailable && <span className="badge">Update available</span>}
      </div>
      <span className="small dim lab-when" title={s.main ? new Date(s.main.deployedAt).toLocaleString() : undefined}>{s.main && `Deployed ${timeAgo(s.main.deployedAt)}`}</span>
      <div className="chips lab-links">
        {s.links.map((l) => (
          <a key={l.url} className="chip" href={l.url} target="_blank" rel="noreferrer" title={l.url} aria-label={`${s.name}: ${l.label}`}>
            {l.label}
          </a>
        ))}
      </div>
      {s.supporting.length > 0 && (
        <details className="lab-more">
          <summary className="small dim lab-fold">{s.supporting.length} supporting {s.supporting.length === 1 ? 'container' : 'containers'}</summary>
          {s.supporting.map((c) => (
            <div className="table-row small" key={c.name}>
              <span className="grow" style={{ flexBasis: 160, overflowWrap: 'anywhere' }}>{c.name}</span>
              <span className="dim">{stale ? 'Unknown' : c.parked ? 'Parked' : c.finished ? 'Finished' : c.state}</span>
              {c.memory !== null && <span className="dim">{bytes(c.memory)}</span>}
              <Version c={c} />
              <span className="dim">{timeAgo(c.deployedAt)}</span>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

const MONITOR = { up: 'ok', down: 'bad', pending: 'warn', maintenance: 'off' } as const;

export function ServicesPanel({ lab }: { lab: Lab }) {
  if (lab.loading || (!lab.report && lab.unmatched.length === 0)) return null;
  const off = lab.services.filter((s) => s.status === 'off').length;
  return (
    <Panel title="Services" icon="link" tag={lab.report && !lab.stale ? `${lab.services.length - off} services${off ? ` · ${off} off` : ''}` : undefined}>
      {lab.report && lab.services.length === 0 && <p className="dim">The report lists no services.</p>}
      {lab.services.length > 0 && <div>{lab.services.map((s) => <Row key={s.main?.name ?? `outside ${s.name}`} s={s} stale={lab.stale} />)}</div>}
      {lab.unmatched.length > 0 && (
        <section className="col" style={{ gap: 8 }} aria-label="Also monitored">
          <h3>{lab.report ? 'Also monitored' : 'Monitored by Uptime Kuma'}</h3>
          <div>
            {lab.unmatched.map((m, i) => (
              <div className="table-row" key={i}>
                <Mark status={MONITOR[m.status]} />
                <span className="grow" style={{ flexBasis: 160, overflowWrap: 'anywhere' }}>{m.name}</span>
                <span className="small dim">{uptimeText(m)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </Panel>
  );
}
