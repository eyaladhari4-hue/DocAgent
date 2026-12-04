import type { AppConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { DocumentRepository } from './db/documents.js';
import { createOutboxMailer, createSmtpMailer, type Mailer } from './auth/mailer.js';
import { OAuthService } from './auth/oauth.js';
import { AuthService } from './auth/service.js';
import type { SecurityDeps } from './ingest/service.js';
import { Quarantine } from './security/quarantine.js';
import { SecurityScanner } from './security/scanner.js';

export interface Platform {
  db: ReturnType<typeof openDatabase>;
  auth: AuthService;
  oauth: OAuthService;
  security: SecurityDeps;
}

export async function createPlatform(config: AppConfig, options: { mailer?: Mailer | null; fetchImpl?: typeof fetch; dbPath?: string } = {}): Promise<Platform> {
  const db = openDatabase(options.dbPath ?? config.db.path);
  const mailer = options.mailer !== undefined ? options.mailer : config.email ? (config.email.transport === 'smtp' ? createSmtpMailer(config.email.smtpUrl, config.email.from) : createOutboxMailer(config.email.dir, config.email.from)) : null;
  const quarantine = new Quarantine(config.security.quarantineDir);
  await quarantine.init();
  return {
    db,
    auth: new AuthService(db, config, mailer),
    oauth: new OAuthService({ google: config.auth.google, github: config.auth.github }, config.auth.baseUrl, options.fetchImpl),
    security: { documents: new DocumentRepository(db), scanner: new SecurityScanner(config.security, options.fetchImpl), quarantine },
  };
}
