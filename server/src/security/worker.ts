import { partitionOf } from '../auth/partition.js';
import type { SessionStore } from '../auth/sessions.js';
import { errorMessage } from '../errors.js';
import { rescanDocument, type IngestDeps } from '../ingest/service.js';
import { logger } from '../util/logger.js';

export class SecurityWorker {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;

  constructor(
    private readonly deps: IngestDeps,
    private readonly sessions: SessionStore,
  ) {}

  async tick(): Promise<{ scanned: number; purged: number }> {
    if (this.busy) return { scanned: 0, purged: 0 };
    this.busy = true;
    let scanned = 0;
    let purged = 0;
    try {
      purged = await this.deps.security.quarantine.purgeOlderThan(this.deps.config.security.quarantineRetentionHours);
      this.sessions.purgeExpired();
      if (this.deps.security.scanner.engineConfigured) {
        for (const row of this.deps.security.documents.listPendingScan(20)) {
          if (row.scan_status !== 'pending_scan') continue;
          try {
            await rescanDocument(this.deps, { userId: row.user_id, partition: partitionOf(row.user_id) }, row.id);
            scanned++;
          } catch (error) {
            logger.warn('security.background_scan_failed', { documentId: row.id, error: errorMessage(error) });
          }
        }
      }
    } finally {
      this.busy = false;
    }
    if (scanned || purged) logger.info('security.worker_tick', { scanned, purged });
    return { scanned, purged };
  }

  start(intervalMs = 30_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick().catch((error) => logger.error('security.worker_failed', { error: errorMessage(error) })), intervalMs);
    this.timer.unref?.();
    void this.tick().catch(() => undefined);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
