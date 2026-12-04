import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config.js';
import { AppError, errorMessage } from '../errors.js';
import { isEmail, normalizeEmail, UserRepository, type UserRow } from '../db/users.js';
import { logger } from '../util/logger.js';
import type { EmailTransport, Mail, Mailer } from './mailer.js';
import type { OAuthIdentity } from './oauth.js';
import { assertStrongPassword, dummyHash, hashPassword, verifyPassword } from './passwords.js';
import { SessionStore } from './sessions.js';
import { readToken, signToken, tokenMatches } from './tokens.js';

export const INVALID_CREDENTIALS = 'E-mail ou mot de passe incorrect.';

export type RegisterOutcome = { kind: 'session'; user: UserRow; token: string; expiresAt: Date } | { kind: 'check_email' };

export class AuthService {
  readonly users: UserRepository;
  readonly sessions: SessionStore;

  constructor(
    db: DatabaseSync,
    private readonly config: Pick<AppConfig, 'auth'>,
    private readonly mailer: Mailer | null,
  ) {
    this.users = new UserRepository(db);
    this.sessions = new SessionStore(db, config.auth.sessionTtlHours);
  }

  get emailEnabled(): boolean {
    return this.mailer !== null;
  }

  get verificationRequired(): boolean {
    return this.mailer !== null;
  }

  get emailTransport(): EmailTransport | null {
    return this.mailer ? (this.mailer.kind ?? 'smtp') : null;
  }

  private link(path: string, token: string): string {
    return `${this.config.auth.baseUrl}/#/${path}?token=${encodeURIComponent(token)}`;
  }

  private async mail(to: string, subject: string, text: string, action?: Mail['action']): Promise<void> {
    if (!this.mailer) throw new AppError('EMAIL_DISABLED', 'L’envoi d’e-mails n’est pas configuré sur ce serveur.');
    await this.mailer.send({ to, subject, text, ...(action ? { action } : {}) });
  }

  issueSession(user: UserRow): { token: string; expiresAt: Date } {
    this.users.update(user.id, { last_login_at: new Date().toISOString() });
    return this.sessions.create(user.id);
  }

  currentUser(token: string | undefined): UserRow | null {
    const userId = this.sessions.resolve(token);
    if (!userId) return null;
    const user = this.users.findById(userId);
    if (!user || user.status !== 'active') {
      this.sessions.revoke(token);
      return null;
    }
    return user;
  }

  async register(input: { email: string; password: string; displayName?: string }): Promise<RegisterOutcome> {
    const email = normalizeEmail(input.email);
    if (!isEmail(email)) throw new AppError('BAD_REQUEST', 'Adresse e-mail invalide.');
    assertStrongPassword(input.password, email);
    const existing = this.users.findByEmail(email);
    if (existing) {
      if (!this.verificationRequired) {
        await dummyHash();
        throw new AppError('CONFLICT', 'Impossible de créer un compte avec cette adresse. Connectez-vous ou réinitialisez votre mot de passe.');
      }
      const knowsPassword = existing.password_hash ? await verifyPassword(existing.password_hash, input.password) : (await dummyHash(), false);
      if (existing.status === 'active') {
        const send = existing.email_verified !== 1 && knowsPassword ? this.sendVerification(existing) : this.sendAccountNotice(existing);
        await send.catch((error) => logger.warn('auth.notice_failed', { error: errorMessage(error) }));
      }
      return { kind: 'check_email' };
    }
    const user = this.users.create({ email, passwordHash: await hashPassword(input.password), displayName: (input.displayName ?? '').trim().slice(0, 80) || email.split('@')[0], authProvider: 'email' });
    logger.info('auth.registered', { userId: user.id });
    if (this.verificationRequired) {
      await this.sendVerification(user);
      return { kind: 'check_email' };
    }
    const session = this.issueSession(user);
    return { kind: 'session', user: this.users.findById(user.id) as UserRow, ...session };
  }

  async login(input: { email: string; password: string }): Promise<{ user: UserRow; token: string; expiresAt: Date }> {
    const user = isEmail(normalizeEmail(input.email)) ? this.users.findByEmail(input.email) : null;
    if (!user || !user.password_hash) {
      await verifyPassword(await dummyHash(), input.password);
      throw new AppError('UNAUTHENTICATED', INVALID_CREDENTIALS);
    }
    const ok = await verifyPassword(user.password_hash, input.password);
    if (!ok || user.status !== 'active') throw new AppError('UNAUTHENTICATED', INVALID_CREDENTIALS);
    if (this.verificationRequired && user.email_verified !== 1) throw new AppError('EMAIL_NOT_VERIFIED', 'Adresse e-mail non vérifiée : ouvrez le lien reçu par e-mail ou demandez-en un nouveau.');
    const session = this.issueSession(user);
    logger.info('auth.login', { userId: user.id, method: 'password' });
    return { user: this.users.findById(user.id) as UserRow, ...session };
  }

  logout(token: string | undefined): void {
    this.sessions.revoke(token);
  }

  updateProfile(userId: string, input: { displayName?: string; avatarUrl?: string | null }): UserRow {
    const fields: Partial<UserRow> = {};
    if (input.displayName !== undefined) {
      const name = input.displayName.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (!name || name.length > 80) throw new AppError('BAD_REQUEST', 'Le nom affiché doit contenir entre 1 et 80 caractères.');
      fields.display_name = name;
    }
    if (input.avatarUrl !== undefined) {
      const url = input.avatarUrl?.trim() ?? '';
      if (url && (!/^https:\/\/[^\s"'<>]+$/i.test(url) || url.length > 500)) throw new AppError('BAD_REQUEST', 'L’adresse de l’avatar doit être une URL https valide.');
      fields.avatar_url = url || null;
    }
    return this.users.update(userId, fields);
  }

  async sendVerification(user: UserRow): Promise<void> {
    if (user.email_verified === 1) return;
    const url = this.link('verification', signToken(this.config.auth.secret, 'verify_email', user));
    await this.mail(user.email, 'DocuHero — vérifiez votre adresse e-mail', `Bienvenue sur DocuHero.\nConfirmez votre adresse en ouvrant ce lien (valable 48 h) :\n${url}\n\nSi vous n’êtes pas à l’origine de cette inscription, ignorez ce message.`, { label: 'Vérifier mon adresse', url });
  }

  private async sendAccountNotice(user: UserRow): Promise<void> {
    const url = this.link('reinitialisation', signToken(this.config.auth.secret, 'reset_password', user));
    if (user.email_verified !== 1) {
      await this.mail(
        user.email,
        'DocuHero — activez votre compte',
        `Une inscription a été demandée avec votre adresse. Un compte DocuHero en attente de vérification existe déjà pour celle-ci.\nPour l’activer, choisissez votre mot de passe avec ce lien (valable 1 h, utilisable une seule fois) : votre adresse sera vérifiée en même temps.\n${url}\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce message.`,
        { label: 'Activer mon compte', url },
      );
      return;
    }
    await this.mail(
      user.email,
      'DocuHero — vous avez déjà un compte',
      `Une inscription a été demandée avec votre adresse, qui possède déjà un compte DocuHero.\nConnectez-vous ici : ${this.config.auth.baseUrl}/#/connexion\nSi vous avez oublié votre mot de passe, choisissez-en un nouveau avec ce lien (valable 1 h, utilisable une seule fois) :\n${url}\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce message : rien n’a changé sur votre compte.`,
      { label: 'Choisir un nouveau mot de passe', url },
    );
  }

  async resendVerificationFor(email: string): Promise<void> {
    if (!this.mailer) throw new AppError('EMAIL_DISABLED', 'L’envoi d’e-mails n’est pas configuré sur ce serveur.');
    const user = isEmail(normalizeEmail(email)) ? this.users.findByEmail(email) : null;
    if (!user || user.status !== 'active' || user.email_verified === 1 || !user.password_hash) {
      await dummyHash();
      return;
    }
    await this.sendVerification(user).catch((error) => logger.warn('auth.verification_mail_failed', { error: errorMessage(error) }));
  }

  async requestPasswordReset(email: string): Promise<void> {
    if (!this.mailer) throw new AppError('EMAIL_DISABLED', 'La réinitialisation par e-mail n’est pas disponible : aucun service d’e-mail n’est configuré.');
    const user = isEmail(normalizeEmail(email)) ? this.users.findByEmail(email) : null;
    if (!user || user.status !== 'active') {
      await dummyHash();
      return;
    }
    const url = this.link('reinitialisation', signToken(this.config.auth.secret, 'reset_password', user));
    await this.mail(user.email, 'DocuHero — réinitialisation du mot de passe', `Une réinitialisation de mot de passe a été demandée.\nOuvrez ce lien (valable 1 h, utilisable une seule fois) :\n${url}\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce message : votre mot de passe reste inchangé.`, { label: 'Choisir un nouveau mot de passe', url }).catch(
      (error) => logger.warn('auth.reset_mail_failed', { error: errorMessage(error) }),
    );
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const data = readToken(this.config.auth.secret, 'reset_password', token);
    const user = data ? this.users.findById(data.userId) : null;
    if (!data || !user || !tokenMatches('reset_password', user, data) || user.status !== 'active') throw new AppError('BAD_REQUEST', 'Lien de réinitialisation invalide, expiré ou déjà utilisé.');
    assertStrongPassword(password, user.email);
    this.users.update(user.id, { password_hash: await hashPassword(password), email_verified: 1 });
    this.sessions.revokeAll(user.id);
    logger.info('auth.password_reset', { userId: user.id });
  }

  verifyEmail(token: string): UserRow {
    const data = readToken(this.config.auth.secret, 'verify_email', token);
    const user = data ? this.users.findById(data.userId) : null;
    if (user && user.email_verified === 1) return user;
    if (!data || !user || !tokenMatches('verify_email', user, data)) throw new AppError('BAD_REQUEST', 'Lien de vérification invalide ou expiré.');
    logger.info('auth.email_verified', { userId: user.id });
    return this.users.update(user.id, { email_verified: 1 });
  }

  resolveOAuth(identity: OAuthIdentity): UserRow {
    const known = this.users.findByProvider(identity.provider, identity.providerUserId);
    if (known) {
      if (known.status !== 'active') throw new AppError('FORBIDDEN', 'Ce compte est désactivé.');
      return known;
    }
    if (!identity.email) throw new AppError('FORBIDDEN', 'Le fournisseur n’a pas communiqué d’adresse e-mail vérifiée : connexion impossible.');
    const existing = this.users.findByEmail(identity.email);
    if (existing) {
      if (!identity.emailVerified) throw new AppError('FORBIDDEN', 'Impossible d’associer automatiquement ce compte : l’adresse e-mail n’est pas certifiée par le fournisseur.');
      if (existing.provider_user_id && existing.auth_provider !== identity.provider) throw new AppError('FORBIDDEN', 'Ce compte est déjà associé à un autre fournisseur de connexion.');
      if (existing.status !== 'active') throw new AppError('FORBIDDEN', 'Ce compte est désactivé.');
      const takeover = existing.email_verified !== 1;
      if (takeover) this.sessions.revokeAll(existing.id);
      logger.info('auth.oauth_linked', { userId: existing.id, provider: identity.provider, passwordCleared: takeover });
      return this.users.update(existing.id, {
        auth_provider: identity.provider,
        provider_user_id: identity.providerUserId,
        email_verified: 1,
        ...(takeover ? { password_hash: null } : {}),
        ...(!existing.avatar_url && identity.avatarUrl ? { avatar_url: identity.avatarUrl } : {}),
      });
    }
    const user = this.users.create({
      email: identity.email,
      emailVerified: identity.emailVerified,
      displayName: identity.displayName || identity.email.split('@')[0],
      avatarUrl: identity.avatarUrl,
      authProvider: identity.provider,
      providerUserId: identity.providerUserId,
    });
    logger.info('auth.registered', { userId: user.id, provider: identity.provider });
    return user;
  }
}
