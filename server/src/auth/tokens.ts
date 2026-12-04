import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { UserRow } from '../db/users.js';

export type TokenPurpose = 'verify_email' | 'reset_password';

const TTL_MS: Record<TokenPurpose, number> = { verify_email: 48 * 3_600_000, reset_password: 3_600_000 };

const b64 = (value: Buffer | string) => Buffer.from(value).toString('base64url');

function fingerprint(purpose: TokenPurpose, user: UserRow): string {
  const state = purpose === 'verify_email' ? `${user.email}|${user.email_verified}` : `${user.email}|${user.password_hash ?? ''}|${user.status}`;
  return createHash('sha256').update(state).digest('base64url').slice(0, 22);
}

export function signToken(secret: string, purpose: TokenPurpose, user: UserRow, now = Date.now()): string {
  const payload = b64(JSON.stringify({ p: purpose, u: user.id, e: now + TTL_MS[purpose], f: fingerprint(purpose, user) }));
  const mac = createHmac('sha256', secret).update(`${purpose}.${payload}`).digest('base64url');
  return `${payload}.${mac}`;
}

export function readToken(secret: string, purpose: TokenPurpose, token: string): { userId: string; fingerprint: string } | null {
  if (typeof token !== 'string' || token.length > 1000) return null;
  const [payload, mac] = token.split('.');
  if (!payload || !mac) return null;
  const expected = createHmac('sha256', secret).update(`${purpose}.${payload}`).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { p: string; u: string; e: number; f: string };
    if (data.p !== purpose || typeof data.e !== 'number' || data.e < Date.now()) return null;
    return { userId: data.u, fingerprint: data.f };
  } catch {
    return null;
  }
}

export function tokenMatches(purpose: TokenPurpose, user: UserRow, token: { fingerprint: string }): boolean {
  const a = Buffer.from(fingerprint(purpose, user));
  const b = Buffer.from(token.fingerprint);
  return a.length === b.length && timingSafeEqual(a, b);
}
