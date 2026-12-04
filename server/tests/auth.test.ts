import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteUserCompletely } from '../src/account/deleteUser.js';
import { partitionOf } from '../src/auth/partition.js';
import { backupDatabase } from '../src/db/database.js';
import { appliedVersions, migrate, rollback } from '../src/db/migrations.js';
import { scopedSearcher } from '../src/agents/orchestrator.js';
import { proposalText } from './helpers/fixtures.js';
import { createHarness, PASSWORD_A, SESSION_A, SESSION_B, USER_A_ID, USER_B_ID, type Harness } from './helpers/harness.js';
import { fullAnalysisLLM } from './helpers/scriptedLlm.js';

const cookieOf = (res: { headers: Record<string, unknown> }, name: string): string | undefined =>
  ([] as string[]).concat((res.headers['set-cookie'] as string[] | undefined) ?? []).find((c) => c.startsWith(`${name}=`));

describe('email and password accounts (no e-mail service configured)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness(fullAnalysisLLM());
  });
  afterAll(async () => h.cleanup());

  it('registers, keeps a persistent session, logs out and logs back in', async () => {
    const agent = h.anonymous();
    expect((await agent.get('/api/auth/config').expect(200)).body).toMatchObject({ providers: ['google', 'github'], email: false, verificationRequired: false });
    await agent.post('/api/auth/register').send({ email: 'carol@docuhero.test', password: 'court' }).expect(400);
    const reg = await agent.post('/api/auth/register').send({ email: 'Carol@DocuHero.test', password: 'Valkyrie-Shield-7', displayName: 'Carol' }).expect(201);
    expect(reg.body.user).toMatchObject({ email: 'carol@docuhero.test', displayName: 'Carol', emailVerified: false, hasPassword: true });
    expect(reg.body.user.password_hash).toBeUndefined();
    const cookie = cookieOf(reg, 'dh_session')!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Expires=/);
    expect((await agent.get('/api/auth/me').expect(200)).body.user.email).toBe('carol@docuhero.test');
    await agent.get('/api/documents').expect(200);
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/auth/me').expect(401);
    await agent.get('/api/documents').expect(401);
    const row = h.platform.auth.users.findByEmail('carol@docuhero.test')!;
    expect(row.password_hash).toMatch(/^\$argon2id\$/);
    const login = await agent.post('/api/auth/login').send({ email: 'carol@docuhero.test', password: 'Valkyrie-Shield-7' }).expect(200);
    expect(cookieOf(login, 'dh_session')).toBeDefined();
    expect(h.platform.auth.users.findById(row.id)?.last_login_at).not.toBeNull();
  });

  it('answers wrong password and unknown e-mail with the same neutral message', async () => {
    const wrong = await h.anonymous().post('/api/auth/login').send({ email: 'alice@docuhero.test', password: 'Pas-le-bon-1' }).expect(401);
    const unknown = await h.anonymous().post('/api/auth/login').send({ email: 'nobody@docuhero.test', password: 'Pas-le-bon-1' }).expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
    await h.anonymous().post('/api/auth/register').send({ email: 'alice@docuhero.test', password: 'Autre-Mot-De-Passe-9' }).expect(409);
    await h.anonymous().post('/api/auth/password/forgot').send({ email: 'alice@docuhero.test' }).expect(503);
  });

  it('expires sessions server-side and refuses forged or expired cookies', async () => {
    const { token } = h.platform.auth.issueSession(h.platform.auth.users.findById(USER_A_ID)!);
    await h.anonymous().set('Cookie', `dh_session=${token}`).get('/api/documents').expect(200);
    h.platform.db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(new Date(Date.now() - 1000).toISOString(), createHash('sha256').update(token).digest('hex'));
    const expired = await h.anonymous().set('Cookie', `dh_session=${token}`).get('/api/documents').expect(401);
    expect(expired.body.error.code).toBe('UNAUTHENTICATED');
    await h.anonymous().set('Cookie', 'dh_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA').get('/api/documents').expect(401);
  });

  it('protects every private route on the backend', async () => {
    const anon = h.anonymous();
    for (const [method, path] of [
      ['get', '/api/documents'],
      ['get', `/api/documents/${USER_A_ID}`],
      ['post', '/api/documents/text'],
      ['get', '/api/reports'],
      ['post', '/api/chat'],
      ['get', '/api/overview'],
      ['post', '/api/voice/interpret'],
      ['get', '/api/documents/security'],
      ['post', '/api/account/claim-legacy'],
      ['patch', '/api/auth/me'],
    ] as const) {
      const res = await anon[method](path).send({});
      expect(res.status, `${method} ${path}`).toBe(401);
    }
    await anon.get('/api/health').expect(200);
  });

  it('updates the profile and never accepts a user id from the client', async () => {
    const client = h.client('A');
    const res = await client.patch('/api/auth/me').send({ displayName: 'Alice Martin', avatarUrl: 'https://images.example/alice.png', id: USER_B_ID, email: 'x@y.z' }).expect(200);
    expect(res.body.user).toMatchObject({ id: USER_A_ID, displayName: 'Alice Martin', email: 'alice@docuhero.test', avatarUrl: 'https://images.example/alice.png' });
    await client.patch('/api/auth/me').send({ avatarUrl: 'javascript:alert(1)' }).expect(400);
    const up = await client.post('/api/documents').field('workspace', 'analyze').field('user_id', USER_B_ID).field('userId', USER_B_ID).attach('files', Buffer.from(proposalText()), 'p.txt').expect(201);
    expect(h.platform.security.documents.byId(up.body.results[0].document.id)?.user_id).toBe(USER_A_ID);
  });

  it('refuses cross-site state-changing requests', async () => {
    await h.client('A').post('/api/documents/text').set('Origin', 'https://evil.example').send({ workspace: 'analyze', text: 'x' }).expect(403);
    await h.client('A').post('/api/documents/text').set('Origin', 'http://127.0.0.1:8787').send({ workspace: 'analyze', text: 'Bonjour' }).expect(201);
  });

  it('deletes a user explicitly: files first, then rows', async () => {
    const user = h.platform.auth.users.create({ email: 'dave@docuhero.test', displayName: 'Dave' });
    const owner = { userId: user.id, partition: partitionOf(user.id) };
    const { ingestUpload } = await import('../src/ingest/service.js');
    const doc = await ingestUpload(h.deps, owner, 'analyze', 'note.txt', Buffer.from('Note de Dave.'));
    expect(existsSync(`${h.dataDir}/sessions/${owner.partition}/documents/${doc.id}/original.bin`)).toBe(true);
    await deleteUserCompletely(h.platform.db, h.store, h.platform.security.quarantine, user.id);
    expect(existsSync(`${h.dataDir}/sessions/${owner.partition}`)).toBe(false);
    expect(h.platform.auth.users.findById(user.id)).toBeNull();
    expect(h.platform.security.documents.byId(doc.id)).toBeNull();
  });
});

describe('rate limiting', () => {
  it('limits login attempts', async () => {
    const h = await createHarness(fullAnalysisLLM());
    try {
      h.config.auth.loginAttemptsPer15Min = 3;
      const { createApp } = await import('../src/http/app.js');
      const supertest = (await import('supertest')).default;
      const app = createApp({ config: h.config, store: h.store, llm: h.llm, retriever: h.retriever, auth: h.platform.auth, oauth: h.platform.oauth, security: h.platform.security });
      for (let i = 0; i < 3; i++) await supertest(app).post('/api/auth/login').send({ email: 'alice@docuhero.test', password: 'mauvais-1234' }).expect(401);
      const limited = await supertest(app).post('/api/auth/login').send({ email: 'alice@docuhero.test', password: PASSWORD_A }).expect(429);
      expect(limited.body.error.code).toBe('RATE_LIMITED');
    } finally {
      await h.cleanup();
    }
  });
});

describe('e-mail verification and password reset (e-mail service configured)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness(fullAnalysisLLM(), undefined, {}, { email: true });
  });
  afterAll(async () => h.cleanup());
  const tokenIn = (text: string) => decodeURIComponent(/token=([^\s]+)/.exec(text)![1]);

  it('requires verification before the first login, without revealing existing accounts', async () => {
    const first = await h.anonymous().post('/api/auth/register').send({ email: 'erin@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(202);
    const again = await h.anonymous().post('/api/auth/register').send({ email: 'erin@docuhero.test', password: 'Autre-Valeur-77' }).expect(202);
    expect(again.body).toEqual(first.body);
    expect(cookieOf(first, 'dh_session')).toBeUndefined();
    expect(h.mails.map((m) => m.subject)).toEqual(['DocuHero — vérifiez votre adresse e-mail', 'DocuHero — activez votre compte']);
    expect(h.mails[1].action?.url).toMatch(/#\/reinitialisation\?token=/);
    const denied = await h.anonymous().post('/api/auth/login').send({ email: 'erin@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(403);
    expect(denied.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    const token = tokenIn(h.mails[0].text);
    await h.anonymous().post('/api/auth/email/verify').send({ token: `${token}x` }).expect(400);
    expect((await h.anonymous().post('/api/auth/email/verify').send({ token }).expect(200)).body.user.emailVerified).toBe(true);
    await h.anonymous().post('/api/auth/login').send({ email: 'erin@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(200);
  });

  it('always sends a usable link when an existing address registers again', async () => {
    await h.anonymous().post('/api/auth/register').send({ email: 'hugo@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(202);
    const before = h.mails.length;
    await h.anonymous().post('/api/auth/register').send({ email: 'hugo@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(202);
    const same = h.mails[before];
    expect(same.subject).toBe('DocuHero — vérifiez votre adresse e-mail');
    expect(same.action?.url).toMatch(/#\/verification\?token=/);
    await h.anonymous().post('/api/auth/register').send({ email: 'hugo@docuhero.test', password: 'Pas-Le-Meme-Secret-77' }).expect(202);
    const activation = h.mails.at(-1)!;
    expect(activation.subject).toBe('DocuHero — activez votre compte');
    const token = decodeURIComponent(activation.action!.url.split('token=')[1]);
    await h.anonymous().post('/api/auth/password/reset').send({ token, password: 'Nouveau-Marteau-Uru-2026' }).expect(200);
    await h.anonymous().post('/api/auth/login').send({ email: 'hugo@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(401);
    await h.anonymous().post('/api/auth/login').send({ email: 'hugo@docuhero.test', password: 'Nouveau-Marteau-Uru-2026' }).expect(200);
    await h.anonymous().post('/api/auth/register').send({ email: 'hugo@docuhero.test', password: 'Encore-Autre-Chose-88' }).expect(202);
    const notice = h.mails.at(-1)!;
    expect(notice.subject).toBe('DocuHero — vous avez déjà un compte');
    expect(notice.text).toContain('#/connexion');
    expect(notice.action?.url).toMatch(/#\/reinitialisation\?token=/);
  });

  it('resets a password once, closes every session, and answers neutrally', async () => {
    const before = h.mails.length;
    const unknown = await h.anonymous().post('/api/auth/password/forgot').send({ email: 'ghost@docuhero.test' }).expect(202);
    const known = await h.anonymous().post('/api/auth/password/forgot').send({ email: 'alice@docuhero.test' }).expect(202);
    expect(unknown.body).toEqual(known.body);
    expect(h.mails.length).toBe(before + 1);
    const token = tokenIn(h.mails.at(-1)!.text);
    await h.anonymous().post('/api/auth/password/reset').send({ token, password: 'faible' }).expect(400);
    await h.anonymous().post('/api/auth/password/reset').send({ token, password: 'Nouveau-Secret-2026' }).expect(200);
    await h.client('A').get('/api/documents').expect(401);
    await h.anonymous().post('/api/auth/password/reset').send({ token, password: 'Encore-Un-Autre-2026' }).expect(400);
    await h.anonymous().post('/api/auth/login').send({ email: 'alice@docuhero.test', password: PASSWORD_A }).expect(401);
    await h.anonymous().post('/api/auth/login').send({ email: 'alice@docuhero.test', password: 'Nouveau-Secret-2026' }).expect(200);
  });
});

describe('development outbox transport', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness(fullAnalysisLLM(), undefined, {}, { email: 'outbox' });
  });
  afterAll(async () => h.cleanup());

  it('announces the transport honestly and blocks login until the link is opened', async () => {
    expect((await h.anonymous().get('/api/auth/config').expect(200)).body).toMatchObject({ email: true, emailTransport: 'outbox', devMailbox: true, verificationRequired: true });
    await h.anonymous().post('/api/auth/register').send({ email: 'frank@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(202);
    await h.anonymous().post('/api/auth/login').send({ email: 'frank@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(403);
    const box = (await h.anonymous().get('/api/auth/dev/outbox').expect(200)).body;
    expect(box.messages[0]).toMatchObject({ to: 'frank@docuhero.test', subject: 'DocuHero — vérifiez votre adresse e-mail' });
    const link: string = box.messages[0].links[0];
    expect(link).toMatch(/^http:\/\/127\.0\.0\.1:8787\/#\/verification\?token=/);
    const files = readdirSync(join(h.config.dataDir, 'outbox'));
    expect(files.filter((f) => f.endsWith('.eml'))).toHaveLength(1);
    const eml = readFileSync(join(h.config.dataDir, 'outbox', files.find((f) => f.endsWith('.eml'))!), 'utf8');
    expect(eml).toMatch(/Subject: =\?UTF-8\?/);
    expect(eml).toContain('text/html');
    const token = decodeURIComponent(link.split('token=')[1]);
    await h.anonymous().post('/api/auth/email/verify').send({ token }).expect(200);
    await h.anonymous().post('/api/auth/login').send({ email: 'frank@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(200);
  });

  it('resends a verification link without revealing whether the account exists', async () => {
    await h.anonymous().post('/api/auth/register').send({ email: 'gina@docuhero.test', password: 'Mjolnir-Strike-42' }).expect(202);
    const before = h.mails.length;
    const known = await h.anonymous().post('/api/auth/email/resend-public').send({ email: 'gina@docuhero.test' }).expect(202);
    const unknown = await h.anonymous().post('/api/auth/email/resend-public').send({ email: 'nobody@docuhero.test' }).expect(202);
    const verified = await h.anonymous().post('/api/auth/email/resend-public').send({ email: 'alice@docuhero.test' }).expect(202);
    expect(unknown.body).toEqual(known.body);
    expect(verified.body).toEqual(known.body);
    expect(h.mails.slice(before).map((m) => m.to)).toEqual(['gina@docuhero.test']);
  });

  it('only serves the development mailbox to loopback clients', async () => {
    await h.anonymous().get('/api/auth/dev/outbox').set('X-Forwarded-For', '203.0.113.9').expect(404);
  });
});

describe('without the development outbox', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness(fullAnalysisLLM(), undefined, {}, { email: true });
  });
  afterAll(async () => h.cleanup());

  it('hides the development mailbox when real SMTP delivery is used', async () => {
    expect((await h.anonymous().get('/api/auth/config').expect(200)).body).toMatchObject({ emailTransport: 'smtp', devMailbox: false });
    await h.anonymous().get('/api/auth/dev/outbox').expect(404);
  });
});

describe('e-mail transport configuration', () => {
  const env = { ...process.env };
  afterAll(() => {
    process.env = env;
  });
  it('picks SMTP when configured, the outbox in development, nothing in production, and refuses the outbox in production', async () => {
    const { loadConfig } = await import('../src/config.js');
    process.env = { ...env, NODE_ENV: 'development', SMTP_URL: '', EMAIL_TRANSPORT: '' };
    expect(loadConfig().email?.transport).toBe('outbox');
    process.env = { ...env, NODE_ENV: 'development', SMTP_URL: 'smtps://u:p@smtp.example.com:465', EMAIL_TRANSPORT: '' };
    expect(loadConfig().email?.transport).toBe('smtp');
    process.env = { ...env, NODE_ENV: 'production', SMTP_URL: '', EMAIL_TRANSPORT: '' };
    expect(loadConfig().email).toBeNull();
    process.env = { ...env, NODE_ENV: 'production', SMTP_URL: '', EMAIL_TRANSPORT: 'outbox' };
    expect(() => loadConfig()).toThrow(/développement/);
    process.env = { ...env, NODE_ENV: 'development', SMTP_URL: '', EMAIL_TRANSPORT: 'none' };
    expect(loadConfig().email).toBeNull();
  });
});

describe('OAuth 2.0 / OpenID Connect with PKCE', () => {
  let h: Harness;
  let tokenRequests: URLSearchParams[] = [];
  let idClaims: Record<string, unknown> = {};
  let githubEmails: { email: string; primary: boolean; verified: boolean }[] = [];
  const jwt = (claims: Record<string, unknown>) => `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c2lnbmF0dXJl`;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      tokenRequests.push(new URLSearchParams(String(init?.body)));
      return new Response(JSON.stringify({ id_token: jwt(idClaims), access_token: 'at' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url === 'https://github.com/login/oauth/access_token') {
      tokenRequests.push(new URLSearchParams(String(init?.body)));
      return new Response(JSON.stringify({ access_token: 'gh-token' }), { status: 200 });
    }
    if (url === 'https://api.github.com/user') return new Response(JSON.stringify({ id: 4242, login: 'frank', name: 'Frank', avatar_url: 'https://avatars.example/f.png' }), { status: 200 });
    if (url === 'https://api.github.com/user/emails') return new Response(JSON.stringify(githubEmails), { status: 200 });
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  beforeAll(async () => {
    h = await createHarness(fullAnalysisLLM(), undefined, {}, { fetchImpl });
  });
  afterAll(async () => h.cleanup());

  async function begin(provider: 'google' | 'github', next = '#/grot') {
    const agent = h.anonymous();
    const start = await agent.get(`/api/auth/oauth/${provider}/start?next=${encodeURIComponent(next)}`).expect(302);
    const location = new URL(start.headers.location);
    const binding = cookieOf(start, 'dh_oauth')!;
    return { agent, location, binding, state: location.searchParams.get('state')!, nonce: location.searchParams.get('nonce') };
  }

  it('starts with state, nonce and an S256 code challenge bound to this browser', async () => {
    const { location, binding } = await begin('google');
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:8787/api/auth/oauth/google/callback');
    expect(location.searchParams.get('state')).toHaveLength(43);
    expect(location.searchParams.get('nonce')).toHaveLength(43);
    expect(binding).toMatch(/HttpOnly/);
    expect(binding).toMatch(/SameSite=Lax/);
  });

  it('creates an account from a verified Google identity and opens a session', async () => {
    const { agent, location, state, nonce } = await begin('google', '#/grot');
    idClaims = { iss: 'https://accounts.google.com', aud: 'google-client', exp: Math.floor(Date.now() / 1000) + 300, nonce, sub: 'g-1001', email: 'Grace@Example.com', email_verified: true, name: 'Grace', picture: 'https://lh3.example/g.png' };
    tokenRequests = [];
    const cb = await agent.get(`/api/auth/oauth/google/callback?code=abc&state=${state}`).expect(302);
    expect(cb.headers.location).toBe('/#/oauth?statut=ok&suite=%23%2Fgrot');
    const verifier = tokenRequests[0].get('code_verifier')!;
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(location.searchParams.get('code_challenge'));
    expect(tokenRequests[0].get('client_secret')).toBe('google-secret');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user).toMatchObject({ email: 'grace@example.com', authProvider: 'google', emailVerified: true, hasPassword: false });
    const replay = await agent.get(`/api/auth/oauth/google/callback?code=abc&state=${state}`).expect(302);
    expect(replay.headers.location).toMatch(/statut=erreur/);
  });

  it('rejects an invalid state, a missing browser binding, a wrong nonce or audience, and unsafe redirects', async () => {
    const forged = await h.anonymous().get('/api/auth/oauth/google/callback?code=abc&state=forged').expect(302);
    expect(forged.headers.location).toMatch(/statut=erreur/);
    expect(cookieOf(forged, 'dh_session')).toBeUndefined();

    const noBinding = await begin('google');
    const other = h.anonymous();
    expect((await other.get(`/api/auth/oauth/google/callback?code=abc&state=${noBinding.state}`).expect(302)).headers.location).toMatch(/navigateur/);

    const badNonce = await begin('google');
    idClaims = { iss: 'https://accounts.google.com', aud: 'google-client', exp: Math.floor(Date.now() / 1000) + 300, nonce: 'autre', sub: 'g-2', email: 'h@example.com', email_verified: true };
    expect((await badNonce.agent.get(`/api/auth/oauth/google/callback?code=abc&state=${badNonce.state}`)).headers.location).toMatch(/nonce/);

    const badAud = await begin('google');
    idClaims = { iss: 'https://accounts.google.com', aud: 'other-app', exp: Math.floor(Date.now() / 1000) + 300, nonce: badAud.nonce, sub: 'g-3', email: 'i@example.com', email_verified: true };
    expect((await badAud.agent.get(`/api/auth/oauth/google/callback?code=abc&state=${badAud.state}`)).headers.location).toMatch(/statut=erreur/);

    const unsafe = await begin('google', '//evil.example');
    idClaims = { iss: 'accounts.google.com', aud: 'google-client', exp: Math.floor(Date.now() / 1000) + 300, nonce: unsafe.nonce, sub: 'g-4', email: 'j@example.com', email_verified: true };
    expect((await unsafe.agent.get(`/api/auth/oauth/google/callback?code=abc&state=${unsafe.state}`)).headers.location).toBe('/#/oauth?statut=ok&suite=%23%2Faccueil');
  });

  it('links an existing account only when the provider certifies the e-mail', async () => {
    const victim = h.platform.auth.users.create({ email: 'karl@example.com', passwordHash: 'x', emailVerified: false });
    const unverified = await begin('google');
    idClaims = { iss: 'https://accounts.google.com', aud: 'google-client', exp: Math.floor(Date.now() / 1000) + 300, nonce: unverified.nonce, sub: 'g-karl', email: 'karl@example.com', email_verified: false };
    expect((await unverified.agent.get(`/api/auth/oauth/google/callback?code=abc&state=${unverified.state}`)).headers.location).toMatch(/certifi/);
    expect(h.platform.auth.users.findById(victim.id)).toMatchObject({ auth_provider: 'email', provider_user_id: null, password_hash: 'x' });

    const verified = await begin('google');
    idClaims = { ...idClaims, nonce: verified.nonce, email_verified: true };
    await verified.agent.get(`/api/auth/oauth/google/callback?code=abc&state=${verified.state}`).expect(302);
    expect(h.platform.auth.users.findById(victim.id)).toMatchObject({ auth_provider: 'google', provider_user_id: 'g-karl', email_verified: 1, password_hash: null });
  });

  it('signs in with GitHub using its verified primary e-mail', async () => {
    githubEmails = [{ email: 'frank@example.com', primary: true, verified: true }];
    const { agent, state } = await begin('github');
    tokenRequests = [];
    expect((await agent.get(`/api/auth/oauth/github/callback?code=gh&state=${state}`).expect(302)).headers.location).toMatch(/statut=ok/);
    expect(tokenRequests[0].get('code_verifier')).toBeTruthy();
    expect((await agent.get('/api/auth/me').expect(200)).body.user).toMatchObject({ email: 'frank@example.com', authProvider: 'github', displayName: 'Frank' });
    githubEmails = [{ email: 'nope@example.com', primary: true, verified: false }];
    const second = await begin('github');
    const res = await second.agent.get(`/api/auth/oauth/github/callback?code=gh&state=${second.state}`);
    expect(res.headers.location).toMatch(/statut=ok/);
  });

  it('only offers configured providers', async () => {
    const plain = await createHarness(fullAnalysisLLM(), undefined, {}, {});
    try {
      plain.config.auth.github = null;
      const { OAuthService } = await import('../src/auth/oauth.js');
      const svc = new OAuthService({ google: plain.config.auth.google, github: null }, plain.config.auth.baseUrl);
      expect(svc.providers()).toEqual(['google']);
      expect(() => svc.start('github', '#/accueil')).toThrow(/configuré/);
    } finally {
      await plain.cleanup();
    }
  });
});

describe('isolation between users', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness(fullAnalysisLLM());
  });
  afterAll(async () => h.cleanup());

  it('never lets one user reach another user’s documents, results, reports, conversations or passages', async () => {
    const alice = h.client('A');
    const bob = h.client('B');
    const doc = (await alice.post('/api/documents').field('workspace', 'intelligence').attach('files', Buffer.from(proposalText()), 'secret.txt').expect(201)).body.results[0].document;
    const report = (await alice.post('/api/reports').send({ documentIds: [doc.id] }).expect(202)).body.report;
    const chat = (await alice.post('/api/chat').send({ question: 'Quel est le budget total alloué au projet ?', documentIds: [doc.id] }).expect(200)).body;
    for (const path of [`/api/documents/${doc.id}`, `/api/documents/${doc.id}/original`, `/api/documents/${doc.id}/analysis`, `/api/documents/${doc.id}/export?format=txt`, `/api/documents/${doc.id}/security`, `/api/reports/${report.id}`, `/api/conversations/${chat.conversationId}`]) {
      expect((await bob.get(path)).status, path).toBe(404);
    }
    await bob.post(`/api/documents/${doc.id}/analysis`).send({}).expect(404);
    await bob.post(`/api/documents/${doc.id}/rescan`).expect(404);
    await bob.delete(`/api/documents/${doc.id}`).expect(404);
    await bob.post('/api/chat').send({ question: 'budget ?', documentIds: [doc.id] }).expect(404);
    await bob.post('/api/reports').send({ documentIds: [doc.id] }).expect(404);
    await bob.post('/api/compare').send({ left: { documentId: doc.id }, right: { documentId: doc.id } }).expect(404);
    expect((await bob.get('/api/documents').expect(200)).body.documents).toHaveLength(0);
    expect((await bob.get('/api/reports').expect(200)).body.reports).toHaveLength(0);
    expect((await bob.get('/api/overview').expect(200)).body.stats.documents).toBe(0);
    await expect(scopedSearcher(h.retriever, SESSION_B, [doc.id]).searcher('budget', 5)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const own = await scopedSearcher(h.retriever, SESSION_A, [doc.id]).searcher('budget total', 5);
    expect(own.length).toBeGreaterThan(0);
    expect(h.store.getDocument(SESSION_A, doc.id).userId).toBe(USER_A_ID);
    expect((await alice.get('/api/overview').expect(200)).body.stats).toMatchObject({ documents: 1, intelligenceDocuments: 1 });
  });
});

describe('database schema and migrations', () => {
  it('creates both tables with constraints and indexes, and rolls back cleanly', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    expect(migrate(db)).toEqual([1, 2]);
    expect(migrate(db)).toEqual([]);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(['documents', 'schema_migrations', 'sessions', 'users']);
    const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'documents' AND name LIKE 'idx_%'").all() as { name: string }[]).map((i) => i.name).sort();
    expect(indexes).toEqual(['idx_documents_infected_sha256', 'idx_documents_scan_status', 'idx_documents_user_sha256', 'idx_documents_user_workspace']);
    const now = new Date().toISOString();
    const insertUser = db.prepare('INSERT INTO users (id, email, created_at, updated_at, auth_provider, provider_user_id) VALUES (?, ?, ?, ?, ?, ?)');
    insertUser.run(USER_A_ID, 'a@b.co', now, now, 'google', 'sub-1');
    expect(() => insertUser.run(USER_B_ID, 'a@b.co', now, now, 'email', null)).toThrow(/UNIQUE/);
    expect(() => insertUser.run(USER_B_ID, 'Upper@B.co', now, now, 'email', null)).toThrow(/CHECK/);
    expect(() => insertUser.run(USER_B_ID, 'c@b.co', now, now, 'google', 'sub-1')).toThrow(/UNIQUE/);
    expect(() => insertUser.run(USER_B_ID, 'c@b.co', now, now, 'facebook', null)).toThrow(/CHECK/);
    const doc = (id: string, user: string | null, status: string, metadata = '{}') =>
      db
        .prepare(
          `INSERT INTO documents (id, user_id, workspace_id, source_type, original_filename, storage_key, file_extension, size_bytes, sha256, metadata, scan_status, processing_status, uploaded_at, updated_at)
           VALUES (?, ?, 'analyze', 'upload', 'a.pdf', ?, 'pdf', 10, ?, ?, ?, 'uploaded', ?, ?)`,
        )
        .run(id, user, `k-${id}`, 'a'.repeat(64), metadata, status, now, now);
    doc('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', USER_A_ID, 'clean');
    expect(() => doc('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', null, 'clean')).toThrow(/NOT NULL/);
    expect(() => doc('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', USER_B_ID, 'clean')).toThrow(/FOREIGN KEY/);
    expect(() => doc('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', USER_A_ID, 'probably_fine')).toThrow(/CHECK/);
    expect(() => doc('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5', USER_A_ID, 'clean', '{not json')).toThrow(/CHECK/);
    expect(() => db.prepare('DELETE FROM users WHERE id = ?').run(USER_A_ID)).toThrow(/FOREIGN KEY/);
    expect(rollback(db, 1)).toEqual([2]);
    expect(appliedVersions(db)).toEqual([1]);
    expect(rollback(db, 0)).toEqual([1]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'documents', 'sessions')").get() as { n: number }).n).toBe(0);
    expect(migrate(db)).toEqual([1, 2]);
    db.close();
  });

  it('backs the database up before a migration', async () => {
    const h = await createHarness(fullAnalysisLLM());
    try {
      const file = backupDatabase(h.platform.db, h.config.db.backupDir);
      const copy = new DatabaseSync(file);
      expect((copy.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n).toBe(2);
      copy.close();
    } finally {
      await h.cleanup();
    }
  });

  it('keeps document metadata consistent with the stored file', async () => {
    const h = await createHarness(fullAnalysisLLM());
    try {
      const doc = await h.ingest(SESSION_A, 'proposition.txt', proposalText(), 'analyze');
      const row = h.platform.security.documents.get(USER_A_ID, doc.id)!;
      expect(row.sha256).toBe(doc.sha256);
      expect(row.size_bytes).toBe(doc.size);
      expect(row.page_count).toBe(doc.pageCount);
      expect(JSON.parse(row.metadata)).toMatchObject({ encoding: 'utf-8' });
      expect(h.platform.security.documents.get(USER_B_ID, doc.id)).toBeNull();
    } finally {
      await h.cleanup();
    }
  });
});
