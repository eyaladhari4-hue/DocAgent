import type { DatabaseSync } from 'node:sqlite';
import { partitionOf } from '../auth/partition.js';
import { transaction } from '../db/database.js';
import type { Quarantine } from '../security/quarantine.js';
import type { Store } from '../store/store.js';
import { logger } from '../util/logger.js';

export async function deleteUserCompletely(db: DatabaseSync, store: Store, quarantine: Quarantine, userId: string): Promise<{ documents: number }> {
  const rows = db.prepare('SELECT id, storage_key FROM documents WHERE user_id = ?').all(userId) as { id: string; storage_key: string }[];
  for (const row of rows) if (row.storage_key.startsWith('quarantine/')) await quarantine.remove(row.storage_key.slice('quarantine/'.length));
  await store.purgeSession(partitionOf(userId));
  transaction(db, () => {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM documents WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  });
  logger.info('account.deleted', { userId, documents: rows.length });
  return { documents: rows.length };
}
