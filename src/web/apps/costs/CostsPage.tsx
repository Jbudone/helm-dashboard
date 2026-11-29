import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CostKind, CostSource } from '../../../shared/types';
import { api, errorText } from '../../api';
import { useApiMutation } from '../../hooks';
import { timeAgo } from '../../lib/dates';
import { ConfirmButton, Icon, Panel } from '../../ui';
import { money } from '../codeburn/BurnPage';

const KINDS: Record<CostKind, { label: string; shows: string; keyHint: string }> = {
  anthropic: { label: 'Anthropic', shows: 'Month-to-date spend', keyHint: 'Admin API key (sk-ant-admin…), created in the Claude Console by an organization admin' },
  openai: { label: 'OpenAI', shows: 'Month-to-date spend', keyHint: 'Admin key from platform.openai.com → Settings → Admin keys' },
  openrouter: { label: 'OpenRouter', shows: 'Credits remaining', keyHint: 'Management key (ordinary keys are refused for credit lookups)' },
  manual: { label: 'Manual entry', shows: 'Whatever you enter', keyHint: '' },
};
const LOW_BALANCE = 5;
const KEY = [['costs']];

export const useCosts = () => useQuery({ queryKey: ['costs'], queryFn: () => api<CostSource[]>('/costs'), refetchInterval: 300_000 });
const useRefresh = () => useApiMutation(() => api<CostSource[]>('/costs/refresh', { method: 'POST' }), KEY);

const num = (s: string) => (s.trim() === '' ? null : Number(s));

function AddSource({ onDone }: { onDone: () => void }) {
  const add = useApiMutation((body: object) => api<CostSource>('/costs', { body }), KEY);
  const [kind, setKind] = useState<CostKind>('anthropic');
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [balance, setBalance] = useState('');
  const [spend, setSpend] = useState('');
  const [note, setNote] = useState('');
  const meta = KINDS[kind];
  return (
    <form
      className="card col"
      onSubmit={(e) => {
        e.preventDefault();
        const body = kind === 'manual' ? { kind, name, balance: num(balance), monthSpend: num(spend), note } : { kind, name: name || meta.label, key };
        add.mutate(body, { onSuccess: onDone });
      }}
    >
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ width: 170 }}>
          <span>Provider</span>
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as CostKind)}>
            {(Object.keys(KINDS) as CostKind[]).map((k) => (
              <option key={k} value={k}>
                {KINDS[k].label}
              </option>
            ))}
          </select>
        </label>
        <label className="field" style={{ flex: '1 1 160px' }}>
          <span>Name</span>
          <input className="input" value={name} maxLength={60} required={kind === 'manual'} placeholder={kind === 'manual' ? 'e.g. Fal' : meta.label} onChange={(e) => setName(e.target.value)} />
        </label>
        {kind === 'manual' ? (
          <>
            <label className="field" style={{ width: 130 }}>
              <span>Balance (USD)</span>
              <input className="input" inputMode="decimal" type="number" step="0.01" value={balance} onChange={(e) => setBalance(e.target.value)} />
            </label>
            <label className="field" style={{ width: 150 }}>
              <span>Spent this month</span>
              <input className="input" inputMode="decimal" type="number" step="0.01" value={spend} onChange={(e) => setSpend(e.target.value)} />
            </label>
            <label className="field" style={{ flex: '1 1 160px' }}>
              <span>Note</span>
              <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            </label>
          </>
        ) : (
          <label className="field" style={{ flex: '2 1 260px' }}>
            <span>Key</span>
            <input className="input mono" type="password" autoComplete="off" required minLength={8} value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
        )}
        <button className="btn primary" disabled={add.isPending}>
          {add.isPending ? 'Checking…' : 'Add'}
        </button>
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
      {kind !== 'manual' && (
        <p className="small dim">
          {meta.shows}. {meta.keyHint}. The key is encrypted on the server and never shown again.
        </p>
      )}
      {add.error && <p className="error">{errorText(add.error)}</p>}
    </form>
  );
}

function SourceCard({ source }: { source: CostSource }) {
  const patch = useApiMutation((body: object) => api<CostSource>(`/costs/${source.id}`, { method: 'PATCH', body }), KEY);
  const remove = useApiMutation(() => api(`/costs/${source.id}`, { method: 'DELETE' }), KEY);
  const [editing, setEditing] = useState(false);
  const [balance, setBalance] = useState(source.balance?.toString() ?? '');
  const [spend, setSpend] = useState(source.monthSpend?.toString() ?? '');
  const [key, setKey] = useState('');
  const low = source.balance !== null && source.balance < LOW_BALANCE;
  const manual = source.kind === 'manual';

  return (
    <div className="card col cost">
      <div className="row" style={{ gap: 8 }}>
        <h3 className="grow ellipsis">{source.name}</h3>
        <span className="badge">{KINDS[source.kind].label}</span>
      </div>
      <div className="row wrap" style={{ gap: '8px 24px' }}>
        <div className="col" style={{ gap: 2 }}>
          <span className="tag">This month</span>
          <span className="stat-num">{source.monthSpend === null ? '—' : money(source.monthSpend, 'USD')}</span>
        </div>
        <div className="col" style={{ gap: 2 }}>
          <span className="tag">Remaining</span>
          <span className="stat-num">{source.balance === null ? '—' : money(source.balance, 'USD')}</span>
        </div>
      </div>
      {low && <span className="badge warn" style={{ alignSelf: 'flex-start' }}>▲ Low balance</span>}
      {source.error && <p className="error">Could not read this provider: {source.error}</p>}
      {source.note && <p className="small dim">{source.note}</p>}

      {editing && (
        <form
          className="row wrap"
          style={{ alignItems: 'flex-end', gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            patch.mutate(manual ? { balance: num(balance), monthSpend: num(spend) } : { key }, { onSuccess: () => (setEditing(false), setKey('')) });
          }}
        >
          {manual ? (
            <>
              <label className="field" style={{ flex: '1 1 110px' }}>
                <span>Balance</span>
                <input className="input" type="number" step="0.01" value={balance} onChange={(e) => setBalance(e.target.value)} />
              </label>
              <label className="field" style={{ flex: '1 1 110px' }}>
                <span>This month</span>
                <input className="input" type="number" step="0.01" value={spend} onChange={(e) => setSpend(e.target.value)} />
              </label>
            </>
          ) : (
            <label className="field" style={{ flex: '1 1 200px' }}>
              <span>Replace key</span>
              <input className="input mono" type="password" autoComplete="off" required minLength={8} value={key} onChange={(e) => setKey(e.target.value)} />
            </label>
          )}
          <button className="btn primary" disabled={patch.isPending}>
            Save
          </button>
        </form>
      )}
      {(patch.error || remove.error) && <p className="error">{errorText(patch.error ?? remove.error)}</p>}

      <div className="row between wrap small dim">
        <span>{source.fetchedAt ? `${manual ? 'Edited' : 'Read'} ${timeAgo(source.fetchedAt)}` : 'Not read yet'}</span>
        <span className="row" style={{ gap: 6 }}>
          <button type="button" className="btn" onClick={() => setEditing(!editing)}>
            {editing ? 'Close' : manual ? 'Edit' : 'Change key'}
          </button>
          <ConfirmButton label="Remove" confirm="Remove?" onConfirm={() => remove.mutate(undefined)} />
        </span>
      </div>
    </div>
  );
}

function totals(sources: CostSource[]) {
  const spend = sources.filter((s) => s.monthSpend !== null);
  const balances = sources.filter((s) => s.balance !== null);
  return {
    spend: spend.length ? spend.reduce((n, s) => n + s.monthSpend!, 0) : null,
    balance: balances.length ? balances.reduce((n, s) => n + s.balance!, 0) : null,
    low: balances.filter((s) => s.balance! < LOW_BALANCE),
  };
}

export function CostsPage() {
  const costs = useCosts();
  const refresh = useRefresh();
  const [adding, setAdding] = useState(false);
  const sources = costs.data ?? [];
  const t = totals(sources);

  // Re-read providers once when the page opens with stale figures.
  const refreshed = useRef(false);
  useEffect(() => {
    if (refreshed.current || !costs.data) return;
    refreshed.current = true;
    if (costs.data.some((s) => s.kind !== 'manual' && (!s.fetchedAt || Date.now() - s.fetchedAt > 30 * 60_000))) refresh.mutate(undefined);
  }, [costs.data]);

  return (
    <Panel
      title="API costs"
      icon="coin"
      tag={refresh.isPending ? 'Reading providers…' : 'USD'}
      actions={
        <>
          <button type="button" className="btn" disabled={refresh.isPending || sources.length === 0} onClick={() => refresh.mutate(undefined)}>
            Refresh
          </button>
          <button type="button" className="btn primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} />
            Add provider
          </button>
        </>
      }
    >
      {(costs.error || refresh.error) && <p className="error">{errorText(costs.error ?? refresh.error)}</p>}
      {adding && <AddSource onDone={() => setAdding(false)} />}
      {sources.length > 0 && (
        <div className="stats">
          <div className="card stat">
            <span className="tag">Spent this month</span>
            <span className="stat-num accent">{t.spend === null ? '—' : money(t.spend, 'USD')}</span>
            <span className="small dim">across providers that report spend</span>
          </div>
          <div className="card stat">
            <span className="tag">Credit remaining</span>
            <span className="stat-num">{t.balance === null ? '—' : money(t.balance, 'USD')}</span>
            <span className="small dim">{t.low.length ? `▲ Low: ${t.low.map((s) => s.name).join(', ')}` : 'across providers that report a balance'}</span>
          </div>
        </div>
      )}
      {costs.isSuccess && sources.length === 0 && !adding ? (
        <div className="empty">
          <p>No providers yet. Add Anthropic, OpenAI or OpenRouter with a key, or keep a manual entry for anything else.</p>
        </div>
      ) : (
        <div className="project-grid">
          {sources.map((s) => (
            <SourceCard key={s.id} source={s} />
          ))}
        </div>
      )}
    </Panel>
  );
}

export function CostsWidget() {
  const sources = useCosts().data ?? [];
  const t = totals(sources);
  return (
    <Panel
      title="API costs"
      icon="coin"
      tag="This month"
      actions={
        <Link to="/costs" className="chip">
          {sources.length ? 'Details' : 'Add provider'}
        </Link>
      }
    >
      {sources.length === 0 ? (
        <p className="dim">No providers yet.</p>
      ) : (
        <>
          <div className="stats">
            <div className="card stat">
              <span className="tag">Spent</span>
              <span className="stat-num accent">{t.spend === null ? '—' : money(t.spend, 'USD')}</span>
            </div>
            <div className="card stat">
              <span className="tag">Remaining</span>
              <span className="stat-num">{t.balance === null ? '—' : money(t.balance, 'USD')}</span>
            </div>
          </div>
          <div>
            {sources.map((s) => (
              <div className="table-row" key={s.id}>
                <span className="grow ellipsis">{s.name}</span>
                {s.error && <span className="badge warn">▲ error</span>}
                {s.balance !== null && s.balance < LOW_BALANCE && <span className="badge warn">▲ low</span>}
                <span className="mono small dim" style={{ whiteSpace: 'nowrap' }}>
                  {s.monthSpend !== null ? `${money(s.monthSpend, 'USD')} spent` : ''}
                  {s.monthSpend !== null && s.balance !== null ? ' · ' : ''}
                  {s.balance !== null ? `${money(s.balance, 'USD')} left` : ''}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </Panel>
  );
}
