import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { readOutbox } from '../auth/mailer.js';
import { partitionOf } from '../auth/partition.js';
import { OAUTH_BINDING_COOKIE, OAUTH_PROVIDERS, type OAuthProvider, type OAuthService } from '../auth/oauth.js';
import type { AuthService } from '../auth/service.js';
import { SESSION_COOKIE } from '../auth/sessions.js';
import type { AppConfig } from '../config.js';
import { toPublicUser, type UserRow } from '../db/users.js';
import { AppError, toAppError } from '../errors.js';
import type { Owner } from '../ingest/service.js';
import { logger } from '../util/logger.js';

declare module 'express-serve-static-core' {
  interface Request {
    user?: UserRow;
    owner: Owner;
  }
}

const asyncRoute =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError('BAD_REQUEST', 'Requête invalide.', result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return result.data;
}

const Email = z.string().min(3).max(254);
const Password = z.string().min(1).max(256);

export interface AuthHttpDeps {
  config: AppConfig;
  auth: AuthService;
  oauth: OAuthService;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopbackRequest(req: Request): boolean {
  const forwarded = (req.get('x-forwarded-for') ?? '').split(',').map((part) => part.trim()).filter(Boolean);
  return LOOPBACK.has(req.socket.remoteAddress ?? '') && forwarded.every((ip) => LOOPBACK.has(ip));
}

export function sameOriginGuard(config: AppConfig) {
  const allowed = new Set([new URL(config.auth.baseUrl).origin]);
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const origin = req.get('origin');
    if (!origin) return next();
    const host = req.get('host');
    let ok = allowed.has(origin) || (host !== undefined && (origin === `http://${host}` || origin === `https://${host}`));
    if (!ok && !config.production) {
      try {
        ok = ['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
      } catch {
        ok = false;
      }
    }
    if (!ok) return next(new AppError('FORBIDDEN', 'Origine de la requête refusée.'));
    next();
  };
}

export function requireAuth(auth: AuthService) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = auth.currentUser(req.cookies?.[SESSION_COOKIE]);
    if (!user) return next(new AppError('UNAUTHENTICATED', 'Session absente ou expirée : reconnectez-vous.'));
    req.user = user;
    req.owner = { userId: user.id, partition: partitionOf(user.id) };
    req.sessionId = req.owner.partition;
    next();
  };
}

export function createAuthRouter({ config, auth, oauth }: AuthHttpDeps): express.Router {
  const devOutbox = !config.production && config.email?.transport === 'outbox' && auth.emailTransport === 'outbox' ? config.email.dir : null;
  const router = express.Router();
  const limiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.auth.loginAttemptsPer15Min,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError('RATE_LIMITED', 'Trop de tentatives : patientez quelques minutes avant de réessayer.')),
  });
  const cookieBase = { httpOnly: true, secure: config.auth.cookieSecure, path: '/' } as const;
  const setSession = (res: Response, session: { token: string; expiresAt: Date }) => res.cookie(SESSION_COOKIE, session.token, { ...cookieBase, sameSite: 'strict', expires: session.expiresAt });
  const clearSession = (res: Response) => res.clearCookie(SESSION_COOKIE, { ...cookieBase, sameSite: 'strict' });
  const authed = requireAuth(auth);

  router.get('/config', (_req, res) => {
    res.json({ providers: oauth.providers(), email: auth.emailEnabled, emailTransport: auth.emailTransport, devMailbox: devOutbox !== null, verificationRequired: auth.verificationRequired, passwordPolicy: { minLength: 10 } });
  });

  router.get('/me', (req, res) => {
    const user = auth.currentUser(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new AppError('UNAUTHENTICATED', 'Aucune session active.');
    res.json({ user: toPublicUser(user) });
  });

  router.post(
    '/register',
    limiter,
    asyncRoute(async (req, res) => {
      const body = parse(z.object({ email: Email, password: Password, displayName: z.string().max(80).optional() }), req.body);
      const outcome = await auth.register(body);
      if (outcome.kind === 'session') {
        setSession(res, outcome);
        res.status(201).json({ status: 'signed_in', user: toPublicUser(outcome.user) });
        return;
      }
      res.status(202).json({ status: 'check_email', message: 'Si cette adresse peut être utilisée, un e-mail de confirmation vient d’être envoyé. Ouvrez le lien qu’il contient pour activer votre compte.' });
    }),
  );

  router.post(
    '/login',
    limiter,
    asyncRoute(async (req, res) => {
      const body = parse(z.object({ email: Email, password: Password }), req.body);
      auth.logout(req.cookies?.[SESSION_COOKIE]);
      const { user, ...session } = await auth.login(body);
      setSession(res, session);
      res.json({ user: toPublicUser(user) });
    }),
  );

  router.post('/logout', (req, res) => {
    auth.logout(req.cookies?.[SESSION_COOKIE]);
    clearSession(res);
    res.status(204).end();
  });

  router.patch('/me', authed, (req, res) => {
    const body = parse(z.object({ displayName: z.string().max(80).optional(), avatarUrl: z.string().max(500).nullable().optional() }), req.body);
    res.json({ user: toPublicUser(auth.updateProfile(req.owner.userId, body)) });
  });

  router.post(
    '/password/forgot',
    limiter,
    asyncRoute(async (req, res) => {
      const body = parse(z.object({ email: Email }), req.body);
      await auth.requestPasswordReset(body.email);
      res.status(202).json({ message: 'Si un compte correspond à cette adresse, un lien de réinitialisation vient d’être envoyé.' });
    }),
  );

  router.post(
    '/password/reset',
    limiter,
    asyncRoute(async (req, res) => {
      const body = parse(z.object({ token: z.string().min(10).max(1000), password: Password }), req.body);
      await auth.resetPassword(body.token, body.password);
      clearSession(res);
      res.json({ message: 'Mot de passe modifié. Toutes vos sessions ont été fermées : connectez-vous avec le nouveau mot de passe.' });
    }),
  );

  router.post('/email/verify', limiter, (req, res) => {
    const body = parse(z.object({ token: z.string().min(10).max(1000) }), req.body);
    res.json({ user: toPublicUser(auth.verifyEmail(body.token)) });
  });

  router.post(
    '/email/resend',
    limiter,
    authed,
    asyncRoute(async (req, res) => {
      await auth.sendVerification(req.user as UserRow);
      res.status(202).json({ message: 'Un nouveau lien de vérification vient d’être envoyé.' });
    }),
  );

  router.post(
    '/email/resend-public',
    limiter,
    asyncRoute(async (req, res) => {
      const body = parse(z.object({ email: Email }), req.body);
      await auth.resendVerificationFor(body.email);
      res.status(202).json({ message: 'Si un compte non vérifié correspond à cette adresse, un nouveau lien de vérification vient d’être envoyé.' });
    }),
  );

  router.get('/dev/outbox', (req, res) => {
    if (!devOutbox || !isLoopbackRequest(req)) throw new AppError('NOT_FOUND', 'Ressource introuvable.');
    res.set('Cache-Control', 'no-store');
    res.json({ transport: 'outbox', directory: devOutbox, messages: readOutbox(devOutbox) });
  });

  const providerOf = (req: Request): OAuthProvider => {
    const provider = String(req.params.provider ?? '') as OAuthProvider;
    if (!OAUTH_PROVIDERS.includes(provider)) throw new AppError('NOT_FOUND', 'Fournisseur inconnu.');
    return provider;
  };

  router.get('/oauth/:provider/start', limiter, (req, res) => {
    const { url, binding } = oauth.start(providerOf(req), req.query.next);
    res.cookie(OAUTH_BINDING_COOKIE, binding, { ...cookieBase, sameSite: 'lax', maxAge: 10 * 60_000 });
    res.redirect(302, url);
  });

  router.get(
    '/oauth/:provider/callback',
    asyncRoute(async (req, res) => {
      const provider = providerOf(req);
      res.clearCookie(OAUTH_BINDING_COOKIE, { ...cookieBase, sameSite: 'lax' });
      try {
        const { identity, next } = await oauth.finish(provider, req.query, req.cookies?.[OAUTH_BINDING_COOKIE]);
        const user = auth.resolveOAuth(identity);
        auth.logout(req.cookies?.[SESSION_COOKIE]);
        setSession(res, auth.issueSession(user));
        logger.info('auth.login', { userId: user.id, method: provider });
        res.redirect(302, `/#/oauth?statut=ok&suite=${encodeURIComponent(next)}`);
      } catch (error) {
        const e = toAppError(error, 'FORBIDDEN');
        logger.warn('auth.oauth_failed', { provider, code: e.code });
        res.redirect(302, `/#/oauth?statut=erreur&message=${encodeURIComponent(e.message.slice(0, 200))}`);
      }
    }),
  );

  return router;
}
