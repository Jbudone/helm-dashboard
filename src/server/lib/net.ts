// Outbound HTTP for user-supplied URLs (feeds, a self-hosted Infisical). Users choose where the
// server connects, so non-admins are kept away from private and loopback addresses.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { HttpError } from './core';

/** Swappable in tests. */
export const net = {
  fetch: (url: string, init: RequestInit) => fetch(url, init),
  resolve: async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map((a) => a.address),
};

export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || /^fe[89ab]/.test(v6);
}

const privateAllowedForAll = () => process.env.HELM_ALLOW_PRIVATE_FETCH === '1';

async function assertAllowed(url: URL, allowPrivate: boolean) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, 'Only http and https addresses are supported');
  if (allowPrivate || privateAllowedForAll()) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await net.resolve(host);
  } catch {
    throw new HttpError(400, `Could not resolve ${host}`);
  }
  if (!addresses.length || addresses.some(isPrivateAddress)) {
    throw new HttpError(403, 'That address is on a private network; only an admin can connect Helm to it');
  }
}

export interface FetchedText {
  status: number;
  ok: boolean;
  text: string;
  url: string;
}

/**
 * Fetches text with a timeout and size cap, following redirects itself so every hop is checked.
 * `allowPrivate` should be true only when the requesting user is an admin.
 */
export async function fetchText(
  rawUrl: string,
  opts: { allowPrivate: boolean; method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; maxBytes?: number },
): Promise<FetchedText> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new HttpError(400, 'That is not a valid address');
  }
  const maxBytes = opts.maxBytes ?? 3 * 1024 * 1024;
  for (let hop = 0; hop < 5; hop++) {
    await assertAllowed(url, opts.allowPrivate);
    const res = await net.fetch(url.toString(), {
      method: opts.method ?? 'GET',
      headers: { 'user-agent': 'helm-dashboard', ...opts.headers },
      body: opts.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(opts.timeoutMs ?? 12_000),
    });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url);
      continue;
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) throw new HttpError(400, 'The response is too large');
    return { status: res.status, ok: res.ok, text: new TextDecoder().decode(buf), url: url.toString() };
  }
  throw new HttpError(400, 'Too many redirects');
}
