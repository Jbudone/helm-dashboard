import { type DragEvent, useState } from 'react';
import type { LabContainer, UptimeMonitor } from '../../../shared/types';
import { type LabService, percent, splitServices } from '../../../shared/homelab';
import { errorText } from '../../api';
import { useSaveSettings, useUser } from '../../hooks';
import { age, timeAgo } from '../../lib/dates';
import { Icon, Panel } from '../../ui';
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
const sum = (list: LabContainer[], what: 'cpu' | 'memory') => {
  const known = list.flatMap((c) => c[what] ?? []);
  return known.length ? known.reduce((n, v) => n + v, 0) : null;
};

/** One service on one line. What doesn't fit a narrow card is in the row's tooltip. */
function Row({ s, stale, aside, onMove, onDrag }: { s: LabService; stale: boolean; aside: boolean; onMove: () => void; onDrag: (on: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const where = aside ? `Move ${s.name} back to the main list` : `Move ${s.name} under the dots`;
  // Without a current report, only what Uptime Kuma still sees can be trusted.
  const live = s.monitors.some((m) => m.status === 'down');
  const status = !stale ? s.status : live ? 'bad' : 'unknown';
  const members = [s.main, ...s.supporting].filter((c) => c !== null);
  const memory = sum(members, 'memory');
  const cpu = sum(members, 'cpu');
  const uptime = s.monitors.map(uptimeText).filter(Boolean).join(' · ');
  const off = s.status === 'off' && !stale ? (s.main?.finished && !s.main.parked ? 'Finished' : 'Parked') : null;
  const more = [...(stale ? [] : s.problems.map((p) => p.text)), s.main && `Deployed ${new Date(s.main.deployedAt).toLocaleString()}`, cpu !== null && `${cpu.toFixed(1)}% CPU`, uptime].filter(Boolean).join('\n');
  return (
    <div
      className="lab-row"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', s.name); // Firefox only starts a drag that carries something
        e.dataTransfer.effectAllowed = 'move';
        onDrag(true);
      }}
      onDragEnd={() => onDrag(false)}
    >
      <Mark status={status} />
      <div className="lab-name" title={more || undefined}>
        <span className="ellipsis">{s.name}</span>
        {s.supporting.length > 0 && (
          <button type="button" className="lab-plus small" aria-expanded={open} aria-label={`${s.supporting.length} supporting ${s.supporting.length === 1 ? 'container' : 'containers'} of ${s.name}`} title="Supporting containers" onClick={() => setOpen(!open)}>
            +{s.supporting.length}
          </button>
        )}
        {s.updateAvailable && <span className="small" style={{ color: 'var(--accent)' }} title="Update available">Update</span>}
      </div>
      <div className="lab-facts small dim">
        <span className="ellipsis" title={s.main ? undefined : 'Runs outside Docker'}>{s.main ? <Version c={s.main} /> : 'Not Docker'}</span>
        <span title={s.main ? `Deployed ${new Date(s.main.deployedAt).toLocaleString()}` : undefined}>{s.main && age(s.main.deployedAt)}</span>
        <span>{off ?? (memory !== null && bytes(memory))}</span>
        <span className="lab-wide">{!off && cpu !== null && (cpu < 0.05 ? '0%' : `${cpu.toFixed(1)}%`)}</span>
        <span className="lab-wide ellipsis">{uptime}</span>
      </div>
      <div className="lab-links small">
        {s.links.map((l) => (
          <a key={l.url} draggable={false} href={l.url} target="_blank" rel="noreferrer" title={l.url} aria-label={`${s.name}: ${l.label}`}>
            {l.label}
          </a>
        ))}
      </div>
      <button type="button" className="ibtn bare lab-move" aria-label={where} title={where} onClick={onMove}>
        <Icon name={aside ? 'up' : 'down'} size={16} />
      </button>
      {open && (
        <div className="lab-more">
          {s.supporting.map((c) => (
            <div className="table-row small" key={c.name}>
              <span className="grow" style={{ flexBasis: 160, overflowWrap: 'anywhere' }}>{c.name}</span>
              <span className="dim">{stale ? 'Unknown' : c.parked ? 'Parked' : c.finished ? 'Finished' : c.state}</span>
              {c.memory !== null && <span className="dim">{bytes(c.memory)}</span>}
              <Version c={c} />
              <span className="dim">{timeAgo(c.deployedAt)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Every service in two lists: the ones that matter most, and the rest behind an ellipsis.
 * Dragging a row moves it across; its arrow button does the same for touch and keyboard.
 */
export function ServiceList({ lab }: { lab: Lab }) {
  const { settings } = useUser();
  const save = useSaveSettings();
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<'main' | 'quiet' | null>(null);
  if (lab.services.length === 0) return null;

  const { quiet: aside, open } = settings.lab;
  const lists = splitServices(lab.services, aside);
  const store = (change: Partial<typeof settings.lab>) => save.mutate({ ...settings, lab: { ...settings.lab, ...change } });
  const put = (key: string, list: 'main' | 'quiet') => {
    if (aside.includes(key) !== (list === 'quiet')) store({ quiet: list === 'quiet' ? [...aside, key] : aside.filter((k) => k !== key) });
  };
  const endDrag = () => {
    setDragged(null);
    setOver(null);
  };
  const target = (list: 'main' | 'quiet') => ({
    className: `lab-drop ${over === list && aside.includes(dragged!) !== (list === 'quiet') ? 'over' : ''}`,
    onDragOver: (e: DragEvent) => {
      if (dragged === null) return;
      e.preventDefault();
      setOver(list);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
    },
    onDrop: (e: DragEvent) => {
      if (dragged === null) return;
      e.preventDefault();
      put(dragged, list);
      endDrag(); // the moved row is a new element, so its own dragend may never come
    },
  });
  const rows = (list: 'main' | 'quiet') =>
    lists[list].map((s) => (
      <Row key={s.key} s={s} stale={lab.stale} aside={list === 'quiet'} onMove={() => put(s.key, list === 'quiet' ? 'main' : 'quiet')} onDrag={(on) => (on ? setDragged(s.key) : endDrag())} />
    ));
  const worst = lab.stale ? undefined : lists.quiet.find((s) => s.status === 'bad' || s.status === 'warn')?.status;
  return (
    <div className="lab-lists">
      <div className="lab-row lab-head tag" aria-hidden="true">
        <span />
        <span>Service</span>
        <div className="lab-facts">
          <span>Version</span>
          <span>Deployed</span>
          <span>Memory</span>
          <span className="lab-wide">CPU</span>
          <span className="lab-wide" />
        </div>
        <span className="lab-links">Open</span>
        <span />
      </div>
      <div {...target('main')} role="group" aria-label="Services">
        {rows('main')}
        {lists.main.length === 0 && <p className="small dim lab-none">Drag a service here to keep it in view.</p>}
      </div>
      <div {...target('quiet')} role="group" aria-label="Other services">
        <button type="button" className="lab-dots small dim" aria-expanded={open} onClick={() => store({ open: !open })}>
          <Icon name="dots" />
          {lists.quiet.length === 0 ? 'Drag services you care less about here' : open ? 'Show less' : `${lists.quiet.length} more`}
          {worst && !open && <Mark status={worst} />}
        </button>
        {open && rows('quiet')}
      </div>
      {save.error && <p className="error">{errorText(save.error)}</p>}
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
      <ServiceList lab={lab} />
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
