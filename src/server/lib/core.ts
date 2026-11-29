import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { DB } from '../db';
import type { Role, Scope } from '../../shared/types';

export class HttpError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 429,
    message: string,
  ) {
    super(message);
  }
}

/** Who is making a request, and with how much power. */
export interface Actor {
  user: { id: string; username: string; displayName: string; role: Role };
  via: 'session' | 'token';
  scope: Scope;
}

export type Env = { Variables: { db: DB; actor: Actor } };

export const newId = () => randomBytes(9).toString('base64url');
export const newSecret = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function assertWrite(actor: Actor) {
  if (actor.scope !== 'write') throw new HttpError(403, 'This token is read-only');
}

/** Things only a signed-in human may do (never an API token). */
export function assertSession(actor: Actor) {
  if (actor.via !== 'session') throw new HttpError(403, 'Not available to API tokens; sign in instead');
}

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const issue = r.error.issues[0];
    const path = issue?.path.join('.');
    throw new HttpError(400, `${path ? path + ': ' : ''}${issue?.message ?? 'Invalid input'}`);
  }
  return r.data;
}

export const memberRole = z.enum(['viewer', 'editor']);
export const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected a color like #4fd6ee');
