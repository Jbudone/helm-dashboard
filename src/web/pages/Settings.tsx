import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Me } from '../../shared/types';
import { api, errorText } from '../api';
import { availableApps, enabledApps } from '../apps/registry';
import {
  useCreateInvite,
  useCreateToken,
  useDeleteInvite,
  useInvites,
  useRevokeToken,
  useSaveSettings,
  useTokens,
  useUser,
} from '../hooks';
import { timeAgo } from '../lib/dates';
import { THEMES, themeDef } from '../lib/themes';
import { ConfirmButton, CopyButton, Icon, Panel } from '../ui';

function Appearance() {
  const me = useUser();
  const save = useSaveSettings();
  const s = me.settings;
  const current = themeDef(s.theme);
  const accent = (s.accent ?? current.accents[0]!).toLowerCase();

  return (
    <Panel title="Appearance" icon="eye" tag="Theme">
      <div className="theme-grid" role="group" aria-label="Theme">
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`theme-card ${s.theme === t.id ? 'on' : ''}`}
            aria-pressed={s.theme === t.id}
            onClick={() => save.mutate({ ...s, theme: t.id, accent: null })}
          >
            <span className="theme-swatch" style={{ background: t.preview.bg }}>
              <i style={{ width: '45%', background: t.accents[0] }} />
              <i style={{ width: '80%', background: t.preview.panel, outline: `1px solid ${t.preview.text}33` }} />
              <i style={{ width: '60%', background: t.preview.text, opacity: 0.7 }} />
            </span>
            <span style={{ fontWeight: 600 }}>{t.name}</span>
            <span className="small dim">{t.note}</span>
          </button>
        ))}
      </div>
      <div className="field">
        <span id="accent-label">Accent</span>
        <div className="swatches" role="group" aria-labelledby="accent-label">
          {current.accents.map((c, i) => (
            <button
              key={c}
              type="button"
              className={`swatch ${accent === c ? 'on' : ''}`}
              aria-label={`Accent ${c}`}
              aria-pressed={accent === c}
              onClick={() => save.mutate({ ...s, accent: i === 0 ? null : c })}
            >
              <i style={{ background: c }} />
            </button>
          ))}
          <label className="swatch" title="Custom accent">
            <span className="sr-only">Custom accent color</span>
            <input
              type="color"
              value={accent}
              style={{ width: 26, height: 26, padding: 0, border: 0, background: 'none' }}
              onChange={(e) => save.mutate({ ...s, accent: e.target.value })}
            />
          </label>
        </div>
      </div>
      {save.error && <p className="error">{errorText(save.error)}</p>}
    </Panel>
  );
}

function Apps() {
  const me = useUser();
  const save = useSaveSettings();
  const enabled = enabledApps(me);
  const enabledIds = enabled.map((a) => a.id);
  const disabled = availableApps(me).filter((a) => !enabledIds.includes(a.id));
  const set = (ids: string[]) => save.mutate({ ...me.settings, apps: ids });
  const move = (i: number, by: -1 | 1) => {
    const next = [...enabledIds];
    const [id] = next.splice(i, 1);
    next.splice(i + by, 0, id!);
    set(next);
  };

  return (
    <Panel title="Apps" icon="home" tag="Menu">
      <p className="dim small">Choose which apps appear in your menu and Overview, and in what order. This only affects your account.</p>
      <div>
        {enabled.map((a, i) => (
          <div className="table-row" key={a.id}>
            <Icon name={a.icon} />
            <span className="grow">
              {a.name} {a.planned && <span className="badge warn">planned</span>}
              <span className="small dim" style={{ display: 'block' }}>{a.blurb}</span>
            </span>
            <button type="button" className="ibtn" aria-label={`Move ${a.name} up`} disabled={i === 0} onClick={() => move(i, -1)}>
              <Icon name="up" />
            </button>
            <button type="button" className="ibtn" aria-label={`Move ${a.name} down`} disabled={i === enabled.length - 1} onClick={() => move(i, 1)}>
              <Icon name="down" />
            </button>
            <button type="button" className="btn" onClick={() => set(enabledIds.filter((id) => id !== a.id))}>
              Hide
            </button>
          </div>
        ))}
        {disabled.map((a) => (
          <div className="table-row" key={a.id} style={{ opacity: 0.6 }}>
            <Icon name={a.icon} />
            <span className="grow">{a.name}</span>
            <button type="button" className="btn" onClick={() => set([...enabledIds, a.id])}>
              Show
            </button>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function Profile() {
  const me = useUser();
  const qc = useQueryClient();
  const [displayName, setDisplayName] = useState(me.displayName);
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [state, setState] = useState<{ error?: string; ok?: string; busy?: boolean }>({});

  const submit = async (body: object, ok: string) => {
    setState({ busy: true });
    try {
      qc.setQueryData(['me'], await api<Me>('/me', { method: 'PATCH', body }));
      setCurrent('');
      setNew('');
      setState({ ok });
    } catch (e) {
      setState({ error: errorText(e) });
    }
  };
  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' });
    qc.clear();
    window.location.assign('/login');
  };

  return (
    <Panel
      title="Account"
      icon="users"
      tag={`@${me.username}${me.role === 'admin' ? ' · admin' : ''}`}
      actions={
        <button type="button" className="btn" onClick={signOut}>
          Sign out
        </button>
      }
    >
      <form className="row wrap" style={{ alignItems: 'flex-end' }} onSubmit={(e) => (e.preventDefault(), submit({ displayName }, 'Name updated'))}>
        <label className="field grow" style={{ flex: '1 1 200px' }}>
          <span>Display name</span>
          <input className="input" value={displayName} maxLength={60} required onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <button className="btn" disabled={state.busy || displayName === me.displayName}>
          Save
        </button>
      </form>
      <form className="row wrap" style={{ alignItems: 'flex-end' }} onSubmit={(e) => (e.preventDefault(), submit({ currentPassword, newPassword }, 'Password changed; other sessions were signed out'))}>
        <label className="field" style={{ flex: '1 1 160px' }}>
          <span>Current password</span>
          <input className="input" type="password" autoComplete="current-password" required value={currentPassword} onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <label className="field" style={{ flex: '1 1 160px' }}>
          <span>New password (10+ characters)</span>
          <input className="input" type="password" autoComplete="new-password" required minLength={10} value={newPassword} onChange={(e) => setNew(e.target.value)} />
        </label>
        <button className="btn" disabled={state.busy}>
          Change
        </button>
      </form>
      {state.error && <p className="error">{state.error}</p>}
      {state.ok && <p className="small" style={{ color: 'var(--ok)' }} role="status">{state.ok}</p>}
    </Panel>
  );
}

function Tokens() {
  const tokens = useTokens();
  const create = useCreateToken();
  const revoke = useRevokeToken();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'read' | 'write'>('write');
  const [fresh, setFresh] = useState<string | null>(null);
  const origin = window.location.origin;
  const shown = fresh ?? 'helm_pat_…';

  return (
    <Panel title="API tokens" icon="lock" tag="Agents">
      <p className="dim small">
        A token lets an agent (Hermes, scripts, MCP clients) read and change your data as you, including projects and pads shared with you.
        Read-only tokens cannot change anything.
      </p>
      <form
        className="row wrap"
        style={{ alignItems: 'flex-end' }}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(
            { name, scope },
            {
              onSuccess: (t) => {
                setFresh(t.token);
                setName('');
              },
            },
          );
        }}
      >
        <label className="field" style={{ flex: '1 1 180px' }}>
          <span>Token name</span>
          <input className="input" placeholder="e.g. Hermes" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field" style={{ width: 150 }}>
          <span>Access</span>
          <select className="select" value={scope} onChange={(e) => setScope(e.target.value as 'read' | 'write')}>
            <option value="write">Read & write</option>
            <option value="read">Read-only</option>
          </select>
        </label>
        <button className="btn primary" disabled={create.isPending}>
          Create token
        </button>
      </form>

      {fresh && (
        <div className="card col" style={{ gap: 10, borderColor: 'var(--accent)' }} role="status">
          <span style={{ fontWeight: 600 }}>Copy this token now. It will not be shown again.</span>
          <pre className="code wrap">{fresh}</pre>
          <div className="row">
            <CopyButton text={fresh} label="Copy token" />
            <button type="button" className="btn ghost" onClick={() => setFresh(null)}>
              Done
            </button>
          </div>
        </div>
      )}

      <div>
        {(tokens.data ?? []).map((t) => (
          <div className="table-row" key={t.id}>
            <span className="grow">
              {t.name} <span className="mono small dim">{t.prefix}…</span>
              <span className="small dim" style={{ display: 'block' }}>
                {t.lastUsedAt ? `Last used ${timeAgo(t.lastUsedAt)}` : 'Never used'} · created {timeAgo(t.createdAt)}
              </span>
            </span>
            <span className={`badge ${t.scope === 'write' ? 'warn' : 'ok'}`}>{t.scope === 'write' ? 'read & write' : 'read-only'}</span>
            <ConfirmButton label="Revoke" confirm="Revoke?" onConfirm={() => revoke.mutate(t.id)} />
          </div>
        ))}
        {tokens.isSuccess && tokens.data.length === 0 && <p className="dim small">No tokens yet.</p>}
      </div>
      {(tokens.error || create.error || revoke.error) && <p className="error">{errorText(tokens.error ?? create.error ?? revoke.error)}</p>}

      <details>
        <summary style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>How agents connect</summary>
        <div className="col" style={{ gap: 10 }}>
          <span className="label">REST (reference: {origin}/api/openapi.json)</span>
          <pre className="code">{`curl -H "Authorization: Bearer ${shown}" ${origin}/api/todos?done=false`}</pre>
          <span className="label">MCP (Streamable HTTP)</span>
          <pre className="code">{JSON.stringify({ mcpServers: { helm: { type: 'http', url: `${origin}/api/mcp`, headers: { Authorization: `Bearer ${shown}` } } } }, null, 2)}</pre>
        </div>
      </details>
    </Panel>
  );
}

function Invites() {
  const invites = useInvites(true);
  const create = useCreateInvite();
  const remove = useDeleteInvite();
  const link = (code: string) => `${window.location.origin}/login?invite=${code}`;
  return (
    <Panel
      title="Invites"
      icon="users"
      tag="Admin"
      actions={
        <button type="button" className="btn primary" disabled={create.isPending} onClick={() => create.mutate()}>
          <Icon name="plus" size={16} />
          New invite link
        </button>
      }
    >
      <p className="dim small">Each link lets one friend create an account, and expires after 7 days.</p>
      <div>
        {(invites.data ?? []).map((i) => {
          const expired = !i.usedBy && i.expiresAt < Date.now();
          return (
            <div className="table-row" key={i.code}>
              <span className="grow mono small ellipsis">{i.usedBy ? `Used by ${i.usedBy.displayName} (@${i.usedBy.username})` : link(i.code)}</span>
              {i.usedBy ? (
                <span className="badge ok">joined</span>
              ) : (
                <>
                  <span className={`badge ${expired ? '' : 'warn'}`}>{expired ? 'expired' : 'unused'}</span>
                  {!expired && <CopyButton text={link(i.code)} label="Copy link" />}
                  <button type="button" className="ibtn" aria-label="Delete invite" onClick={() => remove.mutate(i.code)}>
                    <Icon name="x" />
                  </button>
                </>
              )}
            </div>
          );
        })}
        {invites.isSuccess && invites.data.length === 0 && <p className="dim small">No invites yet.</p>}
      </div>
      {(invites.error || create.error) && <p className="error">{errorText(invites.error ?? create.error)}</p>}
    </Panel>
  );
}

export function Settings() {
  const me = useUser();
  return (
    <>
      <h1 className="sr-only">Settings</h1>
      <div className="settings-grid">
        <Appearance />
        <Profile />
        <Apps />
        <Tokens />
        {me.role === 'admin' && <Invites />}
      </div>
    </>
  );
}
