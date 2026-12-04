import { cancelPipelines, Orchestrator, type JobContext } from '../agents/orchestrator.js';
import type { AppConfig } from '../config.js';
import { AppError, errorMessage, toAppError } from '../errors.js';
import { documentLanguage } from '../llm/prompts.js';
import type { LLMProvider } from '../llm/provider.js';
import type { Retriever } from '../rag/retriever.js';
import { buildBlocks, workingBlocks } from '../review/changes.js';
import type { Store } from '../store/store.js';
import type { AnalysisState, Block, Change, ConsistencyIssue, Scope, SummaryFocus, SummaryFormat, SummaryLength, TaskName, Tone } from '../types.js';
import { TASK_NAMES } from '../types.js';
import { newId } from '../util/ids.js';
import { logger } from '../util/logger.js';
import { canonical } from '../util/text.js';
import type { TaskContext } from './tasks/shared.js';

export interface IntelligenceDeps {
  llm: LLMProvider;
  store: Store;
  config: AppConfig;
  retriever?: Retriever;
}

export interface TaskOptions {
  tasks?: TaskName[];
  tone?: Tone;
  summary?: { length: SummaryLength; format: SummaryFormat; focus: SummaryFocus };
  instructions?: string;
  scope?: Scope;
}

export const DEFAULT_TASKS: TaskName[] = ['correction', 'consistency', 'structuring', 'summary'];
export const UNIFIED_PASS: TaskName[] = ['correction', 'consistency', 'restructure', 'structuring', 'summary'];

export const TASK_LABEL: Record<TaskName, string> = {
  comprehension: 'Analyse générale',
  correction: 'Correction intelligente',
  consistency: 'Vérificateur de cohérence',
  structuring: 'Structuration des données',
  restructure: 'Structure du document',
  summary: 'Synthèse instantanée',
};

const running = new Map<string, Promise<void>>();
const cancelled = new Set<string>();

export function cancelTasks(deps: IntelligenceDeps, sessionId: string, documentId: string): void {
  const state = deps.store.getAnalysis(sessionId, documentId);
  if (state.status !== 'running' || !state.jobId || !running.has(state.jobId)) throw new AppError('CONFLICT', 'Aucun traitement en cours pour ce document.');
  cancelled.add(state.jobId);
  cancelPipelines(state.jobId);
  logger.info('tasks.cancel_requested', { documentId, jobId: state.jobId });
}

export function waitForJob(jobId: string): Promise<void> {
  return running.get(jobId) ?? Promise.resolve();
}

export function runningJobs(): Promise<void>[] {
  return [...running.values()];
}

export interface ResolvedScope {
  scope: Scope;
  blocks: Block[];
  contains: (blockId: string, start?: number, end?: number) => boolean;
}

export function resolveScope(blocks: Block[], scope: Scope | undefined): ResolvedScope {
  if (!scope || scope.kind === 'document') return { scope: { kind: 'document' }, blocks, contains: () => true };
  if (scope.kind === 'blocks') {
    const ids = new Set(scope.blockIds);
    const selected = blocks.filter((b) => ids.has(b.id));
    if (selected.length === 0) throw new AppError('BAD_REQUEST', 'La sélection ne correspond à aucun paragraphe du document.');
    return { scope: { kind: 'blocks', blockIds: selected.map((b) => b.id) }, blocks: selected, contains: (id) => ids.has(id) };
  }
  const startIndex = blocks.findIndex((b) => b.id === scope.start.blockId);
  const endIndex = blocks.findIndex((b) => b.id === scope.end.blockId);
  if (startIndex < 0 || endIndex < 0 || endIndex < startIndex) throw new AppError('BAD_REQUEST', 'Passage sélectionné invalide.');
  const startBlock = blocks[startIndex];
  const endBlock = blocks[endIndex];
  const startOffset = Math.max(0, Math.min(scope.start.offset, startBlock.text.length));
  const endOffset = Math.max(0, Math.min(scope.end.offset, endBlock.text.length));
  if (startIndex === endIndex && endOffset <= startOffset) throw new AppError('BAD_REQUEST', 'Le passage sélectionné est vide.');
  const selected = blocks.slice(startIndex, endIndex + 1);
  const ids = new Set(selected.map((b) => b.id));
  const trimmed = selected
    .map((b) => {
      const from = b.id === startBlock.id ? startOffset : 0;
      const to = b.id === endBlock.id ? endOffset : b.text.length;
      return { ...b, text: b.text.slice(from, to) };
    })
    .filter((b) => b.text.trim().length > 0);
  if (trimmed.length === 0) throw new AppError('BAD_REQUEST', 'Le passage sélectionné est vide.');
  return {
    scope: { kind: 'passage', start: { blockId: startBlock.id, offset: startOffset }, end: { blockId: endBlock.id, offset: endOffset } },
    blocks: trimmed,
    contains: (id, start, end) => {
      if (!ids.has(id)) return false;
      if (start === undefined || end === undefined) return true;
      if (id === startBlock.id && start < startOffset) return false;
      if (id === endBlock.id && end > endOffset) return false;
      return true;
    },
  };
}

export function mergeCorrectionChanges(previous: Change[], fresh: Change[], keepPending: (c: Change) => boolean = () => false): { changes: Change[]; skipped: number } {
  const decided = previous.filter((c) => c.status !== 'pending' || keepPending(c));
  let skipped = 0;
  const kept = fresh.filter((n) => {
    const conflict = decided.some(
      (d) =>
        d.blockId === n.blockId &&
        ((d.status !== 'rejected' && n.start < d.end && n.end > d.start) ||
          (d.status === 'rejected' && d.start === n.start && d.end === n.end && canonical(d.proposed) === canonical(n.proposed))),
    );
    if (conflict) skipped++;
    return !conflict;
  });
  const merged = [...decided, ...kept].sort((a, b) => a.blockId.localeCompare(b.blockId, undefined, { numeric: true }) || a.start - b.start);
  return { changes: merged, skipped };
}

function mergeIssues(previous: ConsistencyIssue[], fresh: ConsistencyIssue[], keep: (i: ConsistencyIssue) => boolean): ConsistencyIssue[] {
  const statusByKey = new Map(previous.map((i) => [`${i.kind}|${canonical(i.originalText)}`, i]));
  const updated = fresh.map((i) => {
    const old = statusByKey.get(`${i.kind}|${canonical(i.originalText)}`);
    return old ? { ...i, status: old.status, ...(old.resolution ? { resolution: old.resolution } : {}) } : i;
  });
  return [...previous.filter(keep), ...updated];
}

function finalStatus(state: AnalysisState, tasks: TaskName[]): AnalysisState['status'] {
  const runs = tasks.map((t) => state.tasks[t]);
  if (runs.every((r) => r.status === 'done')) return 'done';
  if (!runs.some((r) => r.status === 'done')) return 'failed';
  return 'partial';
}

export function startTasks(deps: IntelligenceDeps, sessionId: string, documentId: string, options: TaskOptions = {}): { jobId: string } {
  const doc = deps.store.getDocument(sessionId, documentId);
  const current = deps.store.getAnalysis(sessionId, documentId);
  if (current.status === 'running') throw new AppError('CONFLICT', 'Un traitement est déjà en cours pour ce document.');
  if (!deps.llm.configured) {
    throw new AppError('LLM_NOT_CONFIGURED', "Aucune clé d'API LLM n'est configurée (GROQ_API_KEY). Le traitement ne peut pas démarrer.");
  }
  const totalChars = workingBlocks(doc, current).reduce((n, b) => n + b.text.length, 0);
  if (totalChars > deps.config.limits.maxAnalysisChars) {
    throw new AppError('DOCUMENT_TOO_LONG', `Document trop long pour le traitement (${totalChars} caractères, maximum ${deps.config.limits.maxAnalysisChars}).`);
  }

  const tasks = options.tasks?.length ? [...new Set(options.tasks)].filter((t) => TASK_NAMES.includes(t)) : DEFAULT_TASKS;
  if (tasks.includes('restructure') && options.scope && options.scope.kind !== 'document') {
    throw new AppError('BAD_REQUEST', 'La structure du document porte toujours sur le document entier : désélectionnez le passage ou utilisez la structuration des données.');
  }
  const tone = options.tone ?? current.tone;
  const summaryOptions = options.summary ?? { length: 'standard' as const, format: 'key_points' as const, focus: 'full' as const };
  const instructions = (options.instructions ?? current.instructions ?? '').slice(0, 1500);
  const working = workingBlocks(doc, current);
  const final = buildBlocks(doc, current, 'final');
  const workingScope = resolveScope(working, options.scope);
  const finalScope = resolveScope(final, options.scope);
  const revisionAtStart = current.revision;
  const jobId = newId();
  const startedAt = new Date().toISOString();

  deps.store.updateAnalysis(sessionId, documentId, (state) => {
    state.status = 'running';
    state.jobId = jobId;
    state.tone = tone;
    state.instructions = instructions;
    state.startedAt = startedAt;
    delete state.finishedAt;
    state.notes = [];
    for (const task of tasks) {
      if (state.pipelines) delete state.pipelines[task];
      state.tasks[task] = { task, status: 'pending', progress: 0 };
      state.scopes[task] = task === 'restructure' ? { kind: 'document' } : finalScope.scope;
    }
  });

  const ctxFor = (task: TaskName): TaskContext => {
    let last = 0;
    return {
      llm: deps.llm,
      lang: documentLanguage(working),
      concurrency: deps.config.llm.concurrency,
      instructions,
      onProgress: (progress, detail) => {
        const now = Date.now();
        if (progress < 1 && now - last < 250) return;
        last = now;
        deps.store.updateAnalysis(sessionId, documentId, (state) => {
          state.tasks[task].progress = Math.round(Math.min(1, progress) * 100) / 100;
          if (detail) state.tasks[task].detail = detail;
        });
      },
    };
  };

  const execute = async (task: TaskName, work: () => Promise<(state: AnalysisState) => string | undefined>) => {
    deps.store.updateAnalysis(sessionId, documentId, (state) => {
      state.tasks[task] = { task, status: 'running', progress: 0, startedAt: new Date().toISOString() };
    });
    try {
      const apply = await work();
      deps.store.updateAnalysis(sessionId, documentId, (state) => {
        const detail = apply(state);
        state.tasks[task] = { ...state.tasks[task], status: 'done', progress: 1, finishedAt: new Date().toISOString(), ...(detail ? { detail } : {}) };
      });
    } catch (error) {
      const appError = toAppError(error, 'LLM_ERROR');
      logger.warn('task.failed', { task, documentId, code: appError.code, error: errorMessage(error) });
      deps.store.updateAnalysis(sessionId, documentId, (state) => {
        state.tasks[task] = { ...state.tasks[task], status: 'failed', error: appError.message, finishedAt: new Date().toISOString() };
      });
    }
  };

  const orchestrator = new Orchestrator({ llm: deps.llm, config: deps.config, ...(deps.retriever ? { retriever: deps.retriever } : {}) });
  const lang = documentLanguage(working);
  const jobFor = (task: TaskName): JobContext => {
    const progress = ctxFor(task).onProgress;
    return {
    key: jobId,
    sessionId,
    documentIds: [documentId],
    workspace: doc.workspace,
    publish: (run) =>
      deps.store.updateAnalysis(sessionId, documentId, (state) => {
        state.pipelines = { ...state.pipelines, [task]: run };
      }),
    ...(progress ? { onProgress: progress } : {}),
    meta: { jobId, documentId, ...(doc.userId ? { userId: doc.userId } : {}) },
    };
  };
  const base = { lang, ...(instructions ? { instructions } : {}) };

  const runners: Record<TaskName, () => Promise<void>> = {
    comprehension: () =>
      execute('comprehension', async () => {
        const { output: result } = await orchestrator.fullAnalysis(jobFor('comprehension'), { blocks: finalScope.blocks, ...base });
        return (state) => {
          state.comprehension = result.result;
          if (result.dropped > 0) state.notes.push(`Analyse générale : ${result.dropped} exemple(s) introuvable(s) dans le texte retiré(s).`);
          if (result.result.coverage < 1) state.notes.push(`Analyse générale : ${Math.round(result.result.coverage * 100)} % du document analysé (des blocs n'ont pas pu être traités).`);
          return `${result.result.errors.count} erreur(s) · ${result.result.structure.count} suggestion(s) de structure · ${result.result.coherence.count} incohérence(s)`;
        };
      }),
    restructure: () =>
      execute('restructure', async () => {
        const { output: proposal } = await orchestrator.restructure(jobFor('restructure'), { blocks: final, ...base, revision: revisionAtStart });
        return (state) => {
          state.restructure = proposal;
          return `${proposal.sections.length} section(s), ${proposal.merges.length} fusion(s), ${proposal.splits.length} séparation(s)`;
        };
      }),
    correction: () =>
      execute('correction', async () => {
        const scopedIds = new Set(workingScope.blocks.map((b) => b.id));
        const inputBlocks = working.filter((b) => scopedIds.has(b.id));
        const { output: result } = await orchestrator.correction(jobFor('correction'), { blocks: inputBlocks, ...base, tone });
        const fresh = result.changes.filter((c) => workingScope.contains(c.blockId, c.start, c.end));
        return (state) => {
          const merged = mergeCorrectionChanges(state.changes, fresh, (c) => !workingScope.contains(c.blockId, c.start, c.end));
          state.changes = merged.changes;
          if (result.dropped > 0) state.notes.push(`Correction intelligente : ${result.dropped} suggestion(s) écartée(s) (non ancrée(s) dans le texte, faits modifiés ou en conflit).`);
          if (merged.skipped > 0) state.notes.push(`Correction intelligente : ${merged.skipped} suggestion(s) ignorée(s) car elles touchent un passage déjà validé.`);
          if (result.failedSections > 0) state.notes.push(`Correction intelligente : ${result.failedSections}/${result.totalSections} section(s) n'ont pas pu être traitées.`);
          return `${fresh.length} suggestion(s)`;
        };
      }),
    consistency: () =>
      execute('consistency', async () => {
        const { output: result } = await orchestrator.consistency(jobFor('consistency'), { blocks: finalScope.blocks, evidenceBlocks: final, ...base });
        return (state) => {
          state.issues = mergeIssues(state.issues, result.issues, (i) => !finalScope.contains(i.location.blockId));
          if (result.dropped > 0) state.notes.push(`Vérificateur de cohérence : ${result.dropped} signalement(s) écarté(s) faute de citation vérifiable.`);
          return `${result.issues.length} point(s) détecté(s)`;
        };
      }),
    structuring: () =>
      execute('structuring', async () => {
        const { output: result } = await orchestrator.structuring(jobFor('structuring'), { blocks: finalScope.blocks, ...base });
        return (state) => {
          state.structure = result.data;
          if (result.dropped > 0) state.notes.push(`Structuration des données : ${result.dropped} élément(s) non sourcé(s) retiré(s).`);
          return `${result.data.entities.length} entité(s), ${result.data.fields.length} champ(s)`;
        };
      }),
    summary: () =>
      execute('summary', async () => {
        const { output: result } = await orchestrator.summary(jobFor('summary'), { blocks: finalScope.blocks, ...base, ...summaryOptions, scope: finalScope.scope });
        return (state) => {
          state.summary = result.summary;
          if (result.dropped > 0) state.notes.push(`Synthèse instantanée : ${result.dropped} affirmation(s) non vérifiable(s) retirée(s).`);
          return result.summary.strategy === 'hierarchical' ? `Synthèse hiérarchique (${result.summary.sectionCount} parties)` : 'Synthèse directe';
        };
      }),
  };

  const job = (async () => {
    for (const task of tasks) {
      if (cancelled.has(jobId)) {
        deps.store.updateAnalysis(sessionId, documentId, (state) => {
          state.tasks[task] = { ...state.tasks[task], status: 'skipped', detail: 'Annulé avant démarrage' };
        });
        continue;
      }
      await runners[task]();
    }
    if (cancelled.has(jobId)) {
      deps.store.updateAnalysis(sessionId, documentId, (state) => {
        state.notes.push('Traitement annulé par l’utilisateur : les résultats déjà vérifiés sont conservés, rien n’a été appliqué au document.');
      });
    }
  })()
    .then(() => {
      deps.store.updateAnalysis(sessionId, documentId, (state) => {
        state.status = finalStatus(state, tasks);
        state.finishedAt = new Date().toISOString();
      });
    })
    .catch((error) => {
      logger.error('tasks.crashed', { documentId, error: errorMessage(error) });
      deps.store.updateAnalysis(sessionId, documentId, (state) => {
        state.status = 'failed';
        state.finishedAt = new Date().toISOString();
      });
    })
    .finally(() => {
      running.delete(jobId);
      cancelled.delete(jobId);
    });
  running.set(jobId, job);
  return { jobId };
}
