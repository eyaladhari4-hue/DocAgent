import { createHash } from 'node:crypto';

export function partitionOf(userId: string): string {
  return createHash('sha256').update(`docuhero:partition:${userId}`).digest('hex').slice(0, 48);
}
