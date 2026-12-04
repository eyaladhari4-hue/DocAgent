import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import supertest from 'supertest';
import { createOutboxMailer, type Mail } from '../../src/auth/mailer.js';
import { partitionOf } from '../../src/auth/partition.js';
import { hashPassword } from '../../src/auth/passwords.js';
import { createPlatform, type Platform } from '../../src/bootstrap.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { createApp } from '../../src/http/app.js';
import { ingestUpload, type IngestDeps, type Owner } from '../../src/ingest/service.js';
import type { LLMProvider } from '../../src/llm/provider.js';
import { HashingEmbedder, type Embedder } from '../../src/rag/embeddings.js';
import { Retriever } from '../../src/rag/retriever.js';
import { Store } from '../../src/store/store.js';
import type { DocumentRecord, Workspace } from '../../src/types.js';
import { FakeClamd } from './fakeClamd.js';

export const USER_A_ID = '11111111-1111-4111-8111-111111111111';
export const USER_B_ID = '22222222-2222-4222-8222-222222222222';
export const SESSION_A = partitionOf(USER_A_ID);
export const SESSION_B = partitionOf(USER_B_ID);
export const PASSWORD_A = 'Hammer-Of-Thor-2026';
export const PASSWORD_B = 'Bifrost-Bridge-2026';

export interface Harness {
  config: AppConfig;
  store: Store;
  retriever: Retriever;
  llm: LLMProvider;
  dataDir: string;
  platform: Platform;
  clamd: FakeClamd | null;
  mails: Mail[];
  deps: IngestDeps;
  tokens: { A: string; B: string };
  app: ReturnType<typeof createApp>;
  client: (user?: 'A' | 'B' | 'new') => ReturnType<typeof supertest.agent>;
  anonymous: () => ReturnType<typeof supertest.agent>;
  owner: (sessionId: string) => Owner;
  ingest: (sessionId: string, name: string, content: Buffer | string, workspace?: Workspace) => Promise<DocumentRecord>;
  cleanup: () => Promise<void>;
}

export interface HarnessOptions {
  clamd?: boolean;
  email?: boolean | 'outbox';
  fetchImpl?: typeof fetch;
}

export async function createHarness(llm: LLMProvider, embedder: Embedder = new HashingEmbedder(), overrides: Partial<AppConfig> = {}, options: HarnessOptions = {}): Promise<Harness> {
  const dataDir = await mkdtemp(join(tmpdir(), 'docagent-test-'));
  const clamd = options.clamd === false ? null : new FakeClamd();
  const port = clamd ? await clamd.start() : 0;
  const base = loadConfig();
  const config: AppConfig = {
    ...base,
    dataDir,
    llm: { ...base.llm, concurrency: 2 },
    limits: { ...base.limits, heavyRequestsPerMinute: 1000 },
    db: { path: join(dataDir, 'docuhero.sqlite'), backupDir: join(dataDir, 'backups') },
    auth: { ...base.auth, secret: 'test-secret-'.padEnd(48, 'x'), secretGenerated: false, baseUrl: 'http://127.0.0.1:8787', cookieSecure: false, loginAttemptsPer15Min: 1000, google: { clientId: 'google-client', clientSecret: 'google-secret' }, github: { clientId: 'github-client', clientSecret: 'github-secret' } },
    security: {
      ...base.security,
      clamd: clamd ? { host: '127.0.0.1', port, timeoutMs: 2000, retries: 1, maxStreamBytes: 25 * 1024 * 1024 } : null,
      quarantineDir: join(dataDir, 'quarantine'),
      uploadsPerMinute: 1000,
      hashReputation: null,
    },
    ...overrides,
  };
  const mails: Mail[] = [];
  if (options.email === 'outbox') config.email = { transport: 'outbox', dir: join(dataDir, 'outbox'), from: 'DocuHero <test@localhost>' };
  const recorder = { send: async (mail: Mail) => void mails.push(mail) };
  const mailer = options.email === 'outbox' ? (() => { const box = createOutboxMailer(join(dataDir, 'outbox'), 'DocuHero <test@localhost>'); return { kind: 'outbox' as const, send: async (mail: Mail) => { mails.push(mail); await box.send(mail); } }; })() : options.email ? recorder : null;
  const platform = await createPlatform(config, { mailer, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  const store = new Store(dataDir);
  await store.init();
  const retriever = new Retriever(store, embedder);
  const users = platform.auth.users;
  const userA = users.create({ id: USER_A_ID, email: 'alice@docuhero.test', passwordHash: await hashPassword(PASSWORD_A), displayName: 'Alice', emailVerified: true });
  const userB = users.create({ id: USER_B_ID, email: 'bob@docuhero.test', passwordHash: await hashPassword(PASSWORD_B), displayName: 'Bob', emailVerified: true });
  const tokens = { A: platform.auth.issueSession(userA).token, B: platform.auth.issueSession(userB).token };
  const app = createApp({ config, store, llm, retriever, auth: platform.auth, oauth: platform.oauth, security: platform.security, staticDir: join(dataDir, 'no-static') });
  const deps: IngestDeps = { config, store, retriever, security: platform.security };
  const owner = (sessionId: string): Owner => {
    if (sessionId === SESSION_A) return { userId: USER_A_ID, partition: SESSION_A };
    if (sessionId === SESSION_B) return { userId: USER_B_ID, partition: SESSION_B };
    throw new Error(`Unknown test session ${sessionId}`);
  };
  return {
    config,
    store,
    retriever,
    llm,
    dataDir,
    platform,
    clamd,
    mails,
    deps,
    tokens,
    app,
    client: (user = 'new') => {
      if (user !== 'new') return supertest.agent(app).set('Cookie', `dh_session=${tokens[user]}`);
      const fresh = users.create({ email: `user-${randomUUID()}@docuhero.test`, displayName: 'Utilisateur de test', emailVerified: true });
      return supertest.agent(app).set('Cookie', `dh_session=${platform.auth.issueSession(fresh).token}`);
    },
    anonymous: () => supertest.agent(app),
    owner,
    ingest: (sessionId, name, content, workspace = 'intelligence') => ingestUpload(deps, owner(sessionId), workspace, name, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')),
    cleanup: async () => {
      await store.flush();
      platform.db.close();
      await clamd?.stop();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
