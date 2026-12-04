import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../errors.js';
import { newId } from '../util/ids.js';

export type AuthProvider = 'email' | 'google' | 'github';

export interface UserRow {
  id: string;
  email: string;
  email_verified: number;
  password_hash: string | null;
  display_name: string;
  avatar_url: string | null;
  auth_provider: AuthProvider;
  provider_user_id: string | null;
  status: 'active' | 'disabled';
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface PublicUser {
  id: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  avatarUrl: string | null;
  authProvider: AuthProvider;
  hasPassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export const normalizeEmail = (email: string): string => email.normalize('NFC').trim().toLowerCase();

export const isEmail = (email: string): boolean => email.length <= 254 && /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]{2,}$/.test(email);

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    emailVerified: row.email_verified === 1,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    authProvider: row.auth_provider,
    hasPassword: row.password_hash !== null,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

const UPDATABLE = ['email_verified', 'password_hash', 'display_name', 'avatar_url', 'auth_provider', 'provider_user_id', 'status', 'last_login_at'] as const;
type Updatable = (typeof UPDATABLE)[number];

export class UserRepository {
  constructor(private readonly db: DatabaseSync) {}

  findById(id: string): UserRow | null {
    return (this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined) ?? null;
  }

  findByEmail(email: string): UserRow | null {
    return (this.db.prepare('SELECT * FROM users WHERE email = ?').get(normalizeEmail(email)) as UserRow | undefined) ?? null;
  }

  findByProvider(provider: AuthProvider, providerUserId: string): UserRow | null {
    return (this.db.prepare('SELECT * FROM users WHERE auth_provider = ? AND provider_user_id = ?').get(provider, providerUserId) as UserRow | undefined) ?? null;
  }

  create(input: { email: string; passwordHash?: string | null; displayName?: string; avatarUrl?: string | null; authProvider?: AuthProvider; providerUserId?: string | null; emailVerified?: boolean; id?: string }): UserRow {
    const email = normalizeEmail(input.email);
    if (!isEmail(email)) throw new AppError('BAD_REQUEST', 'Adresse e-mail invalide.');
    const now = new Date().toISOString();
    const id = input.id ?? newId();
    this.db
      .prepare(
        `INSERT INTO users (id, email, email_verified, password_hash, display_name, avatar_url, auth_provider, provider_user_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      )
      .run(id, email, input.emailVerified ? 1 : 0, input.passwordHash ?? null, (input.displayName ?? '').slice(0, 80), input.avatarUrl ?? null, input.authProvider ?? 'email', input.providerUserId ?? null, now, now);
    return this.findById(id) as UserRow;
  }

  update(id: string, fields: Partial<Pick<UserRow, Updatable>>): UserRow {
    const keys = (Object.keys(fields) as Updatable[]).filter((k) => UPDATABLE.includes(k));
    if (keys.length > 0) {
      const sql = `UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`;
      this.db.prepare(sql).run(...keys.map((k) => fields[k] ?? null), new Date().toISOString(), id);
    }
    const row = this.findById(id);
    if (!row) throw new AppError('NOT_FOUND', 'Utilisateur introuvable.');
    return row;
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  }
}
