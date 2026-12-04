import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const projectRoot = resolve(serverRoot, '..');

loadEnv({ path: [resolve(projectRoot, '.env'), resolve(serverRoot, '.env')], quiet: true });

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function float(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function str(name: string, fallback: string): string {
  const raw = process.env[name];
  return raw === undefined || raw.trim() === '' ? fallback : raw.trim();
}

export type EmailConfig = { transport: 'smtp'; smtpUrl: string; from: string } | { transport: 'outbox'; dir: string; from: string };

export type EmbeddingsProviderSetting = 'auto' | 'transformers' | 'hashing';

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  return raw === 'true' || raw === '1' || raw === 'yes';
}

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export interface ClamdSettings {
  host: string;
  port: number;
  socket?: string;
  timeoutMs: number;
  retries: number;
  maxStreamBytes: number;
}

export interface AppConfig {
  port: number;
  dataDir: string;
  serverRoot: string;
  llm: {
    apiKey: string;
    baseUrl: string;
    model: string;
    fastModel: string;
    timeoutMs: number;
    concurrency: number;
    tokensPerMinute: number;
  };
  embeddings: { provider: EmbeddingsProviderSetting; model: string; cacheDir: string };
  rag: { topK: number; minScore: number; rerank: boolean };
  pipeline: { maxSteps: number; maxAttempts: number; maxTokens: number; timeoutMs: number };
  production: boolean;
  db: { path: string; backupDir: string };
  auth: {
    secret: string;
    secretGenerated: boolean;
    baseUrl: string;
    sessionTtlHours: number;
    cookieSecure: boolean;
    google: OAuthClient | null;
    github: OAuthClient | null;
    loginAttemptsPer15Min: number;
  };
  email: EmailConfig | null;
  security: {
    clamd: ClamdSettings | null;
    quarantineDir: string;
    quarantineRetentionHours: number;
    maxUnzippedBytes: number;
    maxZipRatio: number;
    maxZipEntries: number;
    maxNesting: number;
    userQuotaBytes: number;
    uploadsPerMinute: number;
    infectedAlertThreshold: number;
    hashReputation: { url: string; apiKey: string } | null;
  };
  limits: {
    maxFileBytes: number;
    maxFilesPerUpload: number;
    maxPages: number;
    maxChars: number;
    ocrMaxPages: number;
    maxAnalysisChars: number;
    heavyRequestsPerMinute: number;
  };
  ocrLangs: string[];
}

function emailConfig(production: boolean, dataDir: string): EmailConfig | null {
  const from = str('EMAIL_FROM', 'DocuHero <no-reply@localhost>');
  const smtpUrl = process.env.SMTP_URL?.trim() ?? '';
  const mode = str('EMAIL_TRANSPORT', smtpUrl ? 'smtp' : production ? 'none' : 'outbox').toLowerCase();
  if (mode === 'none') return null;
  if (mode === 'smtp') {
    if (!smtpUrl) throw new Error('EMAIL_TRANSPORT=smtp exige SMTP_URL.');
    return { transport: 'smtp', smtpUrl, from };
  }
  if (mode === 'outbox') {
    if (production) throw new Error('EMAIL_TRANSPORT=outbox est réservé au développement : configurez SMTP_URL en production.');
    return { transport: 'outbox', dir: resolve(dataDir, 'outbox'), from };
  }
  throw new Error(`EMAIL_TRANSPORT inconnu : ${mode} (valeurs : smtp, outbox, none).`);
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const provider = str('EMBEDDINGS_PROVIDER', 'auto');
  const production = process.env.NODE_ENV === 'production';
  const dataDir = resolve(projectRoot, str('DATA_DIR', './data'));
  const secretRaw = process.env.AUTH_SECRET?.trim() ?? '';
  const oauth = (prefix: string): OAuthClient | null => {
    const clientId = process.env[`${prefix}_CLIENT_ID`]?.trim() ?? '';
    const clientSecret = process.env[`${prefix}_CLIENT_SECRET`]?.trim() ?? '';
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  };
  const clamdHost = process.env.CLAMD_HOST?.trim() ?? '';
  const clamdSocket = process.env.CLAMD_SOCKET?.trim() ?? '';
  const base: AppConfig = {
    port: int('PORT', 8787),
    dataDir,
    serverRoot,
    llm: {
      apiKey: process.env.GROQ_API_KEY?.trim() ?? '',
      baseUrl: str('LLM_BASE_URL', 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
      model: str('GROQ_MODEL', 'openai/gpt-oss-120b'),
      fastModel: str('GROQ_FAST_MODEL', 'openai/gpt-oss-20b'),
      timeoutMs: int('LLM_TIMEOUT_MS', 60_000),
      tokensPerMinute: int('LLM_TOKENS_PER_MINUTE', 8000),
      concurrency: int('LLM_CONCURRENCY', 2),
    },
    embeddings: {
      provider: (['auto', 'transformers', 'hashing'].includes(provider) ? provider : 'auto') as EmbeddingsProviderSetting,
      model: str('EMBEDDINGS_MODEL', 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'),
      cacheDir: resolve(serverRoot, '.cache', 'models'),
    },
    rag: {
      topK: int('RAG_TOP_K', 6),
      minScore: float('RAG_MIN_SCORE', 0.05),
      rerank: str('RAG_RERANK', 'true') !== 'false',
    },
    production,
    db: { path: resolve(dataDir, str('DATABASE_FILE', 'docuhero.sqlite')), backupDir: resolve(dataDir, 'backups') },
    auth: {
      secret: secretRaw.length >= 32 ? secretRaw : randomBytes(32).toString('hex'),
      secretGenerated: secretRaw.length < 32,
      baseUrl: str('APP_BASE_URL', `http://localhost:${int('PORT', 8787)}`).replace(/\/+$/, ''),
      sessionTtlHours: int('SESSION_TTL_HOURS', 24 * 14),
      cookieSecure: bool('COOKIE_SECURE', production),
      google: oauth('GOOGLE'),
      github: oauth('GITHUB'),
      loginAttemptsPer15Min: int('AUTH_ATTEMPTS_PER_15_MIN', 20),
    },
    email: emailConfig(production, dataDir),
    security: {
      clamd:
        clamdHost || clamdSocket
          ? {
              host: clamdHost || '127.0.0.1',
              port: int('CLAMD_PORT', 3310),
              ...(clamdSocket ? { socket: clamdSocket } : {}),
              timeoutMs: int('CLAMD_TIMEOUT_MS', 30_000),
              retries: Math.min(5, int('CLAMD_RETRIES', 2)),
              maxStreamBytes: int('CLAMD_MAX_STREAM_MB', 25) * 1024 * 1024,
            }
          : null,
      quarantineDir: resolve(dataDir, str('QUARANTINE_DIR', 'quarantine')),
      quarantineRetentionHours: int('QUARANTINE_RETENTION_HOURS', 72),
      maxUnzippedBytes: int('MAX_UNZIPPED_MB', 200) * 1024 * 1024,
      maxZipRatio: int('MAX_ZIP_RATIO', 100),
      maxZipEntries: int('MAX_ZIP_ENTRIES', 2000),
      maxNesting: int('MAX_ZIP_NESTING', 1),
      userQuotaBytes: int('USER_QUOTA_MB', 2048) * 1024 * 1024,
      uploadsPerMinute: int('UPLOADS_PER_MINUTE', 20),
      infectedAlertThreshold: int('INFECTED_ALERT_THRESHOLD', 3),
      hashReputation: bool('HASH_REPUTATION_ENABLED', false) && process.env.HASH_REPUTATION_API_KEY
        ? { url: str('HASH_REPUTATION_URL', 'https://www.virustotal.com/api/v3/files/{sha256}'), apiKey: process.env.HASH_REPUTATION_API_KEY.trim() }
        : null,
    },
    pipeline: {
      maxSteps: int('PIPELINE_MAX_STEPS', 12),
      maxAttempts: Math.min(3, int('PIPELINE_MAX_ATTEMPTS', 2)),
      maxTokens: int('PIPELINE_MAX_TOKENS', 3_000_000),
      timeoutMs: int('PIPELINE_TIMEOUT_MS', 1_800_000),
    },
    limits: {
      maxFileBytes: int('MAX_FILE_MB', 20) * 1024 * 1024,
      maxFilesPerUpload: int('MAX_FILES_PER_UPLOAD', 10),
      maxPages: int('MAX_PAGES', 300),
      maxChars: int('MAX_CHARS', 1_500_000),
      ocrMaxPages: int('OCR_MAX_PAGES', 30),
      maxAnalysisChars: int('MAX_ANALYSIS_CHARS', 400_000),
      heavyRequestsPerMinute: int('HEAVY_REQUESTS_PER_MINUTE', 40),
    },
    ocrLangs: str('OCR_LANGS', 'eng+fra').split('+').filter((l) => l === 'eng' || l === 'fra'),
  };
  return { ...base, ...overrides };
}
