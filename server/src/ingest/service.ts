import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { AppConfig } from '../config.js';
import { toSecurity, type DocumentRepository, type DocumentRow } from '../db/documents.js';
import type { Retriever } from '../rag/retriever.js';
import { inspectText, MACRO_EXT, preflight } from '../security/formatChecks.js';
import type { Quarantine } from '../security/quarantine.js';
import type { ScanVerdict, SecurityScanner } from '../security/scanner.js';
import type { Store } from '../store/store.js';
import { AppError, errorMessage } from '../errors.js';
import type { Block, DocumentLayout, DocumentRecord, Workspace } from '../types.js';
import { newId } from '../util/ids.js';
import { logger } from '../util/logger.js';
import { detectLanguage, wordCount } from '../util/text.js';
import { extractDocument } from './extract.js';
import { ACCEPTED_EXTENSIONS, sanitizeFilename, validateUpload, type ValidatedFile } from './validate.js';

export interface SecurityDeps {
  documents: DocumentRepository;
  scanner: SecurityScanner;
  quarantine: Quarantine;
}

export interface IngestDeps {
  config: AppConfig;
  store: Store;
  retriever: Retriever;
  security: SecurityDeps;
}

export interface Owner {
  userId: string;
  partition: string;
}

const BLOCK_MESSAGE: Record<ScanVerdict['status'], (row: DocumentRow) => string> = {
  infected: (row) => `Fichier bloqué : menace détectée${row.scan_threat_name ? ` (${row.scan_threat_name})` : ''}. Il ne sera ni ouvert, ni traité, ni téléchargeable.`,
  suspicious: (row) => `Fichier bloqué : ${row.processing_error ?? 'contenu actif ou anormal détecté'}`,
  scan_failed: () => 'Analyse de sécurité impossible pour le moment : le fichier reste bloqué. Réessayez l’analyse dans un instant.',
  pending_scan: () => 'Analyse de sécurité en attente : aucun moteur antivirus n’est disponible sur le serveur. Le fichier reste bloqué tant qu’il n’a pas été analysé.',
  clean: () => '',
};

function blockedError(row: DocumentRow): AppError {
  return new AppError('FILE_BLOCKED', BLOCK_MESSAGE[row.scan_status as ScanVerdict['status']]?.(row) ?? 'Fichier bloqué.', { document: toSecurity(row) });
}

const EXTENSION_OF = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

const TITLE_MAX = 120;

export function detectLayout(blocks: Block[], headingCount: number, pasted: boolean): DocumentLayout {
  if (blocks.length === 0) return 'unstructured';
  const paragraphs = blocks.filter((b) => b.type === 'paragraph');
  const average = paragraphs.reduce((n, b) => n + b.text.length, 0) / Math.max(1, paragraphs.length);
  const fragments = paragraphs.filter((b) => b.text.length < 60 && !/[.!?:;»"]$/.test(b.text.trim())).length;
  if (headingCount >= 2) return 'structured';
  if (blocks.length <= 2 || average > 1500 || fragments / blocks.length > 0.4) return 'unstructured';
  return pasted && headingCount === 0 ? 'unstructured' : 'structured';
}

export async function ingestText(deps: IngestDeps, owner: Owner, workspace: Workspace, title: string, text: string, format: 'txt' | 'md'): Promise<DocumentRecord> {
  const cleanTitle = title.trim().slice(0, TITLE_MAX) || `Texte collé ${new Date().toLocaleString('fr-FR')}`;
  const name = `${cleanTitle.replace(/[\\/:*?"<>|]+/g, '_')}.${format}`;
  return ingestUpload(deps, owner, workspace, name, Buffer.from(text, 'utf8'), { pasted: true });
}

export async function copyDocument(deps: IngestDeps, owner: Owner, documentId: string, workspace: Workspace): Promise<DocumentRecord> {
  const source = deps.store.getDocument(owner.partition, documentId);
  if (source.workspace === workspace) throw new AppError('BAD_REQUEST', 'Ce document appartient déjà à cet espace de travail.');
  const sourceRow = deps.security.documents.get(owner.userId, documentId);
  if (!sourceRow) throw new AppError('NOT_FOUND', 'Document introuvable.');
  const buffer = await deps.store.readOriginal(owner.partition, documentId);
  const doc: DocumentRecord = {
    ...structuredClone(source),
    id: newId(),
    workspace,
    copiedFrom: { documentId: source.id, workspace: source.workspace },
    uploadedAt: new Date().toISOString(),
    index: { status: 'pending' },
  };
  const { id: _id, uploaded_at: _u, updated_at: _up, deleted_at: _d, ...rest } = sourceRow;
  deps.security.documents.insert({ ...rest, id: doc.id, workspace_id: workspace, storage_key: `store/${owner.partition}/${doc.id}`, processing_status: 'processing' });
  await deps.store.addDocument(doc, buffer);
  deps.security.documents.update(doc.id, { processing_status: 'ready' });
  logger.info('document.copied', { documentId: doc.id, from: source.id, workspace, userId: owner.userId });
  void deps.retriever.ensureIndexed(doc).catch((error) => logger.warn('document.index_failed', { documentId: doc.id, error: errorMessage(error) }));
  return doc;
}

function alertOnBurst(deps: IngestDeps, owner: Owner, row: DocumentRow): void {
  if (row.scan_status !== 'infected' && row.scan_status !== 'suspicious') return;
  logger.warn('security.file_blocked', { documentId: row.id, userId: owner.userId, status: row.scan_status, threat: row.scan_threat_name });
  const recent = deps.security.documents.countInfectedSince(owner.userId, new Date(Date.now() - 3_600_000).toISOString());
  if (recent >= deps.config.security.infectedAlertThreshold) logger.error('security.infected_burst', { userId: owner.userId, lastHour: recent });
}

function recordRejected(deps: IngestDeps, owner: Owner, workspace: Workspace, filename: string, buffer: Buffer, sha256: string, status: 'infected' | 'suspicious', threat: string, reason: string, metadata: Record<string, unknown> = {}): never {
  const now = new Date().toISOString();
  const row = deps.security.documents.insert({
    id: newId(),
    user_id: owner.userId,
    workspace_id: workspace,
    source_type: 'upload',
    original_filename: filename,
    storage_key: `rejected/${newId()}`,
    file_extension: EXTENSION_OF(filename),
    mime_declared: null,
    mime_detected: null,
    size_bytes: buffer.length,
    sha256,
    metadata: JSON.stringify(metadata),
    scan_status: status,
    scan_engine: 'DocuHero format checks',
    scan_threat_name: threat,
    scanned_at: now,
    processing_status: 'failed',
    processing_error: reason,
  });
  alertOnBurst(deps, owner, row);
  throw blockedError(row);
}

async function processClean(deps: IngestDeps, owner: Owner, row: DocumentRow, file: ValidatedFile, pasted: boolean, quarantineKey: string | null, formatMetadata: Record<string, unknown>): Promise<DocumentRecord> {
  const started = Date.now();
  deps.security.documents.update(row.id, { processing_status: 'processing' });
  try {
    const extraction = await extractDocument(file.ext, file.buffer, {
      maxPages: deps.config.limits.maxPages,
      maxChars: deps.config.limits.maxChars,
      ocrMaxPages: deps.config.limits.ocrMaxPages,
      ocrLangs: deps.config.ocrLangs,
      cacheDir: join(deps.config.dataDir, 'cache'),
    });
    const allText = extraction.blocks.map((b) => b.text).join('\n');
    const doc: DocumentRecord = {
      id: row.id,
      sessionId: owner.partition,
      userId: owner.userId,
      workspace: row.workspace_id as Workspace,
      layout: detectLayout(extraction.blocks, extraction.headings.length, pasted),
      filename: file.filename,
      ext: file.ext,
      mime: file.mime,
      size: file.buffer.length,
      sha256: row.sha256,
      uploadedAt: new Date().toISOString(),
      pageCount: extraction.pageCount,
      headings: extraction.headings,
      blocks: extraction.blocks,
      metadata: {
        ...(extraction.title ? { title: extraction.title } : {}),
        ...(extraction.author ? { author: extraction.author } : {}),
        ocrUsed: extraction.ocrUsed,
        ocrPages: extraction.ocrPages,
        ...(extraction.ocrConfidence !== undefined ? { ocrConfidence: extraction.ocrConfidence } : {}),
        wordCount: wordCount(allText),
        charCount: allText.length,
        warnings: extraction.warnings,
      },
      index: { status: 'pending' },
    };
    await deps.store.addDocument(doc, file.buffer);
    deps.security.documents.update(row.id, {
      storage_key: `store/${owner.partition}/${doc.id}`,
      processing_status: 'ready',
      processing_error: null,
      page_count: extraction.pageCount,
      word_count: doc.metadata.wordCount,
      char_count: doc.metadata.charCount,
      language: allText.trim() ? detectLanguage(allText.slice(0, 4000)) : null,
      metadata: JSON.stringify({ ...formatMetadata, ...(extraction.title ? { title: extraction.title } : {}), ...(extraction.author ? { author: extraction.author } : {}), ocrUsed: extraction.ocrUsed, headings: extraction.headings.length }),
    });
    if (quarantineKey) await deps.security.quarantine.remove(quarantineKey);
    logger.info('document.ingested', { documentId: doc.id, userId: owner.userId, ext: doc.ext, blocks: doc.blocks.length, ms: Date.now() - started });
    void deps.retriever.ensureIndexed(doc).catch((error) => logger.warn('document.index_failed', { documentId: doc.id, error: errorMessage(error) }));
    return doc;
  } catch (error) {
    deps.security.documents.update(row.id, { processing_status: 'failed', processing_error: (error instanceof AppError ? error.code : 'EXTRACTION_FAILED').slice(0, 60) });
    if (quarantineKey) await deps.security.quarantine.remove(quarantineKey).catch(() => undefined);
    throw error;
  }
}

async function applyVerdict(deps: IngestDeps, owner: Owner, row: DocumentRow, verdict: ScanVerdict, quarantineKey: string | null): Promise<DocumentRow> {
  const updated = deps.security.documents.update(row.id, {
    scan_status: verdict.status,
    scan_engine: verdict.engine,
    scan_engine_version: verdict.engineVersion,
    signature_version: verdict.signatureVersion,
    scan_threat_name: verdict.threat,
    scanned_at: verdict.status === 'pending_scan' ? null : verdict.scannedAt,
    processing_status: verdict.status === 'clean' ? row.processing_status : verdict.status === 'infected' || verdict.status === 'suspicious' ? 'failed' : 'uploaded',
    processing_error: verdict.status === 'clean' ? null : verdict.reason,
  }) as DocumentRow;
  logger.info('security.scanned', { documentId: row.id, userId: owner.userId, status: verdict.status, threat: verdict.threat, engine: verdict.engine, ms: verdict.durationMs });
  if ((verdict.status === 'infected' || verdict.status === 'suspicious') && quarantineKey) await deps.security.quarantine.remove(quarantineKey);
  alertOnBurst(deps, owner, updated);
  return updated;
}

export async function ingestUpload(deps: IngestDeps, owner: Owner, workspace: Workspace, originalName: string, buffer: Buffer, options: { pasted?: boolean; declaredMime?: string } = {}): Promise<DocumentRecord> {
  const pasted = options.pasted === true;
  const filename = sanitizeFilename(originalName);
  if (MACRO_EXT.test(filename)) throw new AppError('UNSUPPORTED_FORMAT', 'Les documents Office avec macros (.docm, .xlsm…) sont interdits.');
  if (!ACCEPTED_EXTENSIONS.includes(`.${EXTENSION_OF(filename)}`)) {
    throw new AppError('UNSUPPORTED_FORMAT', `Format non pris en charge (« .${EXTENSION_OF(filename) || '?'} »). Formats acceptés : PDF, DOCX, TXT, MD, HTML, PNG, JPG.`);
  }
  if (buffer.length === 0) throw new AppError('EMPTY_DOCUMENT', `« ${filename} » est vide (0 octet).`);
  if (buffer.length > deps.config.limits.maxFileBytes) throw new AppError('FILE_TOO_LARGE', `« ${filename} » dépasse la taille maximale de ${Math.round(deps.config.limits.maxFileBytes / 1048576)} Mo.`);
  if (deps.security.documents.bytesUsed(owner.userId) + buffer.length > deps.config.security.userQuotaBytes) throw new AppError('QUOTA_EXCEEDED', 'Espace de stockage de votre compte épuisé : supprimez des documents avant d’en importer d’autres.');
  const sha256 = createHash('sha256').update(buffer).digest('hex');

  if (!pasted && buffer.length > 0) {
    const known = deps.security.documents.infectedThreat(sha256);
    if (known) recordRejected(deps, owner, workspace, filename, buffer, sha256, 'infected', known, 'Empreinte déjà identifiée comme malveillante.');
    const pre = preflight(filename, buffer);
    if (pre) recordRejected(deps, owner, workspace, filename, buffer, sha256, 'suspicious', pre.threat ?? 'DocuHero.Format', pre.reason ?? 'Fichier refusé.', pre.metadata);
  }

  const file = await validateUpload(originalName, buffer, deps.config.limits.maxFileBytes);
  const base = {
    id: newId(),
    user_id: owner.userId,
    workspace_id: workspace,
    original_filename: file.filename,
    file_extension: file.ext,
    mime_declared: options.declaredMime?.slice(0, 120) ?? null,
    mime_detected: file.mime,
    size_bytes: buffer.length,
    sha256,
  };

  if (pasted) {
    const check = inspectText(buffer, false);
    if (check.verdict !== 'ok') throw new AppError('INVALID_UPLOAD', check.reason ?? 'Texte refusé.');
    const row = deps.security.documents.insert({ ...base, source_type: 'pasted', storage_key: `pending/${base.id}`, scan_status: 'not_applicable', processing_status: 'uploaded', metadata: JSON.stringify(check.metadata) });
    return processClean(deps, owner, row, file, true, null, check.metadata);
  }

  const key = await deps.security.quarantine.put(buffer);
  let row = deps.security.documents.insert({ ...base, source_type: 'upload', storage_key: `quarantine/${key}`, scan_status: 'scanning', processing_status: 'uploaded' });
  let verdict: ScanVerdict;
  try {
    verdict = await deps.security.scanner.scan({ buffer, ext: file.ext, sha256 });
  } catch (error) {
    logger.error('security.scan_crashed', { documentId: row.id, error: errorMessage(error) });
    verdict = { status: 'scan_failed', threat: null, reason: 'Analyse antivirus impossible pour le moment.', engine: null, engineVersion: null, signatureVersion: null, scannedAt: new Date().toISOString(), metadata: {}, durationMs: 0 };
  }
  row = await applyVerdict(deps, owner, row, verdict, key);
  if (row.scan_status !== 'clean') throw blockedError(row);
  return processClean(deps, owner, row, file, false, key, verdict.metadata);
}

export async function rescanDocument(deps: IngestDeps, owner: Owner, documentId: string): Promise<{ row: DocumentRow; document: DocumentRecord | null }> {
  const row = deps.security.documents.get(owner.userId, documentId);
  if (!row) throw new AppError('NOT_FOUND', 'Document introuvable.');
  if (row.scan_status !== 'scan_failed' && row.scan_status !== 'pending_scan') throw new AppError('CONFLICT', 'Ce fichier n’est pas en attente d’analyse.');
  if (row.storage_key.startsWith('store/')) {
    const buffer = await deps.store.readOriginal(owner.partition, documentId);
    const verdict = await deps.security.scanner.scan({ buffer, ext: row.file_extension, sha256: row.sha256 });
    const updated = await applyVerdict(deps, owner, row, verdict, null);
    if (updated.scan_status === 'clean') {
      const ready = deps.security.documents.update(row.id, { processing_status: 'ready' }) as DocumentRow;
      const doc = deps.store.getDocument(owner.partition, documentId);
      void deps.retriever.ensureIndexed(doc).catch(() => undefined);
      return { row: ready, document: doc };
    }
    if (updated.scan_status === 'infected' || updated.scan_status === 'suspicious') {
      deps.retriever.remove(owner.partition, documentId);
      await deps.store.deleteDocument(owner.partition, documentId);
    }
    return { row: updated, document: null };
  }
  if (!row.storage_key.startsWith('quarantine/')) throw new AppError('CONFLICT', 'Aucun fichier à analyser.');
  const key = row.storage_key.slice('quarantine/'.length);
  const buffer = await deps.security.quarantine.read(key).catch(() => null);
  if (!buffer) {
    const gone = deps.security.documents.update(row.id, { scan_status: 'scan_failed', processing_status: 'failed', processing_error: 'Fichier purgé de la quarantaine : importez-le à nouveau.' }) as DocumentRow;
    return { row: gone, document: null };
  }
  deps.security.documents.update(row.id, { scan_status: 'scanning' });
  const verdict = await deps.security.scanner.scan({ buffer, ext: row.file_extension, sha256: row.sha256 });
  const updated = await applyVerdict(deps, owner, row, verdict, key);
  if (updated.scan_status !== 'clean') return { row: updated, document: null };
  const file = await validateUpload(row.original_filename, buffer, deps.config.limits.maxFileBytes);
  const document = await processClean(deps, owner, updated, file, false, key, verdict.metadata);
  return { row: deps.security.documents.byId(row.id) as DocumentRow, document };
}

export async function removeDocument(deps: IngestDeps, owner: Owner, documentId: string): Promise<void> {
  const row = deps.security.documents.get(owner.userId, documentId);
  if (!row) throw new AppError('NOT_FOUND', 'Document introuvable.');
  const stored = deps.store.listDocuments(owner.partition).some((d) => d.id === documentId);
  if (stored) {
    await deps.store.deleteDocument(owner.partition, documentId);
    deps.retriever.remove(owner.partition, documentId);
  }
  if (row.storage_key.startsWith('quarantine/')) await deps.security.quarantine.remove(row.storage_key.slice('quarantine/'.length));
  deps.security.documents.update(row.id, { deleted_at: new Date().toISOString() });
  logger.info('document.deleted', { documentId, userId: owner.userId });
}
