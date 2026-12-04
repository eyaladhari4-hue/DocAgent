import { Algorithm, hash, verify } from '@node-rs/argon2';
import { AppError } from '../errors.js';

const OPTIONS = { algorithm: Algorithm.Argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

const COMMON = new Set(['password', 'motdepasse', '123456789', '1234567890', 'azertyuiop', 'qwertyuiop', '0123456789', 'iloveyou12', 'password123', 'docuhero123', 'administrateur', 'abcdefghij']);

export function passwordProblems(password: string, email = ''): string[] {
  const problems: string[] = [];
  if (password.length < 10) problems.push('au moins 10 caractères');
  if (password.length > 128) problems.push('128 caractères au maximum');
  if (!/[a-zà-ÿ]/i.test(password) || !/[^a-zà-ÿ]/i.test(password)) problems.push('au moins une lettre et un chiffre ou symbole');
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) problems.push('un mot de passe moins courant');
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && lower.includes(local)) problems.push('ne pas contenir votre adresse e-mail');
  return problems;
}

export function assertStrongPassword(password: string, email = ''): void {
  const problems = passwordProblems(password, email);
  if (problems.length > 0) throw new AppError('BAD_REQUEST', `Mot de passe trop faible : ${problems.join(', ')}.`, { problems });
}

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}

let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  dummy ??= hash('docuhero-timing-equalizer', OPTIONS);
  return dummy;
}
