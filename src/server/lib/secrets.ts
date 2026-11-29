// Encryption at rest for credentials Helm must be able to use on its own (provider API keys,
// Infisical client secrets). AES-256-GCM under one server key.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

let key: Buffer = randomBytes(32); // replaced by configureSecrets(); a throwaway key is fine for tests

/**
 * Picks the server key: HELM_SECRET_KEY if set (keeps the key out of the data volume, so a stolen
 * database alone is useless), otherwise a random key stored beside the database.
 */
export function configureSecrets(dbPath: string) {
  const fromEnv = process.env.HELM_SECRET_KEY;
  if (fromEnv) {
    key = createHash('sha256').update(fromEnv).digest();
    return 'env';
  }
  if (dbPath === ':memory:') return 'memory';
  const file = join(dirname(resolve(dbPath)), 'helm.key');
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  key = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
  return 'file';
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return 'v1.' + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function unseal(sealed: string): string {
  if (!sealed.startsWith('v1.')) throw new Error('Unknown secret format');
  const raw = Buffer.from(sealed.slice(3), 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
