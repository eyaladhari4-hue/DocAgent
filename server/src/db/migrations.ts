import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../errors.js';
import { logger } from '../util/logger.js';

export interface Migration {
  version: number;
  name: string;
  up: string;
  down: string;
}

export const SCAN_STATUSES = ['pending_scan', 'scanning', 'clean', 'suspicious', 'infected', 'scan_failed', 'not_applicable'] as const;
export const PROCESSING_STATUSES = ['uploaded', 'processing', 'ready', 'failed'] as const;
export const WORKSPACE_IDS = ['analyze', 'intelligence', 'review', 'reports', 'grot'] as const;
export const AUTH_PROVIDERS = ['email', 'google', 'github'] as const;

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ');

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'users_and_documents',
    up: `
CREATE TABLE users (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  password_hash TEXT,
  display_name TEXT NOT NULL DEFAULT '' CHECK (length(display_name) <= 80),
  avatar_url TEXT CHECK (avatar_url IS NULL OR length(avatar_url) <= 500),
  auth_provider TEXT NOT NULL DEFAULT 'email' CHECK (auth_provider IN (${list(AUTH_PROVIDERS)})),
  provider_user_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT,
  UNIQUE (auth_provider, provider_user_id)
);

CREATE TABLE documents (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL CHECK (workspace_id IN (${list(WORKSPACE_IDS)})),
  source_type TEXT NOT NULL CHECK (source_type IN ('upload', 'pasted')),
  original_filename TEXT NOT NULL CHECK (length(original_filename) BETWEEN 1 AND 255),
  storage_key TEXT NOT NULL UNIQUE,
  file_extension TEXT NOT NULL,
  mime_declared TEXT,
  mime_detected TEXT,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  page_count INTEGER,
  word_count INTEGER,
  char_count INTEGER,
  language TEXT,
  metadata TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata)),
  scan_status TEXT NOT NULL CHECK (scan_status IN (${list(SCAN_STATUSES)})),
  scan_engine TEXT,
  scan_engine_version TEXT,
  signature_version TEXT,
  scan_threat_name TEXT,
  scanned_at TEXT,
  processing_status TEXT NOT NULL CHECK (processing_status IN (${list(PROCESSING_STATUSES)})),
  processing_error TEXT,
  uploaded_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX idx_documents_user_workspace ON documents (user_id, workspace_id);
CREATE INDEX idx_documents_user_sha256 ON documents (user_id, sha256);
CREATE INDEX idx_documents_scan_status ON documents (scan_status);
CREATE INDEX idx_documents_infected_sha256 ON documents (sha256) WHERE scan_status = 'infected';
`,
    down: `
DROP INDEX IF EXISTS idx_documents_infected_sha256;
DROP INDEX IF EXISTS idx_documents_scan_status;
DROP INDEX IF EXISTS idx_documents_user_sha256;
DROP INDEX IF EXISTS idx_documents_user_workspace;
DROP TABLE IF EXISTS documents;
DROP TABLE IF EXISTS users;
`,
  },
  {
    version: 2,
    name: 'auth_sessions_technical_table',
    up: `
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions (user_id);
CREATE INDEX idx_sessions_expires ON sessions (expires_at);
`,
    down: `
DROP INDEX IF EXISTS idx_sessions_expires;
DROP INDEX IF EXISTS idx_sessions_user;
DROP TABLE IF EXISTS sessions;
`,
  },
];

function ensureLedger(db: DatabaseSync): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
}

export function appliedVersions(db: DatabaseSync): number[] {
  ensureLedger(db);
  return (db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as { version: number }[]).map((r) => r.version);
}

function inTransaction(db: DatabaseSync, work: () => void): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    work();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function migrate(db: DatabaseSync, target = Number.POSITIVE_INFINITY): number[] {
  const done = new Set(appliedVersions(db));
  const applied: number[] = [];
  for (const m of MIGRATIONS.filter((m) => m.version <= target && !done.has(m.version))) {
    inTransaction(db, () => {
      db.exec(m.up);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, new Date().toISOString());
    });
    logger.info('db.migration_applied', { version: m.version, name: m.name });
    applied.push(m.version);
  }
  return applied;
}

export function rollback(db: DatabaseSync, target: number): number[] {
  if (!Number.isInteger(target) || target < 0) throw new AppError('BAD_REQUEST', 'Version cible invalide.');
  const done = appliedVersions(db).filter((v) => v > target).sort((a, b) => b - a);
  const reverted: number[] = [];
  for (const version of done) {
    const m = MIGRATIONS.find((x) => x.version === version);
    if (!m) throw new AppError('INTERNAL', `Migration ${version} inconnue : retour arrière impossible.`);
    inTransaction(db, () => {
      db.exec(m.down);
      db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(version);
    });
    logger.info('db.migration_reverted', { version, name: m.name });
    reverted.push(version);
  }
  return reverted;
}
