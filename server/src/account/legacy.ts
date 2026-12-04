import { AppError } from '../errors.js';
import type { IngestDeps, Owner } from '../ingest/service.js';
import { isSessionId } from '../util/ids.js';
import { logger } from '../util/logger.js';

export const LEGACY_COOKIE = 'da_sid';

export function legacySummary(deps: IngestDeps, legacySid: unknown): { available: boolean; documents: number; reports: number } {
  if (!isSessionId(legacySid) || !deps.store.hasSession(legacySid)) return { available: false, documents: 0, reports: 0 };
  return { available: true, documents: deps.store.listDocuments(legacySid).length, reports: deps.store.listReports(legacySid).length };
}

export async function claimLegacySession(deps: IngestDeps, owner: Owner, legacySid: unknown): Promise<{ documents: number; reports: number }> {
  if (!isSessionId(legacySid) || !deps.store.hasSession(legacySid)) throw new AppError('NOT_FOUND', 'Aucune donnée d’une ancienne session anonyme n’est associée à ce navigateur.');
  if (legacySid === owner.partition) throw new AppError('CONFLICT', 'Ces données sont déjà rattachées à votre compte.');
  const reports = deps.store.listReports(legacySid).length;
  const moved = await deps.store.reassignSession(legacySid, owner.partition);
  for (const doc of moved) {
    doc.userId = owner.userId;
    deps.security.documents.insert({
      id: doc.id,
      user_id: owner.userId,
      workspace_id: doc.workspace,
      source_type: 'upload',
      original_filename: doc.filename.slice(0, 255) || 'document',
      storage_key: `store/${owner.partition}/${doc.id}`,
      file_extension: doc.ext,
      mime_declared: null,
      mime_detected: doc.mime,
      size_bytes: doc.size,
      sha256: doc.sha256,
      page_count: doc.pageCount ?? null,
      word_count: doc.metadata.wordCount ?? null,
      char_count: doc.metadata.charCount ?? null,
      metadata: JSON.stringify({ legacy: true }),
      scan_status: 'pending_scan',
      processing_status: 'ready',
      processing_error: 'Document importé avant l’analyse antivirus : il reste bloqué jusqu’à sa vérification.',
    });
  }
  logger.info('account.legacy_claimed', { userId: owner.userId, documents: moved.length, reports });
  return { documents: moved.length, reports };
}
