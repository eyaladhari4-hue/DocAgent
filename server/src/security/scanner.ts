import type { AppConfig } from '../config.js';
import type { ScanStatus } from '../db/documents.js';
import { errorMessage } from '../errors.js';
import { logger } from '../util/logger.js';
import { ClamdClient, type ClamdVersion } from './clamd.js';
import { inspectFormat } from './formatChecks.js';

export interface ScanVerdict {
  status: Extract<ScanStatus, 'clean' | 'suspicious' | 'infected' | 'scan_failed' | 'pending_scan'>;
  threat: string | null;
  reason: string | null;
  engine: string | null;
  engineVersion: string | null;
  signatureVersion: string | null;
  scannedAt: string;
  metadata: Record<string, unknown>;
  durationMs: number;
}

export interface ScanInput {
  buffer: Buffer;
  ext: string;
  sha256: string;
}

export const ENGINE_MISSING_REASON = 'Aucun moteur antivirus n’est configuré sur le serveur : le fichier reste bloqué en attente d’analyse.';

export class SecurityScanner {
  private readonly clamd: ClamdClient | null;
  private cachedVersion: { value: ClamdVersion; at: number } | null = null;

  constructor(
    private readonly settings: AppConfig['security'],
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.clamd = settings.clamd ? new ClamdClient(settings.clamd) : null;
  }

  get engineConfigured(): boolean {
    return this.clamd !== null;
  }

  async engineStatus(): Promise<{ configured: boolean; available: boolean; version: ClamdVersion | null }> {
    if (!this.clamd) return { configured: false, available: false, version: null };
    try {
      return { configured: true, available: true, version: await this.version(true) };
    } catch {
      return { configured: true, available: false, version: null };
    }
  }

  private async version(fresh = false): Promise<ClamdVersion | null> {
    if (!this.clamd) return null;
    if (!fresh && this.cachedVersion && Date.now() - this.cachedVersion.at < 5 * 60_000) return this.cachedVersion.value;
    const value = await this.clamd.version();
    this.cachedVersion = { value, at: Date.now() };
    return value;
  }

  private async reputation(sha256: string): Promise<string | null> {
    const rep = this.settings.hashReputation;
    if (!rep) return null;
    try {
      const res = await this.fetchImpl(rep.url.replace('{sha256}', sha256), { headers: { 'x-apikey': rep.apiKey, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      if (res.status === 404 || !res.ok) return null;
      const body = (await res.json()) as { data?: { attributes?: { last_analysis_stats?: { malicious?: number } } } };
      const malicious = body.data?.attributes?.last_analysis_stats?.malicious ?? 0;
      return malicious > 0 ? `Réputation.Malveillant (${malicious} moteurs)` : null;
    } catch (error) {
      logger.warn('security.reputation_unavailable', { error: errorMessage(error) });
      return null;
    }
  }

  async scan(input: ScanInput): Promise<ScanVerdict> {
    const started = Date.now();
    const base = { engine: null, engineVersion: null, signatureVersion: null, scannedAt: new Date().toISOString() } as Pick<ScanVerdict, 'engine' | 'engineVersion' | 'signatureVersion' | 'scannedAt'>;
    let format;
    try {
      format = inspectFormat(input.ext, input.buffer, this.settings);
    } catch (error) {
      logger.warn('security.format_check_failed', { error: errorMessage(error) });
      format = { verdict: 'suspicious' as const, threat: 'DocuHero.Format.Unreadable', reason: 'Structure du fichier impossible à vérifier.', metadata: {} };
    }
    const finish = (verdict: Omit<ScanVerdict, 'durationMs' | 'scannedAt' | 'metadata'>): ScanVerdict => ({ ...verdict, scannedAt: new Date().toISOString(), metadata: format.metadata, durationMs: Date.now() - started });

    if (!this.clamd) {
      if (format.verdict === 'suspicious') return finish({ ...base, status: 'suspicious', threat: format.threat ?? null, reason: format.reason ?? null, engine: 'DocuHero format checks' });
      return finish({ ...base, status: 'pending_scan', threat: null, reason: ENGINE_MISSING_REASON });
    }

    let version: ClamdVersion | null = null;
    try {
      version = await this.version();
    } catch (error) {
      logger.warn('security.engine_unreachable', { error: errorMessage(error) });
    }
    const engine = { engine: version?.engine ?? 'ClamAV', engineVersion: version?.engineVersion ?? null, signatureVersion: version?.signatureVersion ?? null };
    const outcome = await this.clamd.scan(input.buffer);
    if (outcome.status === 'infected') return finish({ ...engine, status: 'infected', threat: outcome.threat, reason: 'Menace détectée par le moteur antivirus.' });
    if (format.verdict === 'suspicious') return finish({ ...engine, status: 'suspicious', threat: format.threat ?? null, reason: format.reason ?? null });
    if (outcome.status === 'error') {
      logger.warn('security.scan_failed', { reason: outcome.reason });
      return finish({ ...engine, status: 'scan_failed', threat: null, reason: 'Analyse antivirus impossible pour le moment.' });
    }
    const reputation = await this.reputation(input.sha256);
    if (reputation) return finish({ ...engine, status: 'infected', threat: reputation, reason: 'Empreinte signalée comme malveillante.' });
    return finish({ ...engine, status: 'clean', threat: null, reason: null });
  }
}
