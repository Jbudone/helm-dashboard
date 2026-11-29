import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { BurnPeriod, BurnPeriodKey, BurnSummary } from '../../../shared/types';
import { api, errorText } from '../../api';
import { useApiMutation } from '../../hooks';
import { timeAgo, toDateStr, todayStr } from '../../lib/dates';
import { ConfirmButton, CopyButton, Panel } from '../../ui';

// ---- data ------------------------------------------------------------------------

export const useBurn = () =>
  useQuery({
    queryKey: ['codeburn'],
    queryFn: () => api<BurnSummary>(`/codeburn?today=${todayStr()}`),
    refetchInterval: 60_000,
  });

const useForgetDevice = () =>
  useApiMutation((id: string) => api(`/codeburn/devices/${id}`, { method: 'DELETE' }), [['codeburn']]);

// ---- formatting ------------------------------------------------------------------

export function money(amount: number, currency: string, digits = 2) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
  } catch {
    return `${amount.toFixed(digits)} ${currency}`;
  }
}

function compact(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return String(Math.round(n));
}

type Range = 'today' | 'week' | '30days';
const RANGES: { id: Range; label: string; window: string; days: number }[] = [
  { id: 'today', label: 'Today', window: 'today so far', days: 1 },
  { id: 'week', label: '7d', window: 'last 7 days', days: 7 },
  { id: '30days', label: '30d', window: 'last 30 days', days: 30 },
];

/** One entry per calendar day ending today, with zero for days nothing was spent. */
function lastDays(period: BurnPeriod, days: number) {
  const byDate = new Map(period.daily.map((d) => [d.date, d]));
  const out: { date: string; cost: number; calls: number; label: string; long: string }[] = [];
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  for (let i = 0; i < days; i++, d.setDate(d.getDate() + 1)) {
    const date = toDateStr(d);
    const hit = byDate.get(date);
    out.push({
      date,
      cost: hit?.cost ?? 0,
      calls: hit?.calls ?? 0,
      label: days <= 7 ? d.toLocaleDateString(undefined, { weekday: 'short' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      long: d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
    });
  }
  return out;
}

function niceMax(max: number) {
  if (max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 2.5, 5, 10]) if (max <= m * pow) return m * pow;
  return 10 * pow;
}

// ---- pieces ----------------------------------------------------------------------

/** Spend per day: one series, today emphasised. Hover a column for the exact figure; the table below has every value. */
function DailyChart({ period, days, currency }: { period: BurnPeriod; days: number; currency: string }) {
  const bars = lastDays(period, days);
  const top = niceMax(Math.max(...bars.map((b) => b.cost)));
  const [hover, setHover] = useState<number | null>(null);
  const every = days > 7 ? 7 : 1; // weekly ticks on the 30-day view
  const axis = (v: number) => money(v, currency, v % 1 === 0 ? 0 : 2);

  return (
    <div className="card col" style={{ gap: 8 }}>
      <div className="row between wrap">
        <span className="tag">Spend per day</span>
        <span className="row small dim" style={{ gap: 12 }}>
          <span className="row" style={{ gap: 6 }}>
            <i className="key earlier" />
            Earlier
          </span>
          <span className="row" style={{ gap: 6 }}>
            <i className="key" />
            Today
          </span>
        </span>
      </div>
      <div className="chart" role="img" aria-label={`Spend per day over the ${days === 7 ? 'last 7 days' : 'last 30 days'}; values are in the table below`}>
        <div className="chart-y mono">
          <span style={{ top: -7 }}>{axis(top)}</span>
          <span style={{ top: 'calc(50% - 7px)' }}>{axis(top / 2)}</span>
          <span style={{ bottom: -7 }}>{axis(0)}</span>
        </div>
        <div className="grow col" style={{ gap: 8 }}>
          <div className="chart-plot" onMouseLeave={() => setHover(null)}>
            <i className="grid" style={{ top: 0 }} />
            <i className="grid" style={{ top: '50%' }} />
            <i className="grid base" style={{ bottom: 0 }} />
            <div className="chart-bars" style={{ gap: days > 7 ? 2 : 10 }}>
              {bars.map((b, i) => (
                <div key={b.date} className="chart-col" onMouseEnter={() => setHover(i)}>
                  <i className={`bar ${i === bars.length - 1 ? 'now' : ''}`} style={{ height: `${b.cost > 0 ? Math.max(1.5, (b.cost / top) * 100) : 0}%` }} />
                </div>
              ))}
            </div>
            {hover !== null && (
              <div className="tip" style={{ left: `${((hover + 0.5) / bars.length) * 100}%`, ['--shift' as string]: hover < bars.length / 2 ? '0%' : '-100%' }}>
                <span className="dim">{bars[hover]!.long}</span>
                <strong>{money(bars[hover]!.cost, currency)}</strong>
                <span className="dim">{bars[hover]!.calls.toLocaleString()} calls</span>
              </div>
            )}
          </div>
          <div className="chart-x mono" style={{ gap: days > 7 ? 2 : 10 }}>
            {bars.map((b, i) => (
              <span key={b.date}>{(bars.length - 1 - i) % every === 0 ? (i === bars.length - 1 && days > 7 ? 'Today' : b.label) : ''}</span>
            ))}
          </div>
        </div>
      </div>
      <details className="small">
        <summary className="dim">View as table</summary>
        <table className="data">
          <thead>
            <tr>
              <th>Day</th>
              <th>Spend</th>
              <th>Calls</th>
            </tr>
          </thead>
          <tbody>
            {bars.map((b) => (
              <tr key={b.date}>
                <td>{b.long}</td>
                <td className="mono">{money(b.cost, currency)}</td>
                <td className="mono">{b.calls.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function Breakdown({ title, rows, total, currency }: { title: string; rows: { name: string; cost: number }[]; total: number; currency: string }) {
  const top = rows.slice(0, 6);
  const rest = rows.slice(6);
  const list = rest.length ? [...top, { name: `${rest.length} more`, cost: rest.reduce((n, r) => n + r.cost, 0) }] : top;
  const max = Math.max(...list.map((r) => r.cost), 0.000001);
  return (
    <div className="col">
      <span className="tag">{title}</span>
      {list.length === 0 && <p className="dim small">Nothing in this range.</p>}
      {list.map((r) => (
        <div key={r.name} className="col" style={{ gap: 6 }}>
          <div className="row between" style={{ fontSize: 13 }}>
            <span className="ellipsis">{r.name}</span>
            <span className="mono small" style={{ color: 'var(--text-2)', whiteSpace: 'nowrap' }}>
              {money(r.cost, currency)} · {total > 0 ? Math.round((r.cost / total) * 100) : 0}%
            </span>
          </div>
          <div className="meter" style={{ height: 6 }}>
            <i style={{ width: `${(r.cost / max) * 100}%`, background: 'var(--accent)' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function BudgetRing({ data }: { data: BurnSummary }) {
  const budget = data.budget?.monthly ?? null;
  const spent = data.periods.month.cost;
  const now = new Date();
  const month = now.toLocaleDateString(undefined, { month: 'short' });

  if (!budget) {
    return (
      <div className="card col budget" style={{ gap: 4, justifyContent: 'center' }}>
        <span className="tag">{month} so far</span>
        <span className="stat-num" style={{ fontSize: 18 }}>{money(spent, data.currency)}</span>
        <span className="small dim">
          No monthly budget. Set one with <code className="mono">codeburn budget --monthly 500</code>
        </span>
      </div>
    );
  }

  const pct = Math.round((spent / budget) * 100);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const elapsed = now.getDate() - 1 + (now.getHours() + now.getMinutes() / 60) / 24;
  const pace = elapsed > 0.25 ? (spent / elapsed) * daysInMonth : null;
  const over = spent > budget;
  const C = 2 * Math.PI * 46;

  return (
    <div className="card row budget" style={{ gap: 16 }}>
      <svg width="104" height="104" viewBox="0 0 120 120" role="img" aria-label={`${pct} percent of the ${month} budget used`} style={{ flex: 'none' }}>
        <circle cx="60" cy="60" r="46" fill="none" stroke="var(--track)" strokeWidth="10" />
        <circle cx="60" cy="60" r="46" fill="none" stroke={over ? 'var(--bad)' : 'var(--accent)'} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(Math.min(pct, 100) / 100) * C} ${C}`} transform="rotate(-90 60 60)" />
        <text x="60" y="68" textAnchor="middle" fill="var(--text)" fontFamily="var(--font-head)" fontWeight="600" fontSize="26">
          {pct}%
        </text>
      </svg>
      <div className="col" style={{ gap: 4, minWidth: 0 }}>
        <span className="tag">{month} budget</span>
        <span className="stat-num" style={{ fontSize: 16 }}>
          {money(spent, data.currency, 0)} <span className="dim" style={{ fontWeight: 500 }}>/ {money(budget, data.currency, 0)}</span>
        </span>
        <span className="small dim">
          {over ? 'Over budget' : pace !== null ? `On pace for ${money(pace, data.currency, 0)}` : 'Month just started'}
        </span>
      </div>
    </div>
  );
}

function Stats({ data, range }: { data: BurnSummary; range: Range }) {
  const r = RANGES.find((x) => x.id === range)!;
  const p = data.periods[range as BurnPeriodKey];
  const now = new Date();
  const hours = range === 'today' ? Math.max(1, now.getHours() + now.getMinutes() / 60) : r.days * 24;
  const cacheTotal = p.tokens.cacheRead + p.tokens.input + p.tokens.cacheWrite;
  return (
    <div className="stats">
      <div className="card stat">
        <span className="tag">Spend</span>
        <span className="stat-num accent">{money(p.cost, data.currency)}</span>
        <span className="small dim">{r.window}</span>
      </div>
      <div className="card stat">
        <span className="tag">Tokens</span>
        <span className="stat-num">{compact(p.tokens.input + p.tokens.output)}</span>
        <span className="small dim">
          in + out{cacheTotal > 0 ? ` · ${Math.round((p.tokens.cacheRead / cacheTotal) * 100)}% cache hits` : ''}
        </span>
      </div>
      <div className="card stat">
        <span className="tag">Burn rate</span>
        <span className="stat-num">{money(p.cost / hours, data.currency)}</span>
        <span className="small dim">per hour, average</span>
      </div>
    </div>
  );
}

function RangeSwitch({ range, onChange }: { range: Range; onChange: (r: Range) => void }) {
  return (
    <div className="segs" role="group" aria-label="Time range">
      {RANGES.map((r) => (
        <button key={r.id} type="button" className={`seg ${range === r.id ? 'on' : ''}`} aria-pressed={range === r.id} onClick={() => onChange(r.id)}>
          {r.label}
        </button>
      ))}
    </div>
  );
}

function freshness(data: BurnSummary) {
  const latest = Math.max(...data.devices.map((d) => d.receivedAt));
  return `Updated ${timeAgo(latest)} · ${data.devices.length} machine${data.devices.length === 1 ? '' : 's'}`;
}

function Setup() {
  const origin = window.location.origin;
  const install = `mkdir -p ~/.local/bin ~/.config/helm
curl -fsS -o ~/.local/bin/codeburn-push.mjs ${origin}/collectors/codeburn-push.mjs
cat > ~/.config/helm/codeburn.json <<'JSON'
{ "url": "${origin}", "token": "helm_pat_PASTE_YOUR_TOKEN" }
JSON
chmod 600 ~/.config/helm/codeburn.json
node ~/.local/bin/codeburn-push.mjs`;
  const cron = `*/15 * * * * PATH="$HOME/.npm-global/bin:/usr/local/bin:/usr/bin:/bin" node ~/.local/bin/codeburn-push.mjs >/dev/null`;
  return (
    <div className="col" style={{ gap: 10 }}>
      <p>
        CodeBurn reads usage from files on your own machine, so each machine sends its totals here. On every machine where you use AI coding tools:
      </p>
      <ol className="steps">
        <li>
          Create a <strong>read &amp; write</strong> token under <Link to="/settings">Settings → API tokens</Link>.
        </li>
        <li>
          Install the push script and send once (needs Node 18+ and <code className="mono">codeburn</code>):
          <pre className="code">{install}</pre>
          <CopyButton text={install} label="Copy commands" />
        </li>
        <li>
          Keep it fresh with a cron entry (<code className="mono">crontab -e</code>); adjust PATH to where <code className="mono">codeburn</code> lives:
          <pre className="code">{cron}</pre>
          <CopyButton text={cron} label="Copy cron line" />
        </li>
      </ol>
      <p className="dim small">
        Sent: totals, per-day, per-model and per-project figures (project names, never folder paths) and your CodeBurn budgets. Add{' '}
        <code className="mono">--dry-run</code> to see the exact payload without sending it.
      </p>
    </div>
  );
}

// ---- page & widget ---------------------------------------------------------------

export function BurnPage() {
  const burn = useBurn();
  const forget = useForgetDevice();
  const [range, setRange] = useState<Range>('week');
  const data = burn.data;
  const connected = !!data && data.devices.length > 0;
  const p = data?.periods[range];

  return (
    <Panel
      title="Code burn"
      icon="flame"
      tag={connected ? freshness(data) : 'CodeBurn'}
      actions={connected ? <RangeSwitch range={range} onChange={setRange} /> : undefined}
    >
      {burn.error && <p className="error">{errorText(burn.error)}</p>}
      {data && !connected && (
        <div className="card col">
          <span className="badge warn" style={{ alignSelf: 'flex-start' }}>
            No machines connected yet
          </span>
          <Setup />
        </div>
      )}
      {connected && p && (
        <>
          {data.mixedCurrency && <p className="error">Your machines report in different currencies, so totals mix them. Set the same one with `codeburn currency`.</p>}
          <div className="burn-top">
            <Stats data={data} range={range} />
            <BudgetRing data={data} />
          </div>
          {range !== 'today' && <DailyChart period={p} days={range === 'week' ? 7 : 30} currency={data.currency} />}
          <div className="breakdowns">
            <Breakdown title="By model" rows={p.models} total={p.cost} currency={data.currency} />
            <Breakdown title="By project" rows={p.projects} total={p.cost} currency={data.currency} />
          </div>

          <div className="col" style={{ gap: 4 }}>
            <span className="tag">Machines</span>
            {data.devices.map((d) => {
              const stale = Date.now() - d.receivedAt > 24 * 3600 * 1000;
              return (
                <div className="table-row" key={d.id}>
                  <span className="grow">
                    {d.name}
                    <span className="small dim" style={{ display: 'block' }}>
                      Last push {timeAgo(d.receivedAt)}
                      {d.codeburnVersion ? ` · CodeBurn ${d.codeburnVersion}` : ''}
                    </span>
                  </span>
                  <span className={`badge ${stale ? 'warn' : 'ok'}`}>{stale ? 'stale' : 'reporting'}</span>
                  <ConfirmButton label="Forget" confirm="Forget this machine?" onConfirm={() => forget.mutate(d.id)} />
                </div>
              );
            })}
            {forget.error && <p className="error">{errorText(forget.error)}</p>}
          </div>
          <details>
            <summary style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>Connect another machine</summary>
            <Setup />
          </details>
        </>
      )}
    </Panel>
  );
}

/** Overview widget: the headline figures and the last seven days. */
export function BurnWidget() {
  const burn = useBurn();
  const data = burn.data;
  const connected = !!data && data.devices.length > 0;
  return (
    <Panel
      title="Code burn"
      icon="flame"
      tag={connected ? freshness(data) : 'CodeBurn'}
      actions={
        <Link to="/codeburn" className="chip">
          {connected ? 'Details' : 'Connect'}
        </Link>
      }
    >
      {burn.error && <p className="error">{errorText(burn.error)}</p>}
      {data && !connected && <p className="dim">No machines are sending CodeBurn data yet.</p>}
      {connected && (
        <>
          <Stats data={data} range="week" />
          <DailyChart period={data.periods.week} days={7} currency={data.currency} />
        </>
      )}
    </Panel>
  );
}
