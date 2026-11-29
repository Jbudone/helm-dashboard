import '@xterm/xterm/css/xterm.css';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { SshHost, SshKey, TerminalClientMessage, TerminalInfo, TerminalServerMessage } from '../../../shared/types';
import { api, errorText } from '../../api';
import { useApiMutation, useUser } from '../../hooks';
import { timeAgo } from '../../lib/dates';
import { ConfirmButton, CopyButton, Icon, Panel } from '../../ui';

const KEY = [['terminal']];
const SSHD_LINE = 'PubkeyAcceptedAlgorithms +webauthn-sk-ecdsa-sha2-nistp256@openssh.com';

const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const useInfo = () => useQuery({ queryKey: ['terminal'], queryFn: () => api<TerminalInfo>('/terminal') });

// ---- passkeys ------------------------------------------------------------------------

/** Creates a passkey (in Bitwarden or any other authenticator) and returns what Helm needs to describe it to sshd. */
async function createPasskey(username: string, displayName: string) {
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { id: location.hostname, name: 'Helm' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: `${username} (SSH)`, displayName: `Helm SSH · ${displayName}` },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // ES256: the only kind sshd accepts from a browser
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('No passkey was created');
  const res = cred.response as AuthenticatorAttestationResponse;
  const spki = res.getPublicKey();
  if (res.getPublicKeyAlgorithm() !== -7 || !spki) throw new Error('That authenticator did not create an ES256 passkey');
  return { credentialId: b64url(cred.rawId), publicKey: b64url(spki), rpId: location.hostname };
}

function SetupSteps({ sshKey }: { sshKey: SshKey }) {
  return (
    <ol className="steps">
      <li>
        On your server, add this line to <code className="mono">~/.ssh/authorized_keys</code> for the login you will use:
        <pre className="code wrap">{sshKey.authorizedKey}</pre>
        <CopyButton text={sshKey.authorizedKey} label="Copy key line" />
      </li>
      <li>
        Add this line to <code className="mono">/etc/ssh/sshd_config</code> (needs OpenSSH 8.4 or newer), then reload sshd:
        <pre className="code wrap">{SSHD_LINE}</pre>
        <CopyButton text={SSHD_LINE} label="Copy config line" />
      </li>
    </ol>
  );
}

function Passkeys({ keys }: { keys: SshKey[] }) {
  const me = useUser();
  const add = useApiMutation((body: object) => api<SshKey>('/terminal/keys', { body }), KEY);
  const remove = useApiMutation((id: string) => api(`/terminal/keys/${id}`, { method: 'DELETE' }), KEY);
  const [label, setLabel] = useState('bitwarden');
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const made = await createPasskey(me.username, me.displayName);
      const saved = await add.mutateAsync({ label, ...made });
      setOpen(saved.id);
    } catch (e) {
      setError(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Passkey creation was cancelled.' : errorText(e));
    }
    setBusy(false);
  };

  return (
    <div className="col">
      <span className="tag">SSH passkey</span>
      <p className="small dim">
        Your passkey is the SSH key. Its private half stays in your authenticator (for example Bitwarden); Helm stores only the public half and asks
        you to approve each connection. It works only from this address ({location.hostname}).
      </p>
      {keys.map((k) => (
        <div key={k.id} className="col" style={{ gap: 8 }}>
          <div className="table-row">
            <span className="grow">
              {k.label}
              <span className="small dim" style={{ display: 'block' }}>Created {timeAgo(k.createdAt)} · for {k.rpId}</span>
            </span>
            <button type="button" className="btn" aria-expanded={open === k.id} onClick={() => setOpen(open === k.id ? null : k.id)}>
              {open === k.id ? 'Hide setup' : 'Server setup'}
            </button>
            <ConfirmButton label="Remove" confirm="Remove from Helm?" onConfirm={() => remove.mutate(k.id)} />
          </div>
          {open === k.id && <SetupSteps sshKey={k} />}
        </div>
      ))}
      <form
        className="row wrap"
        style={{ alignItems: 'flex-end' }}
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label className="field" style={{ flex: '1 1 180px' }}>
          <span>Name for this passkey</span>
          <input className="input" required maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <button className="btn primary" disabled={busy}>
          <Icon name="plus" size={16} />
          {busy ? 'Waiting for passkey…' : 'Create SSH passkey'}
        </button>
      </form>
      {(error || remove.error) && <p className="error">{error || errorText(remove.error)}</p>}
    </div>
  );
}

// ---- servers -------------------------------------------------------------------------

function Hosts({ hosts, canConnect, onConnect }: { hosts: SshHost[]; canConnect: boolean; onConnect: (h: SshHost) => void }) {
  const add = useApiMutation((body: object) => api<SshHost>('/terminal/hosts', { body }), KEY);
  const remove = useApiMutation((id: string) => api(`/terminal/hosts/${id}`, { method: 'DELETE' }), KEY);
  const forget = useApiMutation((id: string) => api(`/terminal/hosts/${id}/forget-host-key`, { method: 'POST' }), KEY);
  const [f, setF] = useState({ name: '', host: '', port: '22', username: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const error = add.error ?? remove.error ?? forget.error;

  return (
    <div className="col">
      <span className="tag">Servers</span>
      {hosts.map((h) => (
        <div className="table-row" key={h.id}>
          <span className="grow">
            {h.name}
            <span className="mono small dim" style={{ display: 'block' }}>
              {h.username}@{h.host}
              {h.port !== 22 ? `:${h.port}` : ''} · {h.lastConnectedAt ? `connected ${timeAgo(h.lastConnectedAt)}` : 'never connected'}
            </span>
          </span>
          {h.hostKeyPinned ? (
            <ConfirmButton label="Forget host key" confirm="Trust a new key next time?" onConfirm={() => forget.mutate(h.id)} />
          ) : (
            <span className="badge warn">▲ host key not pinned yet</span>
          )}
          <ConfirmButton label="Remove" confirm="Remove?" onConfirm={() => remove.mutate(h.id)} />
          <button type="button" className="btn primary" disabled={!canConnect} onClick={() => onConnect(h)}>
            Connect
          </button>
        </div>
      ))}
      <form
        className="row wrap"
        style={{ alignItems: 'flex-end' }}
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate({ ...f, port: Number(f.port) || 22 }, { onSuccess: () => setF({ name: '', host: '', port: '22', username: '' }) });
        }}
      >
        <label className="field" style={{ flex: '1 1 140px' }}>
          <span>Name</span>
          <input className="input" required maxLength={60} placeholder="e.g. homelab" value={f.name} onChange={set('name')} />
        </label>
        <label className="field" style={{ flex: '2 1 180px' }}>
          <span>Host name or IP</span>
          <input className="input mono" required autoCapitalize="none" value={f.host} onChange={set('host')} />
        </label>
        <label className="field" style={{ width: 90 }}>
          <span>Port</span>
          <input className="input mono" type="number" min={1} max={65535} required value={f.port} onChange={set('port')} />
        </label>
        <label className="field" style={{ flex: '1 1 120px' }}>
          <span>Login name</span>
          <input className="input mono" required autoCapitalize="none" value={f.username} onChange={set('username')} />
        </label>
        <button className="btn" disabled={add.isPending}>
          Add server
        </button>
      </form>
      {error && <p className="error">{errorText(error)}</p>}
    </div>
  );
}

// ---- the terminal itself -------------------------------------------------------------

type Status = 'connecting' | 'approve' | 'open' | 'ended';

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function Session({ host, onClose }: { host: SshHost; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>('connecting');
  const [note, setNote] = useState('');
  const [full, setFull] = useState(false);

  useEffect(() => {
    const term = new Terminal({
      // Nerd Font variants first, if installed locally, so powerline and icon glyphs in TUIs render.
      fontFamily: '"JetBrainsMono Nerd Font", "JetBrainsMono NF", "Symbols Nerd Font", "JetBrains Mono", ui-monospace, monospace',
      fontSize: 14,
      cursorBlink: true,
      scrollback: 10_000,
      macOptionIsMeta: true,
      allowProposedApi: true,
      theme: { background: cssVar('--inset'), foreground: cssVar('--text'), cursor: cssVar('--accent'), selectionBackground: `${cssVar('--accent')}55` },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(box.current!);
    try {
      // GPU rendering keeps animated full-screen TUIs smooth; fall back to the DOM renderer if WebGL is unavailable.
      const gl = new WebglAddon();
      gl.onContextLoss(() => gl.dispose());
      term.loadAddon(gl);
    } catch {}
    fit.fit();
    term.focus();

    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/terminal/ws`);
    ws.binaryType = 'arraybuffer';
    const send = (m: TerminalClientMessage) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
    const encoder = new TextEncoder();
    let ended = false;
    const end = (text: string) => {
      if (ended) return;
      ended = true;
      setStatus('ended');
      setNote(text);
      term.write(`\r\n\x1b[2m[${text}]\x1b[0m\r\n`);
    };

    ws.onopen = () => send({ t: 'start', hostId: host.id, cols: term.cols, rows: term.rows });
    ws.onmessage = async (e) => {
      if (typeof e.data !== 'string') {
        setStatus((s) => (s === 'ended' ? s : 'open'));
        return term.write(new Uint8Array(e.data as ArrayBuffer));
      }
      const msg = JSON.parse(e.data) as TerminalServerMessage;
      if (msg.t === 'error') return end(msg.message);
      if (msg.t === 'exit') return end(msg.code === 0 ? 'session closed' : `session ended (ssh exit ${msg.code ?? '?'})`);
      if (msg.t === 'sign') {
        // sshd wants this exact login data signed; the passkey does it, here in the browser.
        setStatus('approve');
        try {
          const cred = (await navigator.credentials.get({
            publicKey: {
              challenge: fromB64url(msg.challenge),
              rpId: msg.rpId,
              allowCredentials: [{ type: 'public-key', id: fromB64url(msg.credentialId) }],
              userVerification: 'preferred',
            },
          })) as PublicKeyCredential;
          const r = cred.response as AuthenticatorAssertionResponse;
          send({ t: 'signed', id: msg.id, authenticatorData: b64url(r.authenticatorData), clientDataJSON: b64url(r.clientDataJSON), signature: b64url(r.signature) });
          setStatus('connecting');
        } catch (err) {
          send({ t: 'sign-failed', id: msg.id, message: errorText(err) });
          setNote('Passkey approval was cancelled or failed.');
        }
        term.focus();
      }
    };
    ws.onclose = () => end('disconnected');

    const onData = term.onData((d) => ws.readyState === WebSocket.OPEN && ws.send(encoder.encode(d)));
    const onBinary = term.onBinary((d) => ws.readyState === WebSocket.OPEN && ws.send(Uint8Array.from(d, (c) => c.charCodeAt(0))));
    const onResize = term.onResize(({ cols, rows }) => send({ t: 'resize', cols, rows }));
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(box.current!);

    return () => {
      observer.disconnect();
      onData.dispose();
      onBinary.dispose();
      onResize.dispose();
      ended = true;
      ws.close();
      term.dispose();
    };
  }, [host.id]);

  // Fullscreen also asks the browser to hand over its own shortcuts (Ctrl+W, Ctrl+T, Esc…) where it can.
  useEffect(() => {
    const onChange = () => {
      const on = document.fullscreenElement === frame.current;
      setFull(on);
      const keyboard = (navigator as any).keyboard;
      if (on) keyboard?.lock?.().catch(() => {});
      else keyboard?.unlock?.();
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const label: Record<Status, string> = {
    connecting: 'Connecting…',
    approve: 'Approve with your passkey',
    open: 'Connected',
    ended: note || 'Ended',
  };

  return (
    <div className="term-frame" ref={frame}>
      <div className="row between wrap term-bar">
        <span className="row" style={{ gap: 10, minWidth: 0 }}>
          <span className={`pulse ${status === 'open' ? '' : 'off'}`} style={status === 'ended' ? undefined : status === 'open' ? undefined : { background: 'var(--warn)' }} />
          <span className="mono small ellipsis">
            {host.username}@{host.host} · <span role="status">{label[status]}</span>
          </span>
        </span>
        <span className="row" style={{ gap: 6 }}>
          <button type="button" className="btn" onClick={() => (full ? document.exitFullscreen() : frame.current?.requestFullscreen())}>
            {full ? 'Exit full screen' : 'Full screen'}
          </button>
          <button type="button" className="btn danger" onClick={onClose}>
            {status === 'ended' ? 'Close' : 'Disconnect'}
          </button>
        </span>
      </div>
      <div className="term-box">
        {/* The emulator measures its parent, so the padding lives one level up. */}
        <div className="term-inner" ref={box} />
      </div>
      {!full && (
        <p className="small dim">
          Some shortcuts (Ctrl+W, Ctrl+T, Ctrl+N) belong to the browser. In full screen, Chromium-based browsers pass them to the terminal instead.
        </p>
      )}
    </div>
  );
}

export function TerminalPage() {
  const info = useInfo();
  const [active, setActive] = useState<{ host: SshHost; n: number } | null>(null);
  const data = info.data;
  const secure = window.isSecureContext && 'credentials' in navigator;

  return (
    <Panel title="Terminal" icon="terminal" tag={data?.client.version ? `OpenSSH ${data.client.version}` : 'SSH'}>
      {info.error && <p className="error">{errorText(info.error)}</p>}
      {data && !data.allowed && <p className="dim">The terminal is switched off for your account. An admin controls this with the HELM_TERMINAL setting.</p>}
      {data?.allowed && (
        <>
          {!data.client.ok && (
            <p className="error">
              The Helm server's ssh client is {data.client.version ? `OpenSSH ${data.client.version}` : 'missing'}; passkey logins need 10.3 or newer.
            </p>
          )}
          {!secure && <p className="error">Passkeys need HTTPS (or localhost). Open Helm over HTTPS to use the terminal.</p>}
          {active ? (
            <Session key={active.n} host={active.host} onClose={() => (setActive(null), void info.refetch())} />
          ) : (
            <>
              <Passkeys keys={data.keys} />
              <Hosts
                hosts={data.hosts}
                canConnect={secure && data.client.ok && data.keys.length > 0}
                onConnect={(host) => setActive({ host, n: Date.now() })}
              />
            </>
          )}
        </>
      )}
    </Panel>
  );
}
