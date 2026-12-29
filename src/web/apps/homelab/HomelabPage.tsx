import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { LabLink, MonitorStatus, UptimeMonitor, UptimeSummary } from '../../../shared/types';
import { api, errorText } from '../../api';
import { useApiMutation } from '../../hooks';
import { timeAgo } from '../../lib/dates';
import { ConfirmButton, Icon, Panel } from '../../ui';

const STATUS: Record<MonitorStatus, { label: string; mark: string; color: string }> = {
  up: { label: 'Up', mark: '●', color: 'var(--ok)' },
  down: { label: 'Down', mark: '■', color: 'var(--bad)' },
  pending: { label: 'Checking', mark: '▲', color: 'var(--warn)' },
  maintenance: { label: 'Maintenance', mark: '○', color: 'var(--dim)' },
};
const CERT_SOON = 14;
const LINKS = [['homelab', 'links']];
const UPTIME = [['homelab', 'uptime']];

const useLinks = () => useQuery({ queryKey: LINKS[0]!, queryFn: () => api<LabLink[]>('/homelab/links') });

/** Statuses are dropped when Helm itself stops answering, so an open tab never shows old ones as current. */
function useUptime() {
  const query = useQuery({ queryKey: UPTIME[0]!, queryFn: () => api<UptimeSummary>('/homelab/uptime'), refetchInterval: 60_000 });
  const error = query.error ? errorText(query.error) : (query.data?.error ?? null);
  return { data: query.data, error, monitors: error ? [] : (query.data?.monitors ?? []) };
}

const percent = (ratio: number) => `${(Math.floor(ratio * 10_000) / 100).toFixed(ratio === 1 ? 0 : 2)}%`;

const upCount = (monitors: UptimeMonitor[]) => `${monitors.filter((m) => m.status === 'up').length} of ${monitors.length} up`;

function Badge({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="badge" style={{ color, borderColor: `color-mix(in srgb, ${color} 45%, transparent)` }}>
      {children}
    </span>
  );
}

// ---- uptime ------------------------------------------------------------------

function ConnectUptime({ onDone }: { onDone: () => void }) {
  const connect = useApiMutation((body: object) => api<UptimeSummary>('/homelab/uptime', { method: 'PUT', body }), UPTIME);
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  return (
    <form
      className="card col"
      onSubmit={(e) => {
        e.preventDefault();
        connect.mutate({ url, apiKey }, { onSuccess: onDone });
      }}
    >
      <p className="small dim">
        In Uptime Kuma, open <strong>Settings → API Keys</strong> and add a key. Helm uses it only to read the status of your monitors.
      </p>
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '2 1 240px' }}>
          <span>Uptime Kuma address</span>
          <input className="input" required type="url" placeholder="https://uptime.example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="field" style={{ flex: '1 1 200px' }}>
          <span>API key</span>
          <input className="input mono" required type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </label>
        <button className="btn primary" disabled={connect.isPending}>
          {connect.isPending ? 'Connecting…' : 'Connect'}
        </button>
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
      {connect.error && <p className="error">{errorText(connect.error)}</p>}
    </form>
  );
}

function MonitorRow({ m }: { m: UptimeMonitor }) {
  const facts = [
    m.responseMs !== null && `${Math.round(m.responseMs)} ms`,
    m.uptimeDay !== null && `${percent(m.uptimeDay)} in 24 h`,
    m.uptimeMonth !== null && `${percent(m.uptimeMonth)} in 30 d`,
  ].filter(Boolean);
  const { label, mark, color } = STATUS[m.status];
  return (
    <div className="table-row">
      <span className="grow" style={{ flexBasis: 180, overflowWrap: 'anywhere' }}>{m.name}</span>
      <span className="small dim">{facts.join(' · ')}</span>
      {m.certDays !== null && m.certDays <= CERT_SOON && (
        <Badge color="var(--warn)">▲ {m.certDays <= 0 ? 'Certificate expired' : `Certificate: ${Math.floor(m.certDays)} d left`}</Badge>
      )}
      <Badge color={color}>
        <span aria-hidden="true">{mark}</span> {label}
      </Badge>
    </div>
  );
}

function UptimePanel() {
  const { data, error, monitors } = useUptime();
  const [connecting, setConnecting] = useState(false);
  const disconnect = useApiMutation(() => api('/homelab/uptime', { method: 'DELETE' }), UPTIME);
  return (
    <Panel
      title="Uptime"
      icon="server"
      tag={monitors.length ? upCount(monitors) : undefined}
      actions={
        data?.url ? (
          <a className="chip" href={data.url} target="_blank" rel="noreferrer">
            Open Uptime Kuma
          </a>
        ) : (
          data && !connecting && (
            <button type="button" className="btn primary" onClick={() => setConnecting(true)}>
              <Icon name="plus" size={16} />
              Connect Uptime Kuma
            </button>
          )
        )
      }
    >
      {error && <p className="error">{error}</p>}
      {connecting && <ConnectUptime onDone={() => setConnecting(false)} />}
      {data && !data.url && !connecting && <div className="empty"><p>Connect Uptime Kuma to see what is up, what is down and how reliable it has been.</p></div>}
      {data?.url && (
        <>
          {!error && monitors.length === 0 && <p className="dim">Uptime Kuma has no active monitors.</p>}
          {monitors.length > 0 && <div>{monitors.map((m, i) => <MonitorRow key={i} m={m} />)}</div>}
          <div className="row between wrap small dim">
            <span>{data.checkedAt && `Checked ${timeAgo(data.checkedAt)}`}</span>
            <div className="row wrap" style={{ gap: 8 }}>
              {!connecting && (
                <button type="button" className="btn" onClick={() => setConnecting(true)}>
                  Change key
                </button>
              )}
              <ConfirmButton label="Disconnect" confirm="Forget the key?" onConfirm={() => disconnect.mutate(undefined)} />
            </div>
          </div>
        </>
      )}
      {disconnect.error && <p className="error">{errorText(disconnect.error)}</p>}
    </Panel>
  );
}

// ---- links -------------------------------------------------------------------

function LinkForm({ link, groups, onDone }: { link?: LabLink; groups: string[]; onDone: () => void }) {
  const save = useApiMutation(
    (body: object) => (link ? api<LabLink>(`/homelab/links/${link.id}`, { method: 'PATCH', body }) : api<LabLink>('/homelab/links', { body })),
    LINKS,
  );
  const remove = useApiMutation(() => api(`/homelab/links/${link!.id}`, { method: 'DELETE' }), LINKS);
  const [f, setF] = useState({ name: link?.name ?? '', url: link?.url ?? '', group: link?.group ?? '', pinned: link?.pinned ?? false });
  const error = save.error ?? remove.error;
  return (
    <form
      className="card col"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(f, { onSuccess: onDone });
      }}
    >
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 150px' }}>
          <span>Name</span>
          <input className="input" required maxLength={60} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        <label className="field" style={{ flex: '2 1 240px' }}>
          <span>Address</span>
          <input className="input" required type="url" placeholder="https://" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
        </label>
        <label className="field" style={{ flex: '1 1 130px' }}>
          <span>Group (optional)</span>
          <input className="input" maxLength={40} list="lab-groups" value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} />
          <datalist id="lab-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
        </label>
      </div>
      <div className="row between wrap">
        <label className="row small" style={{ gap: 8, minHeight: 44 }}>
          <input type="checkbox" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} />
          Show on Overview
        </label>
        <div className="row wrap" style={{ gap: 8 }}>
          {link && <ConfirmButton label="Delete" confirm="Delete link?" onConfirm={() => remove.mutate(undefined, { onSuccess: onDone })} />}
          <button type="button" className="btn ghost" onClick={onDone}>
            Cancel
          </button>
          <button className="btn primary" disabled={save.isPending}>
            Save
          </button>
        </div>
      </div>
      {error && <p className="error">{errorText(error)}</p>}
    </form>
  );
}

const LinkChip = ({ link }: { link: LabLink }) => (
  <a className="chip" href={link.url} target="_blank" rel="noreferrer" title={link.url} style={{ maxWidth: '100%' }}>
    <span className="ellipsis">{link.name}</span>
  </a>
);

function LinksPanel() {
  const query = useLinks();
  const links = query.data ?? [];
  const groups = [...new Set(links.map((l) => l.group))];
  const [managing, setManaging] = useState(false);
  const [form, setForm] = useState<LabLink | 'new' | null>(null);
  const names = groups.filter(Boolean);
  return (
    <Panel
      title="Links"
      icon="link"
      actions={
        <>
          {links.length > 0 && (
            <button type="button" className={`chip ${managing ? 'on' : ''}`} aria-pressed={managing} onClick={() => { setManaging(!managing); setForm(null); }}>
              {managing ? 'Done' : 'Edit'}
            </button>
          )}
          <button type="button" className="btn primary" onClick={() => setForm('new')}>
            <Icon name="plus" size={16} />
            Add link
          </button>
        </>
      }
    >
      {query.error && <p className="error">{errorText(query.error)}</p>}
      {form === 'new' && <LinkForm groups={names} onDone={() => setForm(null)} />}
      {query.isSuccess && links.length === 0 && form !== 'new' && <div className="empty"><p>Add the services you run, so they are one click away.</p></div>}
      {groups.map((g) => (
        <section key={g} className="col" style={{ gap: 8 }} aria-label={g || 'Links'}>
          {g && <h3>{g}</h3>}
          {managing ? (
            <div>
              {links.filter((l) => l.group === g).map((l) =>
                form !== 'new' && form?.id === l.id ? (
                  <LinkForm key={l.id} link={l} groups={names} onDone={() => setForm(null)} />
                ) : (
                  <div className="table-row" key={l.id}>
                    <span className="grow" style={{ flexBasis: 180, overflowWrap: 'anywhere' }}>
                      {l.name}
                      <span className="small dim" style={{ display: 'block' }}>{l.url}</span>
                    </span>
                    {l.pinned && <span className="badge">On Overview</span>}
                    <button type="button" className="btn" aria-label={`Edit ${l.name}`} onClick={() => setForm(l)}>
                      Edit
                    </button>
                  </div>
                ),
              )}
            </div>
          ) : (
            <div className="chips">{links.filter((l) => l.group === g).map((l) => <LinkChip key={l.id} link={l} />)}</div>
          )}
        </section>
      ))}
    </Panel>
  );
}

export function HomelabPage() {
  return (
    <>
      <UptimePanel />
      <LinksPanel />
    </>
  );
}

/** Overview widget: how many services are up, which aren't, and the pinned links. */
export function HomelabWidget() {
  const { data, error, monitors } = useUptime();
  const pinned = (useLinks().data ?? []).filter((l) => l.pinned);
  const trouble = monitors.filter((m) => m.status === 'down' || m.status === 'pending');
  return (
    <Panel title="Homelab" icon="server" tag={monitors.length ? upCount(monitors) : undefined} actions={<Link to="/homelab" className="chip">Details</Link>}>
      {error && <p className="error">{error}</p>}
      {data && !data.url && pinned.length === 0 && <p className="dim">Connect Uptime Kuma or pin a few links to see them here.</p>}
      {monitors.length > 0 && trouble.length === 0 && <p className="dim">Nothing is down.</p>}
      {trouble.length > 0 && <div>{trouble.map((m, i) => <MonitorRow key={i} m={m} />)}</div>}
      {pinned.length > 0 && <div className="chips">{pinned.map((l) => <LinkChip key={l.id} link={l} />)}</div>}
    </Panel>
  );
}
