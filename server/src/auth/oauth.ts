import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { OAuthClient } from '../config.js';
import { AppError, errorMessage } from '../errors.js';
import { logger } from '../util/logger.js';

export type OAuthProvider = 'google' | 'github';
export const OAUTH_PROVIDERS: OAuthProvider[] = ['google', 'github'];

export interface OAuthIdentity {
  provider: OAuthProvider;
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  avatarUrl: string | null;
}

interface Transaction {
  provider: OAuthProvider;
  verifier: string;
  nonce: string;
  next: string;
  binding: string;
  expires: number;
}

const ENDPOINTS = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
  },
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email',
    user: 'https://api.github.com/user',
    emails: 'https://api.github.com/user/emails',
  },
} as const;

const TX_TTL_MS = 10 * 60_000;
const random = (bytes = 32) => randomBytes(bytes).toString('base64url');
const challenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

export const OAUTH_BINDING_COOKIE = 'dh_oauth';

export function safeNext(raw: unknown): string {
  return typeof raw === 'string' && /^#\/[a-z0-9-]{1,40}$/.test(raw) ? raw : '#/accueil';
}

const sameString = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new AppError('FORBIDDEN', 'Jeton d’identité invalide.');
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new AppError('FORBIDDEN', 'Jeton d’identité illisible.');
  }
}

export class OAuthService {
  private readonly pending = new Map<string, Transaction>();

  constructor(
    private readonly clients: Partial<Record<OAuthProvider, OAuthClient | null>>,
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  providers(): OAuthProvider[] {
    return OAUTH_PROVIDERS.filter((p) => this.clients[p]);
  }

  redirectUri(provider: OAuthProvider): string {
    return `${this.baseUrl}/api/auth/oauth/${provider}/callback`;
  }

  private client(provider: OAuthProvider): OAuthClient {
    const client = this.clients[provider];
    if (!client) throw new AppError('NOT_FOUND', 'Ce fournisseur de connexion n’est pas configuré.');
    return client;
  }

  start(provider: OAuthProvider, next: unknown): { url: string; binding: string } {
    const client = this.client(provider);
    const now = Date.now();
    for (const [key, tx] of this.pending) if (tx.expires < now) this.pending.delete(key);
    if (this.pending.size > 10_000) throw new AppError('RATE_LIMITED', 'Trop de connexions en cours, réessayez dans un instant.');
    const state = random();
    const tx: Transaction = { provider, verifier: random(48), nonce: random(), next: safeNext(next), binding: random(), expires: now + TX_TTL_MS };
    this.pending.set(state, tx);
    const params = new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: this.redirectUri(provider),
      response_type: 'code',
      scope: ENDPOINTS[provider].scope,
      state,
      code_challenge: challenge(tx.verifier),
      code_challenge_method: 'S256',
      ...(provider === 'google' ? { nonce: tx.nonce, prompt: 'select_account' } : { allow_signup: 'true' }),
    });
    return { url: `${ENDPOINTS[provider].authorize}?${params.toString()}`, binding: tx.binding };
  }

  async finish(provider: OAuthProvider, query: { code?: unknown; state?: unknown; error?: unknown }, binding: string | undefined): Promise<{ identity: OAuthIdentity; next: string }> {
    const client = this.client(provider);
    if (typeof query.error === 'string') throw new AppError('FORBIDDEN', 'La connexion a été refusée ou annulée chez le fournisseur.');
    if (typeof query.state !== 'string' || typeof query.code !== 'string' || query.code.length > 2048) throw new AppError('FORBIDDEN', 'Réponse du fournisseur incomplète.');
    const tx = this.pending.get(query.state);
    this.pending.delete(query.state);
    if (!tx || tx.expires < Date.now() || tx.provider !== provider) throw new AppError('FORBIDDEN', 'Session de connexion expirée ou invalide (state). Recommencez la connexion.');
    if (!binding || !sameString(binding, tx.binding)) throw new AppError('FORBIDDEN', 'Cette connexion n’a pas été lancée depuis ce navigateur.');
    try {
      const identity = provider === 'google' ? await this.finishGoogle(client, query.code, tx) : await this.finishGithub(client, query.code, tx);
      return { identity, next: tx.next };
    } catch (error) {
      if (error instanceof AppError) throw error;
      logger.warn('oauth.exchange_failed', { provider, error: errorMessage(error) });
      throw new AppError('FORBIDDEN', 'Échange avec le fournisseur impossible. Réessayez.');
    }
  }

  private async finishGoogle(client: OAuthClient, code: string, tx: Transaction): Promise<OAuthIdentity> {
    const res = await this.fetchImpl(ENDPOINTS.google.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ code, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: this.redirectUri('google'), grant_type: 'authorization_code', code_verifier: tx.verifier }),
    });
    if (!res.ok) throw new AppError('FORBIDDEN', 'Le fournisseur a refusé le code d’autorisation.');
    const body = (await res.json()) as { id_token?: string };
    if (!body.id_token) throw new AppError('FORBIDDEN', 'Jeton d’identité manquant.');
    const claims = decodeJwtPayload(body.id_token);
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!ENDPOINTS.google.issuers.includes(String(claims.iss) as never)) throw new AppError('FORBIDDEN', 'Émetteur du jeton inattendu.');
    if (!aud.includes(client.clientId)) throw new AppError('FORBIDDEN', 'Jeton destiné à une autre application.');
    if (typeof claims.exp !== 'number' || claims.exp * 1000 < Date.now()) throw new AppError('FORBIDDEN', 'Jeton d’identité expiré.');
    if (typeof claims.nonce !== 'string' || !sameString(claims.nonce, tx.nonce)) throw new AppError('FORBIDDEN', 'Jeton d’identité rejoué ou invalide (nonce).');
    if (typeof claims.sub !== 'string' || !claims.sub) throw new AppError('FORBIDDEN', 'Identifiant fournisseur manquant.');
    return {
      provider: 'google',
      providerUserId: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : null,
      emailVerified: claims.email_verified === true || claims.email_verified === 'true',
      displayName: typeof claims.name === 'string' ? claims.name.slice(0, 80) : '',
      avatarUrl: typeof claims.picture === 'string' && claims.picture.startsWith('https://') ? claims.picture.slice(0, 500) : null,
    };
  }

  private async finishGithub(client: OAuthClient, code: string, tx: Transaction): Promise<OAuthIdentity> {
    const res = await this.fetchImpl(ENDPOINTS.github.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ code, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: this.redirectUri('github'), code_verifier: tx.verifier }),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
    if (!res.ok || !body.access_token) throw new AppError('FORBIDDEN', 'Le fournisseur a refusé le code d’autorisation.');
    const headers = { authorization: `Bearer ${body.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'DocuHero' };
    const [userRes, emailsRes] = await Promise.all([this.fetchImpl(ENDPOINTS.github.user, { headers }), this.fetchImpl(ENDPOINTS.github.emails, { headers })]);
    if (!userRes.ok) throw new AppError('FORBIDDEN', 'Profil fournisseur indisponible.');
    const user = (await userRes.json()) as { id?: number; login?: string; name?: string | null; avatar_url?: string };
    const emails = emailsRes.ok ? ((await emailsRes.json()) as { email: string; primary: boolean; verified: boolean }[]) : [];
    if (typeof user.id !== 'number') throw new AppError('FORBIDDEN', 'Identifiant fournisseur manquant.');
    const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified) ?? null;
    return {
      provider: 'github',
      providerUserId: String(user.id),
      email: primary?.email ?? null,
      emailVerified: Boolean(primary?.verified),
      displayName: (user.name ?? user.login ?? '').slice(0, 80),
      avatarUrl: typeof user.avatar_url === 'string' && user.avatar_url.startsWith('https://') ? user.avatar_url.slice(0, 500) : null,
    };
  }
}
