import { randomBytes, randomUUID } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_RE = /^[0-9a-f]{48}$/;
const SHORT_ID_RE = /^[a-z]{1,4}_[0-9a-z]{4,40}$/;

export const newId = (): string => randomUUID();
export const newSessionId = (): string => randomBytes(24).toString('hex');
export const shortId = (prefix: string): string => `${prefix}_${randomBytes(6).toString('hex')}`;

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID_RE.test(value);
export const isSessionId = (value: unknown): value is string => typeof value === 'string' && SESSION_RE.test(value);
export const isShortId = (value: unknown): value is string => typeof value === 'string' && SHORT_ID_RE.test(value);
