import { cancelPipelines, Orchestrator } from '../agents/orchestrator.js';
import type { AppConfig } from '../config.js';
import { AppError, errorMessage, toAppError } from '../errors.js';
import type { LLMProvider } from '../llm/provider.js';
import { buildBlocks } from '../review/changes.js';
import type { Store } from '../store/store.js';
import type { Report } from '../types.js';
import { newId } from '../util/ids.js';
import { logger } from '../util/logger.js';
import type { Retriever } from '../rag/retriever.js';
import type { ReportSource } from './tasks/report.js';

const running = new Map<string, Promise<void>>();

export function waitForReport(reportId: string): Promise<void> {
  return running.get(reportId) ?? Promise.resolve();
}

export function cancelReport(reportId: string): void {
  if (!running.has(reportId)) throw new AppError('CONFLICT', 'Aucune génération en cours pour ce rapport.');
  cancelPipelines(reportId);
}

export function reportSources(store: Store, sessionId: string, ids: string[]): ReportSource[] {
  return ids.map((id) => {
    const doc = store.getDocument(sessionId, id);
    const state = store.getAnalysis(sessionId, id);
    return { doc, state, blocks: buildBlocks(doc, state, 'final') };
  });
}

export async function regenerateSection(
  deps: { llm: LLMProvider; store: Store; retriever: Retriever; config?: AppConfig },
  sessionId: string,
  reportId: string,
  sectionId: string,
): Promise<Report> {
  if (!deps.llm.configured) throw new AppError('LLM_NOT_CONFIGURED', "Aucune clé d'API LLM n'est configurée (GROQ_API_KEY).");
  const report = deps.store.getReport(sessionId, reportId);
  if (report.status !== 'done') throw new AppError('CONFLICT', "Le rapport n'est pas terminé.");
  const section = report.sections.find((s) => s.id === sectionId);
  if (!section) throw new AppError('NOT_FOUND', 'Section introuvable.');
  const sources = reportSources(deps.store, sessionId, report.documentIds);
  const orchestrator = new Orchestrator({ llm: deps.llm, retriever: deps.retriever, ...(deps.config ? { config: deps.config } : {}) });
  const { output: paragraphs } = await orchestrator.reportSection(
    { sessionId, documentIds: report.documentIds, meta: { reportId } },
    { sources, title: section.title, instructions: report.instructions, query: `${section.title} ${report.instructions}`.trim() },
  );
  section.paragraphs = paragraphs;
  report.updatedAt = new Date().toISOString();
  deps.store.saveReport(report);
  return report;
}

export function startReport(
  deps: { llm: LLMProvider; store: Store; config: AppConfig },
  sessionId: string,
  input: { documentIds: string[]; title?: string; instructions?: string },
  existing?: Report,
): Report {
  if (existing && running.has(existing.id)) throw new AppError('CONFLICT', 'Ce rapport est déjà en cours de génération.');
  if (!deps.llm.configured) throw new AppError('LLM_NOT_CONFIGURED', "Aucune clé d'API LLM n'est configurée (GROQ_API_KEY) : le rapport ne peut pas être généré.");
  const ids = [...new Set(input.documentIds)];
  if (ids.length === 0) throw new AppError('BAD_REQUEST', 'Sélectionnez au moins un document.');
  if (ids.length > 10) throw new AppError('BAD_REQUEST', 'Un rapport peut couvrir au plus 10 documents.');
  const sources = reportSources(deps.store, sessionId, ids);
  const now = new Date().toISOString();
  const report: Report = existing ?? {
    id: newId(),
    sessionId,
    title: input.title?.trim().slice(0, 200) || `Rapport — ${sources.map((s) => s.doc.filename).join(', ').slice(0, 150)}`,
    documentIds: ids,
    instructions: (input.instructions ?? '').slice(0, 1500),
    status: 'running',
    progress: 0,
    executiveSummary: null,
    context: [],
    sections: [],
    findings: [],
    extractedInformation: [],
    inconsistencies: [],
    pointsToVerify: [],
    conclusion: null,
    recommendations: [],
    editedByUser: false,
    createdAt: now,
    updatedAt: now,
  };
  if (existing) {
    Object.assign(report, { status: 'running', progress: 0, updatedAt: now, editedByUser: false });
    delete report.error;
  }
  delete report.pipeline;
  deps.store.saveReport(report);
  const orchestrator = new Orchestrator({ llm: deps.llm, config: deps.config });
  const job = orchestrator
    .report(
      {
        key: report.id,
        sessionId,
        documentIds: ids,
        publish: (run) => {
          report.pipeline = run;
        },
        onProgress: (p) => {
          report.progress = Math.round(p * 100) / 100;
        },
        meta: { reportId: report.id },
      },
      { sources, ...(input.title ? { title: input.title } : {}), instructions: report.instructions },
    )
    .then(({ output: out }) => {
      Object.assign(report, { ...out, status: 'done', progress: 1, updatedAt: new Date().toISOString() });
      delete (report as Partial<typeof out>).dropped;
      deps.store.saveReport(report);
    })
    .catch((error) => {
      const e = toAppError(error, 'LLM_ERROR');
      logger.warn('report.failed', { reportId: report.id, error: errorMessage(error) });
      Object.assign(report, { status: 'failed', error: e.message, updatedAt: new Date().toISOString() });
      deps.store.saveReport(report);
    })
    .finally(() => running.delete(report.id));
  running.set(report.id, job);
  return report;
}
