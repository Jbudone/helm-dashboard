// SSH wire encoding for passkey keys and signatures (OpenSSH PROTOCOL.u2f).
import { HttpError } from '../../lib/core';

export const KEY_TYPE = 'sk-ecdsa-sha2-nistp256@openssh.com';
export const SIG_TYPE = 'webauthn-sk-ecdsa-sha2-nistp256@openssh.com';

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
export const str = (v: Buffer | string) => {
  const b = typeof v === 'string' ? Buffer.from(v) : v;
  return Buffer.concat([u32(b.length), b]);
};
const mpint = (b: Buffer) => {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  const v = b.subarray(i);
  return str(v[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v);
};

/** The public key blob: the passkey's P-256 point, bound to the site (rpId) it was created for. */
export const keyBlob = (point: Buffer, rpId: string) => Buffer.concat([str(KEY_TYPE), str('nistp256'), str(point), str(rpId)]);

export const authorizedKeyLine = (point: Buffer, rpId: string, comment: string) =>
  `${KEY_TYPE} ${keyBlob(point, rpId).toString('base64')} ${comment.replace(/[^\w@.-]/g, '-')}`;

/** A P-256 public key as browsers export it (SPKI DER) or already as a raw point -> the raw 65-byte point. */
export function p256Point(input: Buffer): Buffer {
  const point = input.length === 65 ? input : input.subarray(-65);
  // SPKI for P-256 is a fixed 26-byte header followed by the point.
  if (point.length !== 65 || point[0] !== 4 || (input.length !== 65 && input.length !== 91)) {
    throw new HttpError(400, 'That passkey is not an ES256 (P-256) key, which SSH needs');
  }
  return point;
}

/** ASN.1 DER ECDSA signature (what WebAuthn returns) -> r and s. */
function derToRs(der: Buffer): [Buffer, Buffer] {
  let o = 0;
  const expect = (tag: number) => {
    if (der[o++] !== tag) throw new Error('bad signature encoding');
    let len = der[o++]!;
    if (len & 0x80) {
      const n = len & 0x7f;
      len = 0;
      for (let i = 0; i < n; i++) len = (len << 8) | der[o++]!;
    }
    return len;
  };
  expect(0x30);
  const rl = expect(0x02);
  const r = der.subarray(o, o + rl);
  o += rl;
  const sl = expect(0x02);
  const s = der.subarray(o, o + sl);
  if (r.length === 0 || s.length !== sl) throw new Error('bad signature encoding');
  return [r, s];
}

/** Packs a WebAuthn assertion into the signature blob sshd verifies. */
export function webauthnSignature(a: { authenticatorData: Buffer; clientDataJSON: Buffer; signature: Buffer }): Buffer {
  if (a.authenticatorData.length < 37) throw new Error('bad authenticator data');
  const [r, s] = derToRs(a.signature);
  let origin: unknown;
  try {
    origin = JSON.parse(a.clientDataJSON.toString('utf8')).origin;
  } catch {}
  if (typeof origin !== 'string') throw new Error('bad client data');
  return Buffer.concat([
    str(SIG_TYPE),
    str(Buffer.concat([mpint(r), mpint(s)])),
    a.authenticatorData.subarray(32, 33), // flags
    a.authenticatorData.subarray(33, 37), // counter
    str(origin),
    str(a.clientDataJSON),
    str(a.authenticatorData.subarray(37)), // extensions, normally empty
  ]);
}

// ---- ssh-agent protocol (just enough for the ssh client to list and use our keys) ----

const AGENTC_REQUEST_IDENTITIES = 11;
const AGENT_IDENTITIES_ANSWER = 12;
const AGENTC_SIGN_REQUEST = 13;
const AGENT_SIGN_RESPONSE = 14;
const AGENT_FAILURE = 5;

const frame = (type: number, body: Buffer = Buffer.alloc(0)) => Buffer.concat([u32(body.length + 1), Buffer.from([type]), body]);

export interface AgentKey {
  blob: Buffer;
  comment: string;
}

/**
 * Handles one agent connection. `sign` resolves with a signature blob, or null to refuse.
 * Returns a function to feed incoming bytes to.
 */
export function agentConnection(keys: AgentKey[], sign: (key: AgentKey, data: Buffer) => Promise<Buffer | null>, write: (b: Buffer) => void) {
  let buf = Buffer.alloc(0);
  let chain = Promise.resolve();
  const handle = async (msg: Buffer) => {
    const type = msg[0];
    if (type === AGENTC_REQUEST_IDENTITIES) {
      write(frame(AGENT_IDENTITIES_ANSWER, Buffer.concat([u32(keys.length), ...keys.flatMap((k) => [str(k.blob), str(k.comment)])])));
      return;
    }
    if (type === AGENTC_SIGN_REQUEST && msg.length >= 9) {
      const klen = msg.readUInt32BE(1);
      const blob = msg.subarray(5, 5 + klen);
      const dlen = msg.length >= 9 + klen ? msg.readUInt32BE(5 + klen) : -1;
      const data = msg.subarray(9 + klen, 9 + klen + dlen);
      const key = keys.find((k) => k.blob.equals(blob));
      if (key && dlen >= 0 && data.length === dlen) {
        const sig = await sign(key, data).catch(() => null);
        if (sig) return write(frame(AGENT_SIGN_RESPONSE, str(sig)));
      }
    }
    write(frame(AGENT_FAILURE));
  };
  return (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    if (buf.length > 1024 * 1024) buf = Buffer.alloc(0);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) {
      const len = buf.readUInt32BE(0);
      const msg = Buffer.from(buf.subarray(4, 4 + len));
      buf = buf.subarray(4 + len);
      chain = chain.then(() => handle(msg));
    }
  };
}
