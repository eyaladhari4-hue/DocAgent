export type AuthRoute = 'connexion' | 'inscription' | 'mot-de-passe-oublie' | 'reinitialisation' | 'verification' | 'oauth' | 'profil' | 'boite-mail-dev';

export const AUTH_ROUTES: AuthRoute[] = ['connexion', 'inscription', 'mot-de-passe-oublie', 'reinitialisation', 'verification', 'oauth', 'profil', 'boite-mail-dev'];

export const PUBLIC_AUTH_ROUTES: AuthRoute[] = ['connexion', 'inscription', 'mot-de-passe-oublie', 'reinitialisation', 'verification', 'oauth', 'boite-mail-dev'];

export function authRouteFromHash(hash: string): AuthRoute | null {
  const path = hash.replace(/^#\/?/, '').split('?')[0];
  return (AUTH_ROUTES as string[]).includes(path) ? (path as AuthRoute) : null;
}

export function hashParams(hash: string): URLSearchParams {
  const q = hash.indexOf('?');
  return new URLSearchParams(q >= 0 ? hash.slice(q + 1) : '');
}

export function safeInternalHash(raw: string | null): string {
  return raw && /^#\/[a-z0-9-]{1,40}$/.test(raw) ? raw : '#/accueil';
}

const COMMON = new Set(['password', 'motdepasse', '123456789', '1234567890', 'azertyuiop', 'qwertyuiop', '0123456789', 'iloveyou12', 'password123', 'docuhero123', 'administrateur', 'abcdefghij']);

export interface PasswordCriterion {
  id: string;
  label: string;
  met: boolean;
}

export function passwordCriteria(password: string, email = ''): PasswordCriterion[] {
  const lower = password.toLowerCase();
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  return [
    { id: 'length', label: 'Au moins 10 caractères', met: password.length >= 10 && password.length <= 128 },
    { id: 'mix', label: 'Des lettres et au moins un chiffre ou un symbole', met: /[a-zà-ÿ]/i.test(password) && /[^a-zà-ÿ]/i.test(password) },
    { id: 'common', label: 'Pas un mot de passe courant', met: password.length > 0 && !COMMON.has(lower) },
    { id: 'email', label: 'Ne contient pas votre adresse e-mail', met: password.length > 0 && !(local.length >= 4 && lower.includes(local)) },
  ];
}

export function passwordStrength(password: string, email = ''): { score: 0 | 1 | 2 | 3 | 4; label: string; acceptable: boolean } {
  const criteria = passwordCriteria(password, email);
  const acceptable = criteria.every((c) => c.met);
  if (!password) return { score: 0, label: 'Aucun mot de passe', acceptable: false };
  if (!acceptable) return { score: 1, label: 'Trop faible', acceptable };
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(password)).length;
  if (password.length >= 16 && variety >= 3) return { score: 4, label: 'Très robuste', acceptable };
  if (password.length >= 12 && variety >= 3) return { score: 3, label: 'Robuste', acceptable };
  return { score: 2, label: 'Correct', acceptable };
}
