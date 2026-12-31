// Everything that feeds the Homelab page, folded away at the bottom once it works.
import { useState } from 'react';
import type { KomodoSummary, UptimeSummary } from '../../../shared/types';
import { api, errorText } from '../../api';
import { useApiMutation } from '../../hooks';
import { timeAgo } from '../../lib/dates';
import { ConfirmButton, CopyButton, Icon, Panel } from '../../ui';
import { KOMODO, type Lab, UPTIME } from './data';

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

function ConnectKomodo({ onDone }: { onDone: () => void }) {
  const connect = useApiMutation((body: object) => api<KomodoSummary>('/homelab/komodo', { method: 'PUT', body }), KOMODO);
  const [f, setF] = useState({ url: '', apiKey: '', apiSecret: '' });
  return (
    <form
      className="card col"
      onSubmit={(e) => {
        e.preventDefault();
        connect.mutate(f, { onSuccess: onDone });
      }}
    >
      <p className="small dim">
        In Komodo, create a <strong>service user</strong> in a group with <strong>Read</strong> on all servers, stacks and deployments, then make an API key for it.
        Helm only reads, but a key from your own account could do more than that.
      </p>
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '2 1 240px' }}>
          <span>Komodo address</span>
          <input className="input" required type="url" placeholder="https://komodo.example.com" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
        </label>
        <label className="field" style={{ flex: '1 1 160px' }}>
          <span>API key</span>
          <input className="input mono" required type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} />
        </label>
        <label className="field" style={{ flex: '1 1 160px' }}>
          <span>API secret</span>
          <input className="input mono" required type="password" autoComplete="off" value={f.apiSecret} onChange={(e) => setF({ ...f, apiSecret: e.target.value })} />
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

const INSTALL = `curl -fsSLo ~/homelab-report.py https://raw.githubusercontent.com/Jbudone/helm-dashboard/main/deploy/homelab-report.py
sudo python3 ~/homelab-report.py install`;
const COMPOSE = `    environment:
      HELM_HOMELAB_REPORT: /homelab/report.json
    volumes:
      - /var/lib/helm-homelab:/homelab:ro`;

/** How to get the server's own report, for the one admin who can. */
export function ReporterSetup() {
  return (
    <div className="card col">
      <p>A small script on the server writes what runs there and how the server is doing to a file that Helm reads. It changes nothing and needs no key.</p>
      <ol className="steps">
        <li>
          On the server Helm runs on, install the script. It runs every minute.
          <pre className="code">{INSTALL}</pre>
          <CopyButton text={INSTALL} label="Copy commands" />
        </li>
        <li>
          Tell it where your Caddy files are in <code className="mono">/etc/helm-homelab.json</code>, so services get their links. The README lists every setting.
        </li>
        <li>
          Add this to Helm in its compose file, then redeploy it.
          <pre className="code">{COMPOSE}</pre>
          <CopyButton text={COMPOSE} label="Copy lines" />
        </li>
      </ol>
    </div>
  );
}

function Connection(props: { name: string; path: string; keys: string[][]; url: string | null | undefined; checkedAt: number | null | undefined; error: string | null; about: string; Form: (p: { onDone: () => void }) => React.ReactNode }) {
  const { name, url, checkedAt, error, Form } = props;
  const [connecting, setConnecting] = useState(false);
  const disconnect = useApiMutation(() => api(props.path, { method: 'DELETE' }), props.keys);
  return (
    <div className="col">
      <div className="table-row">
        <span className="grow" style={{ flexBasis: 200 }}>
          {name}
          <span className="small dim" style={{ display: 'block' }}>{url ? (checkedAt ? `Checked ${timeAgo(checkedAt)}` : 'Connected') : props.about}</span>
        </span>
        {url && (
          <a className="chip" href={url} target="_blank" rel="noreferrer">
            Open
          </a>
        )}
        {!connecting && url !== undefined && (
          <button type="button" className="btn" onClick={() => setConnecting(true)}>
            {url ? 'Change key' : <><Icon name="plus" size={16} /> Connect</>}
          </button>
        )}
        {url && <ConfirmButton label="Disconnect" confirm="Forget the key?" onConfirm={() => disconnect.mutate(undefined)} />}
      </div>
      {error && <p className="error">{error}</p>}
      {connecting && <Form onDone={() => setConnecting(false)} />}
      {disconnect.error && <p className="error">{errorText(disconnect.error)}</p>}
    </div>
  );
}

export function ConnectionsPanel({ lab }: { lab: Lab }) {
  return (
    <Panel title="Connections" icon="settings">
      <details>
        <summary className="dim lab-fold">
          Uptime Kuma: {lab.uptime.data?.url ? 'connected' : 'not connected'} · Komodo: {lab.komodo.data?.url ? 'connected' : 'not connected'}
        </summary>
        <Connection name="Uptime Kuma" path="/homelab/uptime" keys={UPTIME} url={lab.uptime.data?.url} checkedAt={lab.uptime.data?.checkedAt} error={lab.uptime.error} about="Adds uptime, outages and certificates to each service" Form={ConnectUptime} />
        <Connection name="Komodo" path="/homelab/komodo" keys={KOMODO} url={lab.komodo.data?.url} checkedAt={lab.komodo.data?.checkedAt} error={lab.komodo.error} about="Adds available updates and its open alerts" Form={ConnectKomodo} />
      </details>
    </Panel>
  );
}
