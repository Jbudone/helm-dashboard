// One terminal session: the system `ssh` client in a pseudo-terminal, with a private ssh-agent
// whose signing is done by the user's passkey in their browser. Helm holds no private key at any
// point; it relays the sign request and packs the browser's answer for sshd.
import { eq } from 'drizzle-orm';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DB } from '../../db';
import { sshHosts } from '../../db/schema';
import type { Actor } from '../../lib/core';
import type { TerminalClientMessage, TerminalServerMessage } from '../../../shared/types';
import { hostRow, keyRows, sshClient, terminalAllowed } from './service';
import { type AgentKey, agentConnection, keyBlob, webauthnSignature } from './wire';

const SIGN_TIMEOUT = 120_000;
const clampSize = (n: unknown, fallback: number) => (Number.isInteger(n) && (n as number) >= 2 && (n as number) <= 1000 ? (n as number) : fallback);

export interface SessionSocket {
  sendText(json: string): void;
  sendBinary(data: Uint8Array): void;
  close(): void;
}

export class TerminalSession {
  private dir: string | null = null;
  private agent: Server | null = null;
  private proc: ReturnType<typeof Bun.spawn> | null = null;
  private pending = new Map<number, { resolve: (sig: Buffer | null) => void; timer: Timer }>();
  private nextSign = 1;
  private closed = false;

  constructor(
    private db: DB,
    private actor: Actor,
    private socket: SessionSocket,
  ) {}

  private send(msg: TerminalServerMessage) {
    if (!this.closed) this.socket.sendText(JSON.stringify(msg));
  }

  private fail(message: string) {
    this.send({ t: 'error', message });
    this.close();
  }

  onText(raw: string) {
    let msg: TerminalClientMessage;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.t === 'start') return void this.start(msg).catch((e) => this.fail(e instanceof Error ? e.message : 'Could not start'));
    if (msg.t === 'resize') return void (this.proc as any)?.terminal?.resize(clampSize(msg.cols, 80), clampSize(msg.rows, 24));
    if (msg.t === 'signed' || msg.t === 'sign-failed') {
      const waiting = this.pending.get(msg.id);
      if (!waiting) return;
      this.pending.delete(msg.id);
      clearTimeout(waiting.timer);
      if (msg.t === 'sign-failed') return waiting.resolve(null);
      try {
        waiting.resolve(
          webauthnSignature({
            authenticatorData: Buffer.from(msg.authenticatorData, 'base64url'),
            clientDataJSON: Buffer.from(msg.clientDataJSON, 'base64url'),
            signature: Buffer.from(msg.signature, 'base64url'),
          }),
        );
      } catch {
        waiting.resolve(null);
      }
    }
  }

  onBinary(data: Uint8Array) {
    (this.proc as any)?.terminal?.write(data);
  }

  private async start(msg: Extract<TerminalClientMessage, { t: 'start' }>) {
    if (this.proc || this.dir) return;
    if (!terminalAllowed(this.actor)) return this.fail('The terminal is not enabled for your account');
    if (!sshClient().ok) return this.fail('The ssh client on the Helm server is missing or older than OpenSSH 10.3');
    const host = hostRow(this.db, this.actor.user.id, String(msg.hostId));
    const keys = keyRows(this.db, this.actor.user.id);
    if (!keys.length) return this.fail('Create an SSH passkey first');

    // Unix socket paths are short-limited, so this lives directly under the temp dir.
    this.dir = mkdtempSync(join(tmpdir(), 'helm-'));
    const sock = join(this.dir, 'a');
    const knownHosts = join(this.dir, 'k');
    writeFileSync(knownHosts, host.knownHosts ?? '', { mode: 0o600 });

    const agentKeys: (AgentKey & { credentialId: string; rpId: string })[] = keys.map((k) => ({
      blob: keyBlob(Buffer.from(k.publicKey, 'base64'), k.rpId),
      comment: k.label,
      credentialId: k.credentialId,
      rpId: k.rpId,
    }));
    const sign = (key: AgentKey, data: Buffer) =>
      new Promise<Buffer | null>((resolve) => {
        const k = key as (typeof agentKeys)[number];
        const id = this.nextSign++;
        const timer = setTimeout(() => (this.pending.delete(id), resolve(null)), SIGN_TIMEOUT);
        this.pending.set(id, { resolve, timer });
        // The SSH login data itself is the WebAuthn challenge; sshd checks the passkey signed exactly it.
        this.send({ t: 'sign', id, challenge: data.toString('base64url'), credentialId: k.credentialId, rpId: k.rpId });
      });

    this.agent = createServer((c) => {
      const feed = agentConnection(agentKeys, sign, (b) => void (c.destroyed || c.write(b)));
      c.on('data', feed);
      c.on('error', () => {});
    });
    await new Promise<void>((resolve, reject) => this.agent!.once('error', reject).listen(sock, resolve));
    if (this.closed) return this.cleanup();

    const args = [
      'ssh', '-F', '/dev/null', '-tt',
      '-p', String(host.port),
      '-o', `IdentityAgent=${sock}`,
      '-o', 'IdentityFile=none',
      '-o', 'PreferredAuthentications=publickey',
      '-o', 'PasswordAuthentication=no',
      '-o', 'KbdInteractiveAuthentication=no',
      '-o', 'BatchMode=yes',
      '-o', `UserKnownHostsFile=${knownHosts}`,
      '-o', 'GlobalKnownHostsFile=/dev/null',
      // First connect pins the server's host key; afterwards a different key is refused.
      '-o', `StrictHostKeyChecking=${host.knownHosts ? 'yes' : 'accept-new'}`,
      '-o', 'ForwardAgent=no',
      '-o', 'ClearAllForwardings=yes',
      '-o', 'ServerAliveInterval=30',
      '-o', 'ConnectTimeout=15',
      '-o', 'SendEnv=COLORTERM',
      '--', `${host.username}@${host.host}`,
    ];
    this.proc = Bun.spawn(args, {
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: this.dir, TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: process.env.LANG ?? 'C.UTF-8' },
      terminal: {
        cols: clampSize(msg.cols, 80),
        rows: clampSize(msg.rows, 24),
        data: (_t: unknown, data: Uint8Array) => void (this.closed || this.socket.sendBinary(data)),
      },
    } as any);

    void this.proc.exited.then((code) => {
      // Remember the host key pinned on a first connect.
      try {
        const pinned = readFileSync(knownHosts, 'utf8');
        if (pinned.trim() && pinned !== (host.knownHosts ?? '')) {
          this.db.update(sshHosts).set({ knownHosts: pinned }).where(eq(sshHosts.id, host.id)).run();
        }
      } catch {}
      this.send({ t: 'exit', code });
      this.close();
    });
    this.db.update(sshHosts).set({ lastConnectedAt: Date.now() }).where(eq(sshHosts.id, host.id)).run();
  }

  private cleanup() {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve(null);
    }
    this.pending.clear();
    try {
      (this.proc as any)?.terminal?.close();
      this.proc?.kill();
    } catch {}
    this.agent?.close();
    if (this.dir) rmSync(this.dir, { recursive: true, force: true });
    this.dir = null;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.cleanup();
    try {
      this.socket.close();
    } catch {}
  }
}
