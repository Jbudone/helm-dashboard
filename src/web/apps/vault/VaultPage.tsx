import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { VaultConnection, VaultSecret } from '../../../shared/types';
import { api, errorText } from '../../api';
import { useApiMutation } from '../../hooks';
import { ConfirmButton, Icon, Panel } from '../../ui';

type Status = 'ok' | 'soon' | 'overdue';
const LABEL: Record<Status, string> = { ok: 'Healthy', soon: 'Rotate soon', overdue: 'Overdue' };
const TONE: Record<Status, string> = { ok: 'var(--ok)', soon: 'var(--warn)', overdue: 'var(--bad)' };
const MARK: Record<Status, string> = { ok: '●', soon: '▲', overdue: '■' };
const KEY = [['vault']];

export const useConnections = () => useQuery({ queryKey: ['vault', 'connections'], queryFn: () => api<VaultConnection[]>('/vault/connections') });
export const useSecrets = (id: string | undefined, env: string | undefined) =>
  useQuery({
    queryKey: ['vault', 'secrets', id, env],
    queryFn: () => api<VaultSecret[]>(`/vault/connections/${id}/secrets?environment=${encodeURIComponent(env!)}`),
    enabled: !!id && !!env,
    retry: false,
    staleTime: 60_000,
  });

/** Age since the secret last changed, against the connection's rotation window (as in the design: 70% = soon). */
export function rate(secret: VaultSecret, maxAgeDays: number) {
  const days = secret.updatedAt ? Math.floor((Date.now() - secret.updatedAt) / 86_400_000) : null;
  const ratio = days === null ? 0 : days / maxAgeDays;
  const status: Status = ratio >= 1 ? 'overdue' : ratio >= 0.7 ? 'soon' : 'ok';
  return { days, ratio, status };
}

function AddConnection({ onDone }: { onDone: () => void }) {
  const add = useApiMutation((body: object) => api<VaultConnection>('/vault/connections', { body }), KEY);
  const [f, setF] = useState({ name: '', siteUrl: 'https://app.infisical.com', clientId: '', clientSecret: '', projectId: '', environments: 'dev, staging, prod', maxAgeDays: '90' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form
      className="card col"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate(
          { ...f, environments: f.environments.split(',').map((s) => s.trim()).filter(Boolean), maxAgeDays: Number(f.maxAgeDays) || 90 },
          { onSuccess: onDone },
        );
      }}
    >
      <p className="small dim">
        In Infisical, create a machine identity with Universal Auth and give it <strong>read-only</strong> access to the project. Helm lists secret
        names and dates only; it never requests values.
      </p>
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 160px' }}>
          <span>Name</span>
          <input className="input" required maxLength={60} placeholder="e.g. Atlas API" value={f.name} onChange={set('name')} />
        </label>
        <label className="field" style={{ flex: '2 1 240px' }}>
          <span>Infisical address</span>
          <input className="input" required type="url" value={f.siteUrl} onChange={set('siteUrl')} />
        </label>
        <label className="field" style={{ flex: '2 1 240px' }}>
          <span>Project ID</span>
          <input className="input mono" required value={f.projectId} onChange={set('projectId')} />
        </label>
      </div>
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 220px' }}>
          <span>Client ID</span>
          <input className="input mono" required autoComplete="off" value={f.clientId} onChange={set('clientId')} />
        </label>
        <label className="field" style={{ flex: '1 1 220px' }}>
          <span>Client secret</span>
          <input className="input mono" required type="password" autoComplete="off" value={f.clientSecret} onChange={set('clientSecret')} />
        </label>
      </div>
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 220px' }}>
          <span>Environment slugs, comma-separated</span>
          <input className="input mono" required value={f.environments} onChange={set('environments')} />
        </label>
        <label className="field" style={{ width: 170 }}>
          <span>Rotate every (days)</span>
          <input className="input" type="number" min={1} max={3650} required value={f.maxAgeDays} onChange={set('maxAgeDays')} />
        </label>
        <button className="btn primary" disabled={add.isPending}>
          {add.isPending ? 'Connecting…' : 'Connect'}
        </button>
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
      {add.error && <p className="error">{errorText(add.error)}</p>}
    </form>
  );
}

export function VaultPage() {
  const connections = useConnections();
  const list = connections.data ?? [];
  const [connId, setConnId] = useState<string | null>(null);
  const [envPick, setEnvPick] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const remove = useApiMutation((id: string) => api(`/vault/connections/${id}`, { method: 'DELETE' }), KEY);

  const conn = list.find((c) => c.id === connId) ?? list[0];
  const env = conn?.environments.includes(envPick ?? '') ? envPick! : conn?.environments[0];
  const secrets = useSecrets(conn?.id, env);
  const rated = (secrets.data ?? []).map((s) => ({ s, ...rate(s, conn?.maxAgeDays ?? 90) }));
  const count = (st: Status) => rated.filter((r) => r.status === st).length;

  return (
    <Panel
      title="Secrets vault"
      icon="lock"
      tag="Infisical · names only"
      actions={
        <button type="button" className="btn primary" onClick={() => setAdding(true)}>
          <Icon name="plus" size={16} />
          Connect project
        </button>
      }
    >
      {(connections.error || remove.error) && <p className="error">{errorText(connections.error ?? remove.error)}</p>}
      {adding && <AddConnection onDone={() => setAdding(false)} />}
      {connections.isSuccess && list.length === 0 && !adding && (
        <div className="empty">
          <p>No Infisical project connected. Helm will show which secrets exist and how long since each last changed, never their values.</p>
        </div>
      )}

      {conn && env && (
        <>
          <div className="row between wrap">
            <div className="row wrap" style={{ gap: 8 }}>
              {list.length > 1 && (
                <select className="select" style={{ width: 'auto' }} aria-label="Project" value={conn.id} onChange={(e) => setConnId(e.target.value)}>
                  {list.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="segs" role="group" aria-label="Environment">
                {conn.environments.map((e) => (
                  <button key={e} type="button" className={`seg ${e === env ? 'on' : ''}`} aria-pressed={e === env} onClick={() => setEnvPick(e)}>
                    {e}
                  </button>
                ))}
              </div>
            </div>
            <span className="mono small dim">
              {conn.name} / {env} · rotate every {conn.maxAgeDays} d
            </span>
          </div>

          {secrets.error ? (
            <p className="error">{errorText(secrets.error)}</p>
          ) : (
            <>
              <div className="row wrap" style={{ gap: 8 }}>
                {(['ok', 'soon', 'overdue'] as Status[]).map((st) => (
                  <span key={st} className="badge" style={{ color: TONE[st], borderColor: `color-mix(in srgb, ${TONE[st]} 45%, transparent)` }}>
                    {MARK[st]} {count(st)} {LABEL[st].toLowerCase()}
                  </span>
                ))}
              </div>
              <div className="col" style={{ gap: 10 }}>
                {rated.map(({ s, days, ratio, status }) => (
                  <div className="card col" style={{ gap: 8, padding: 12 }} key={s.path + s.key}>
                    <div className="row between wrap" style={{ gap: '6px 10px' }}>
                      <span className="row" style={{ gap: 10, minWidth: 0, alignItems: 'baseline' }}>
                        <span className="mono" style={{ fontWeight: 500, fontSize: 13, overflowWrap: 'anywhere' }}>{s.key}</span>
                        {s.path !== '/' && <span className="mono small dim">{s.path}</span>}
                      </span>
                      <span className="badge" style={{ color: TONE[status], borderColor: `color-mix(in srgb, ${TONE[status]} 45%, transparent)` }}>
                        {MARK[status]} {LABEL[status]}
                      </span>
                    </div>
                    <div className="row" style={{ gap: 10 }}>
                      <div className="meter grow">
                        <i style={{ width: `${Math.max(2, Math.min(100, Math.round(ratio * 100)))}%`, background: TONE[status] }} />
                      </div>
                      <span className="mono small dim" style={{ whiteSpace: 'nowrap' }}>
                        {days === null ? 'age unknown' : `${days} d of ${conn.maxAgeDays} d`}
                        {s.version !== null ? ` · v${s.version}` : ''}
                      </span>
                    </div>
                  </div>
                ))}
                {secrets.isSuccess && rated.length === 0 && <p className="dim">No secrets in this environment.</p>}
              </div>
            </>
          )}
          <div className="row between wrap small dim">
            <span>Age counts from the last change in Infisical. Values are never fetched; reveal and rotate there.</span>
            <ConfirmButton label="Disconnect" confirm={`Disconnect ${conn.name}?`} onConfirm={() => remove.mutate(conn.id)} />
          </div>
        </>
      )}
    </Panel>
  );
}

/** Overview widget: how many secrets in the first environment of each project want rotating. */
export function VaultWidget() {
  const list = useConnections().data ?? [];
  return (
    <Panel
      title="Secrets vault"
      icon="lock"
      tag="Rotation"
      actions={
        <Link to="/vault" className="chip">
          {list.length ? 'Details' : 'Connect'}
        </Link>
      }
    >
      {list.length === 0 ? <p className="dim">No Infisical project connected.</p> : list.map((c) => <WidgetRow key={c.id} conn={c} />)}
    </Panel>
  );
}

function WidgetRow({ conn }: { conn: VaultConnection }) {
  const env = conn.environments[0]!;
  const secrets = useSecrets(conn.id, env);
  const rated = (secrets.data ?? []).map((s) => rate(s, conn.maxAgeDays).status);
  const n = (st: Status) => rated.filter((r) => r === st).length;
  return (
    <div className="table-row">
      <span className="grow ellipsis">
        {conn.name} <span className="mono small dim">/ {env}</span>
      </span>
      {secrets.error ? (
        <span className="badge warn">▲ unreachable</span>
      ) : (
        (['overdue', 'soon', 'ok'] as Status[]).map((st) => (
          <span key={st} className="badge" style={{ color: TONE[st], borderColor: `color-mix(in srgb, ${TONE[st]} 45%, transparent)` }}>
            {MARK[st]} {n(st)} {LABEL[st].toLowerCase()}
          </span>
        ))
      )}
    </div>
  );
}
