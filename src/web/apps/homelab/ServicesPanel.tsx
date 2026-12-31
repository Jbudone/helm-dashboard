import { type DragEvent, useState } from 'react';
import type { LabContainer, UptimeMonitor } from '../../../shared/types';
import { type LabService, percent, splitServices } from '../../../shared/homelab';
import { errorText } from '../../api';
import { useSaveSettings, useUser } from '../../hooks';
import { timeAgo } from '../../lib/dates';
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
const usage = (list: LabContainer[]) => {
  const running = list.filter((c) => c.memory !== null);
  if (!running.length) return null;
  const cpu = running.reduce((n, c) => n + (c.cpu ?? 0), 0);
  return `${bytes(running.reduce((n, c) => n + c.memory!, 0))}${cpu >= 0.1 ? ` · ${cpu.toFixed(1)}% CPU` : ''}`;
};

function Row({ s, stale, aside, onMove, onDrag }: { s: LabService; stale: boolean; aside: boolean; onMove: () => void; onDrag: (on: boolean) => void }) {
  const where = aside ? `Move ${s.name} back to the main list` : `Move ${s.name} under the dots`;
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
      <div className="lab-name">
        <Mark status={status} />
        <div style={{ minWidth: 0 }}>
          <span style={{ overflowWrap: 'anywhere' }}>{s.name}</span>
          {!stale && s.problems.map((p, i) => <span key={i} className="small" style={{ display: 'block', overflowWrap: 'anywhere' }}>{p.text}</span>)}
        </div>
      </div>
      <div className="lab-meta small dim">
        <span className="lab-version">
        {s.main && <Version c={s.main} />}
        {s.updateAvailable && <span className="badge">Update available</span>}
        </span>
        <span title={s.main ? new Date(s.main.deployedAt).toLocaleString() : undefined}>{s.main && `Deployed ${timeAgo(s.main.deployedAt)}`}</span>
        <span>{facts.join(' · ')}</span>
      </div>
      <div className="chips lab-links">
        {s.links.map((l) => (
          <a key={l.url} className="chip" draggable={false} href={l.url} target="_blank" rel="noreferrer" title={l.url} aria-label={`${s.name}: ${l.label}`}>
            {l.label}
          </a>
        ))}
      </div>
      <button type="button" className="ibtn bare lab-move" aria-label={where} title={where} onClick={onMove}>
        <Icon name={aside ? 'up' : 'down'} size={16} />
      </button>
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
