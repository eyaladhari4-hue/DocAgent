import type { DatabaseSync } from 'node:sqlite';
import type { SCAN_STATUSES, PROCESSING_STATUSES, WORKSPACE_IDS } from './migrations.js';

export type ScanStatus = (typeof SCAN_STATUSES)[number];
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];
export type WorkspaceId = (typeof WORKSPACE_IDS)[number];

export interface DocumentRow {
  id: string;
  user_id: string;
  workspace_id: WorkspaceId;
  source_type: 'upload' | 'pasted';
  original_filename: string;
  storage_key: string;
  file_extension: string;
  mime_declared: string | null;
  mime_detected: string | null;
  size_bytes: number;
  sha256: string;
  page_count: number | null;
  word_count: number | null;
  char_count: number | null;
  language: string | null;
  metadata: string;
  scan_status: ScanStatus;
  scan_engine: string | null;
  scan_engine_version: string | null;
  signature_version: string | null;
  scan_threat_name: string | null;
  scanned_at: string | null;
  processing_status: ProcessingStatus;
  processing_error: string | null;
  uploaded_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface DocumentSecurity {
  id: string;
  workspace: WorkspaceId;
  filename: string;
  sourceType: 'upload' | 'pasted';
  sizeBytes: number;
  sha256: string;
  mimeDetected: string | null;
  scanStatus: ScanStatus;
  scanEngine: string | null;
  scanEngineVersion: string | null;
  signatureVersion: string | null;
  threatName: string | null;
  scannedAt: string | null;
  processingStatus: ProcessingStatus;
  processingError: string | null;
  uploadedAt: string;
}

export const USABLE_SCAN = new Set<ScanStatus>(['clean', 'not_applicable']);
export const isUsable = (row: Pick<DocumentRow, 'scan_status' | 'processing_status' | 'deleted_at'>): boolean => USABLE_SCAN.has(row.scan_status) && row.processing_status === 'ready' && row.deleted_at === null;

export function toSecurity(row: DocumentRow): DocumentSecurity {
  return {
    id: row.id,
    workspace: row.workspace_id,
    filename: row.original_filename,
    sourceType: row.source_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    mimeDetected: row.mime_detected,
    scanStatus: row.scan_status,
    scanEngine: row.scan_engine,
    scanEngineVersion: row.scan_engine_version,
    signatureVersion: row.signature_version,
    threatName: row.scan_threat_name,
    scannedAt: row.scanned_at,
    processingStatus: row.processing_status,
    processingError: row.processing_error,
    uploadedAt: row.uploaded_at,
  };
}

const COLUMNS = [
  'workspace_id', 'original_filename', 'storage_key', 'file_extension', 'mime_declared', 'mime_detected', 'size_bytes', 'sha256', 'page_count', 'word_count', 'char_count',
  'language', 'metadata', 'scan_status', 'scan_engine', 'scan_engine_version', 'signature_version', 'scan_threat_name', 'scanned_at', 'processing_status', 'processing_error', 'deleted_at',
] as const;
type Column = (typeof COLUMNS)[number];

export type NewDocument = Omit<DocumentRow, 'uploaded_at' | 'updated_at' | 'deleted_at' | 'page_count' | 'word_count' | 'char_count' | 'language' | 'scan_engine' | 'scan_engine_version' | 'signature_version' | 'scan_threat_name' | 'scanned_at' | 'processing_error' | 'metadata'> &
  Partial<Pick<DocumentRow, 'page_count' | 'word_count' | 'char_count' | 'language' | 'scan_engine' | 'scan_engine_version' | 'signature_version' | 'scan_threat_name' | 'scanned_at' | 'processing_error' | 'metadata'>>;

export class DocumentRepository {
  constructor(private readonly db: DatabaseSync) {}

  insert(doc: NewDocument): DocumentRow {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO documents (id, user_id, workspace_id, source_type, original_filename, storage_key, file_extension, mime_declared, mime_detected, size_bytes, sha256,
          page_count, word_count, char_count, language, metadata, scan_status, scan_engine, scan_engine_version, signature_version, scan_threat_name, scanned_at,
          processing_status, processing_error, uploaded_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        doc.id, doc.user_id, doc.workspace_id, doc.source_type, doc.original_filename, doc.storage_key, doc.file_extension, doc.mime_declared, doc.mime_detected, doc.size_bytes, doc.sha256,
        doc.page_count ?? null, doc.word_count ?? null, doc.char_count ?? null, doc.language ?? null, doc.metadata ?? '{}', doc.scan_status, doc.scan_engine ?? null, doc.scan_engine_version ?? null,
        doc.signature_version ?? null, doc.scan_threat_name ?? null, doc.scanned_at ?? null, doc.processing_status, doc.processing_error ?? null, now, now,
      );
    return this.byId(doc.id) as DocumentRow;
  }

  byId(id: string): DocumentRow | null {
    return (this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as DocumentRow | undefined) ?? null;
  }

  get(userId: string, id: string): DocumentRow | null {
    return (this.db.prepare('SELECT * FROM documents WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId) as DocumentRow | undefined) ?? null;
  }

  update(id: string, fields: Partial<Pick<DocumentRow, Column>>): DocumentRow | null {
    const keys = (Object.keys(fields) as Column[]).filter((k) => COLUMNS.includes(k));
    if (keys.length > 0) {
      this.db.prepare(`UPDATE documents SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => fields[k] ?? null), new Date().toISOString(), id);
    }
    return this.byId(id);
  }

  listByUser(userId: string, workspace?: WorkspaceId): DocumentRow[] {
    return workspace
      ? (this.db.prepare('SELECT * FROM documents WHERE user_id = ? AND workspace_id = ? AND deleted_at IS NULL ORDER BY uploaded_at').all(userId, workspace) as unknown as DocumentRow[])
      : (this.db.prepare('SELECT * FROM documents WHERE user_id = ? AND deleted_at IS NULL ORDER BY uploaded_at').all(userId) as unknown as DocumentRow[]);
  }

  listBlocked(userId: string): DocumentRow[] {
    return this.db
      .prepare(`SELECT * FROM documents WHERE user_id = ? AND deleted_at IS NULL AND NOT (scan_status IN ('clean', 'not_applicable') AND processing_status = 'ready') ORDER BY uploaded_at DESC LIMIT 100`)
      .all(userId) as unknown as DocumentRow[];
  }

  listPendingScan(limit = 50): DocumentRow[] {
    return this.db.prepare(`SELECT * FROM documents WHERE deleted_at IS NULL AND scan_status IN ('pending_scan', 'scanning') ORDER BY uploaded_at LIMIT ?`).all(limit) as unknown as DocumentRow[];
  }

  infectedThreat(sha256: string): string | null {
    const row = this.db.prepare(`SELECT scan_threat_name FROM documents WHERE sha256 = ? AND scan_status = 'infected' LIMIT 1`).get(sha256) as { scan_threat_name: string | null } | undefined;
    return row ? (row.scan_threat_name ?? 'Menace connue') : null;
  }

  countInfectedSince(userId: string, sinceIso: string): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM documents WHERE user_id = ? AND scan_status IN ('infected', 'suspicious') AND uploaded_at >= ?`).get(userId, sinceIso) as { n: number }).n;
  }

  bytesUsed(userId: string): number {
    return (this.db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS n FROM documents WHERE user_id = ? AND deleted_at IS NULL').get(userId) as { n: number }).n;
  }

  stats(userId: string): { total: number; ready: number; analyze: number; intelligence: number; blocked: number; pending: number } {
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN scan_status IN ('clean', 'not_applicable') AND processing_status = 'ready' THEN 1 ELSE 0 END) AS ready,
           SUM(CASE WHEN workspace_id = 'analyze' AND scan_status IN ('clean', 'not_applicable') AND processing_status = 'ready' THEN 1 ELSE 0 END) AS analyze,
           SUM(CASE WHEN workspace_id = 'intelligence' AND scan_status IN ('clean', 'not_applicable') AND processing_status = 'ready' THEN 1 ELSE 0 END) AS intelligence,
           SUM(CASE WHEN scan_status IN ('infected', 'suspicious') THEN 1 ELSE 0 END) AS blocked,
           SUM(CASE WHEN scan_status IN ('pending_scan', 'scanning', 'scan_failed') THEN 1 ELSE 0 END) AS pending
         FROM documents WHERE user_id = ? AND deleted_at IS NULL`,
      )
      .get(userId) as Record<string, number | null>;
    return { total: row.total ?? 0, ready: row.ready ?? 0, analyze: row.analyze ?? 0, intelligence: row.intelligence ?? 0, blocked: row.blocked ?? 0, pending: row.pending ?? 0 };
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM documents WHERE id = ?').run(id);
  }
}
