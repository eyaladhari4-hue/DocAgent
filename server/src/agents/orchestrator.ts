import { z as zod } from 'zod';
import type { AppConfig } from '../config.js';
import { AppError, errorMessage, toAppError } from '../errors.js';
import type { ReportOutput, ReportSource } from '../intelligence/tasks/report.js';
import type { LLMProvider } from '../llm/provider.js';
import type { Retriever } from '../rag/retriever.js';
import type { Block, Change, ChatCitation, Comprehension, ConsistencyIssue, PipelineKind, PipelineRun, ReportItem, RestructureProposal, Scope, StructuredData, Summary, SummaryFocus, SummaryFormat, SummaryLength, TargetedOperation, Tone, Workspace } from '../types.js';
import { logger } from '../util/logger.js';
import { analysisAgent, type AgentEnv } from './analysisAgent.js';
import { ComprehensionSchema, Contracts, IssueSchema, ChangeSchema, RestructureSchema, ReportOutputSchema, ReportParagraphsSchema, StructuredDataOutSchema, SummarySchema, verdictSchema, type Passage, type Verdict } from './contracts.js';
import { correctionAgent } from './correctionAgent.js';
import { retrievalAgent } from './retrievalAgent.js';
import { DEFAULT_LIMITS, PipelineRuntime, type Searcher } from './runtime.js';
import { verificationAgent } from './verificationAgent.js';

export interface OrchestratorDeps {
  llm: LLMProvider;
  config?: Pick<AppConfig, 'llm' | 'rag' | 'pipeline'>;
  retriever?: Retriever;
}

export interface JobContext {
  key?: string;
  sessionId: string;
  documentIds: string[];
  workspace?: Workspace;
  publish?: (run: PipelineRun) => void;
  onProgress?: (progress: number, detail?: string) => void;
  signal?: AbortSignal;
  meta?: { jobId?: string; documentId?: string; reportId?: string; userId?: string };
}

export interface PipelineResult<T> {
  output: T;
  run: PipelineRun;
  rejected: number;
  problems: string[];
}

const C = Contracts;
const active = new Map<string, Set<PipelineRuntime>>();

export function cancelPipelines(key: string): number {
  const runs = active.get(key);
  if (!runs) return 0;
  for (const rt of runs) rt.cancel();
  return runs.size;
}

export function hasActivePipelines(key: string): boolean {
  return (active.get(key)?.size ?? 0) > 0;
}

const NonFatal = new Set(['RETRIEVAL_FAILED', 'EMBEDDING_FAILED', 'NOT_FOUND']);
const isStop = (error: unknown) => error instanceof AppError && (error.code === 'CANCELLED' || error.code === 'TASK_TIMEOUT' || error.code === 'TASK_LIMIT');

export function scopedSearcher(retriever: Retriever, sessionId: string, documentIds: string[], workspace?: Workspace): { searcher: Searcher; modes: Set<'hybrid' | 'lexical'> } {
  const allowed = new Set(documentIds);
  const modes = new Set<'hybrid' | 'lexical'>();
  const searcher: Searcher = async (query, k) => {
    const result = await retriever.retrieve(sessionId, [...allowed], query, { k, ...(workspace ? { workspace } : {}) });
    modes.add(result.mode);
    return result.passages
      .filter((p) => p.chunk.sessionId === sessionId && allowed.has(p.chunk.documentId))
      .map(({ chunk, score }) => ({
        chunkId: chunk.id,
        documentId: chunk.documentId,
        filename: chunk.filename,
        blockIds: chunk.blockIds,
        paragraphIds: chunk.paragraphIds,
        ...(chunk.page !== undefined ? { page: chunk.page } : {}),
        ...(chunk.pageEnd !== undefined ? { pageEnd: chunk.pageEnd } : {}),
        ...(chunk.section !== undefined ? { section: chunk.section } : {}),
        text: chunk.text,
        score,
      }));
  };
  return { searcher, modes };
}

const describeVerdict = (v: Verdict<unknown>) => `${v.kept} élément(s) vérifié(s)${v.rejected ? `, ${v.rejected} écarté(s)` : ''}`;

export class Orchestrator {
  constructor(private readonly deps: OrchestratorDeps) {}

  private env(job: JobContext): AgentEnv {
    return { concurrency: this.deps.config?.llm.concurrency ?? 2, ...(job.onProgress ? { onProgress: job.onProgress } : {}) };
  }

  private start(kind: PipelineKind, job: JobContext, searcher?: Searcher, labels?: Partial<Record<number, string>>): PipelineRuntime {
    const rt = new PipelineRuntime({
      kind,
      llm: this.deps.llm,
      limits: this.deps.config?.pipeline ?? DEFAULT_LIMITS,
      ...(searcher ? { searcher } : {}),
      ...(job.publish ? { publish: job.publish } : {}),
      ...(labels ? { labels } : {}),
      meta: job.meta ?? {},
    });
    if (job.key) {
      const set = active.get(job.key) ?? new Set<PipelineRuntime>();
      set.add(rt);
      active.set(job.key, set);
    }
    if (job.signal) {
      if (job.signal.aborted) rt.cancel();
      else job.signal.addEventListener('abort', () => rt.cancel(), { once: true });
    }
    return rt;
  }

  private release(job: JobContext, rt: PipelineRuntime): void {
    if (!job.key) return;
    const set = active.get(job.key);
    set?.delete(rt);
    if (set && set.size === 0) active.delete(job.key);
  }

  private async guarded<T>(job: JobContext, rt: PipelineRuntime, body: () => Promise<PipelineResult<T>>): Promise<PipelineResult<T>> {
    try {
      return await body();
    } catch (error) {
      const appError = toAppError(error, 'LLM_ERROR');
      rt.finish(appError.code === 'CANCELLED' ? 'cancelled' : 'failed', { error: appError.message });
      throw appError;
    } finally {
      this.release(job, rt);
    }
  }

  private searcherFor(job: JobContext): Searcher | undefined {
    if (!this.deps.retriever) return undefined;
    return scopedSearcher(this.deps.retriever, job.sessionId, job.documentIds, job.workspace).searcher;
  }

  private async searchStep(rt: PipelineRuntime, index: number, queries: string[], k: number): Promise<{ passages: Passage[]; degraded: boolean }> {
    if (queries.length === 0) {
      rt.skip(index, 'Aucune recherche nécessaire');
      return { passages: [], degraded: false };
    }
    try {
      const out = await rt.step(index, { input: C.retrieval.searchIn, output: C.retrieval.searchOut }, { queries: queries.slice(0, 40), k }, (t, i) => retrievalAgent().search(t, i), (o) => `${o.results.reduce((n, r) => n + r.passages.length, 0)} passage(s) retrouvé(s)`);
      const unique = new Map<string, Passage>();
      for (const passage of out.results.flatMap((r) => r.passages)) if (!unique.has(passage.chunkId)) unique.set(passage.chunkId, passage);
      const passages = [...unique.values()];
      return { passages, degraded: false };
    } catch (error) {
      if (isStop(error) || !(error instanceof AppError && NonFatal.has(error.code))) throw error;
      logger.warn('pipeline.retrieval_degraded', { pipelineId: rt.run.id, error: errorMessage(error) });
      return { passages: [], degraded: true };
    }
  }

  private async verified<P, V>(
    rt: PipelineRuntime,
    produceIndex: number,
    produce: () => Promise<P>,
    verify: (produced: P) => Promise<Verdict<V>>,
    verifyIndex: number,
  ): Promise<{ produced: P; verdict: Verdict<V> }> {
    let produced = await produce();
    let verdict = await verify(produced);
    if (verdict.retry && rt.canRetry(produceIndex) && rt.canRetry(verifyIndex)) {
      rt.reopen(produceIndex);
      rt.reopen(verifyIndex);
      produced = await produce();
      verdict = await verify(produced);
    }
    return { produced, verdict };
  }

  fullAnalysis(job: JobContext, input: { blocks: Block[]; lang: 'fr' | 'en'; instructions?: string }): Promise<PipelineResult<{ result: Comprehension; dropped: number }>> {
    const rt = this.start('full_analysis', job, this.searcherFor(job));
    return this.guarded(job, rt, async () => {
      const analysis = analysisAgent(this.env(job));
      const verification = verificationAgent(this.env(job));
      const produced = await rt.step(0, { input: C.analysis.overviewIn, output: C.analysis.overviewOut }, input, (t, i) => analysis.overview(t, i), (o) => `${o.result.errors.count} erreur(s), ${o.result.coherence.count} incohérence(s)`);
      const queries = produced.result.coherence.issues.map((f) => `${f.excerpt} ${f.detail}`.trim()).filter(Boolean);
      const { passages, degraded } = await this.searchStep(rt, 1, queries, 4);
      const verdict = await rt.step(2, { input: C.verification.overviewIn, output: verdictSchema(ComprehensionSchema) }, { blocks: input.blocks, overview: produced.result, passages }, (t, i) => Promise.resolve(verification.verifyOverview(t, i)), describeVerdict);
      const run = rt.finish(degraded || produced.result.coverage < 1 ? 'partial' : 'done', { verified: true });
      return { output: { result: verdict.output as Comprehension, dropped: produced.dropped + verdict.rejected }, run, rejected: verdict.rejected, problems: verdict.problems };
    });
  }

  summary(job: JobContext, input: { blocks: Block[]; lang: 'fr' | 'en'; instructions?: string; length: SummaryLength; format: SummaryFormat; focus: SummaryFocus; scope: Scope }): Promise<PipelineResult<{ summary: Summary; dropped: number }>> {
    const rt = this.start('summary_structuring', job, undefined, { 0: 'Analyse (synthèse)' });
    return this.guarded(job, rt, async () => {
      const analysis = analysisAgent(this.env(job));
      const verification = verificationAgent(this.env(job));
      const { produced, verdict } = await this.verified(
        rt,
        0,
        () => rt.step(0, { input: C.analysis.summaryIn, output: C.analysis.summaryOut }, input, (t, i) => analysis.summarize(t, i), (o) => (o.summary.strategy === 'hierarchical' ? 'Synthèse hiérarchique' : 'Synthèse directe')),
        (p) => rt.step(1, { input: C.verification.summaryIn, output: verdictSchema(SummarySchema) }, { blocks: input.blocks, summary: p.summary }, (t, i) => Promise.resolve(verification.verifySummary(t, i)), describeVerdict),
        1,
      );
      if (verdict.retry) throw new AppError('LLM_INVALID_RESPONSE', "La vue d'ensemble de la synthèse n'a pas pu être vérifiée dans le document : aucun résultat n'est présenté.");
      const run = rt.finish('done', { verified: true });
      return { output: { summary: verdict.output as Summary, dropped: produced.dropped + verdict.rejected }, run, rejected: verdict.rejected, problems: verdict.problems };
    });
  }

  structuring(job: JobContext, input: { blocks: Block[]; lang: 'fr' | 'en'; instructions?: string }): Promise<PipelineResult<{ data: StructuredData; dropped: number }>> {
    const rt = this.start('summary_structuring', job, undefined, { 0: 'Analyse (données)' });
    return this.guarded(job, rt, async () => {
      const analysis = analysisAgent(this.env(job));
      const verification = verificationAgent(this.env(job));
      const produced = await rt.step(0, { input: C.analysis.structureIn, output: C.analysis.structureOut }, input, (t, i) => analysis.structure(t, i), (o) => `${o.data.entities.length} entité(s), ${o.data.fields.length} champ(s)`);
      const verdict = await rt.step(1, { input: C.verification.structureIn, output: verdictSchema(StructuredDataOutSchema) }, { blocks: input.blocks, data: produced.data }, (t, i) => Promise.resolve(verification.verifyStructure(t, i)), describeVerdict);
      const run = rt.finish('done', { verified: true });
      return { output: { data: verdict.output as StructuredData, dropped: produced.dropped + verdict.rejected }, run, rejected: verdict.rejected, problems: verdict.problems };
    });
  }

  restructure(job: JobContext, input: { blocks: Block[]; lang: 'fr' | 'en'; instructions?: string; revision: number }): Promise<PipelineResult<RestructureProposal>> {
    const rt = this.start('summary_structuring', job, undefined, { 0: 'Analyse (structure)' });
    return this.guarded(job, rt, async () => {
      const analysis = analysisAgent(this.env(job));
      const verification = verificationAgent(this.env(job));
      const { verdict } = await this.verified(
        rt,
        0,
        () => rt.step(0, { input: C.analysis.restructureIn, output: C.analysis.restructureOut }, input, (t, i) => analysis.restructure(t, i), (o) => `${o.sections.length} section(s)`),
        (p) => rt.step(1, { input: C.verification.restructureIn, output: verdictSchema(RestructureSchema) }, { blocks: input.blocks, proposal: p }, (t, i) => Promise.resolve(verification.verifyRestructure(t, i)), (v) => (v.retry ? `Rejetée : ${v.problems.join(', ')}` : 'Contenu intégralement préservé')),
        1,
      );
      if (verdict.retry) throw new AppError('LLM_INVALID_RESPONSE', `La structure proposée ne préserve pas le contenu du document (${verdict.problems.join(', ')}) : elle a été écartée.`);
      const run = rt.finish('done', { verified: true });
      return { output: verdict.output as RestructureProposal, run, rejected: 0, problems: [] };
    });
  }

  correction(job: JobContext, input: { blocks: Block[]; lang: 'fr' | 'en'; instructions?: string; tone: Tone }): Promise<PipelineResult<{ changes: Change[]; dropped: number; failedSections: number; totalSections: number }>> {
    const rt = this.start('correction', job);
    return this.guarded(job, rt, async () => {
      const correction = correctionAgent(this.env(job));
      const verification = verificationAgent(this.env(job));
      const produced = await rt.step(0, { input: C.correction.correctIn, output: C.correction.correctOut }, input, (t, i) => correction.correct(t, i), (o) => `${o.changes.length} proposition(s)${o.failedSections ? `, ${o.failedSections}/${o.totalSections} bloc(s) en échec` : ''}`);
      const verdict = await rt.step(1, { input: C.verification.changesIn, output: verdictSchema(zod.array(ChangeSchema)) }, { blocks: input.blocks, changes: produced.changes }, (t, i) => Promise.resolve(verification.verifyChanges(t, i)), describeVerdict);
      const run = rt.finish(produced.failedSections > 0 ? 'partial' : 'done', { verified: true });
      return { output: { ...produced, changes: verdict.output as Change[], dropped: produced.dropped + verdict.rejected }, run, rejected: verdict.rejected, problems: verdict.problems };
    });
  }

  consistency(job: JobContext, input: { blocks: Block[]; evidenceBlocks: Block[]; lang: 'fr' | 'en'; instructions?: string }): Promise<PipelineResult<{ issues: ConsistencyIssue[]; dropped: number }>> {
    const rt = this.start('consistency', job, this.searcherFor(job), { 0: 'Vérification (cohérence)', 2: 'Vérification (preuves)' });
    return this.guarded(job, rt, async () => {
      const verification = verificationAgent(this.env(job));
      const detected = await rt.step(0, { input: C.verification.consistencyIn, output: C.verification.consistencyOut }, { blocks: input.blocks, lang: input.lang, ...(input.instructions ? { instructions: input.instructions } : {}) }, (t, i) => verification.checkConsistency(t, i), (o) => `${o.issues.length} point(s) détecté(s)`);
      const { passages, degraded } = await this.searchStep(rt, 1, detected.issues.map((i) => `${i.originalText} ${i.description}`), 4);
      const verdict = await rt.step(2, { input: C.verification.issuesIn, output: verdictSchema(zod.array(IssueSchema)) }, { blocks: input.evidenceBlocks, issues: detected.issues, passages }, (t, i) => Promise.resolve(verification.verifyIssues(t, i)), describeVerdict);
      const run = rt.finish(degraded ? 'partial' : 'done', { verified: true });
      return { output: { issues: verdict.output as ConsistencyIssue[], dropped: detected.dropped + verdict.rejected }, run, rejected: verdict.rejected, problems: verdict.problems };
    });
  }

  question(
    job: JobContext,
    input: { question: string; catalogue: string; history: string; k?: number },
  ): Promise<PipelineResult<{ status: 'answered' | 'not_found' | 'off_topic'; answer: string; citations: ChatCitation[]; passages: Passage[]; mode: 'hybrid' | 'lexical' }>> {
    if (!this.deps.retriever) throw new AppError('RETRIEVAL_FAILED', 'Index de recherche indisponible.');
    const scoped = scopedSearcher(this.deps.retriever, job.sessionId, job.documentIds, job.workspace);
    const rt = this.start('question', job, scoped.searcher);
    return this.guarded(job, rt, async () => {
      const analysis = analysisAgent(this.env(job));
      const verification = verificationAgent(this.env(job));
      let passages: Passage[];
      try {
        const found = await rt.step(0, { input: C.retrieval.searchIn, output: C.retrieval.searchOut }, { queries: [input.question], k: input.k ?? this.deps.config?.rag.topK ?? 6 }, (t, i) => retrievalAgent().search(t, i), (o) => `${o.results[0]?.passages.length ?? 0} passage(s) retrouvé(s)`);
        passages = found.results.flatMap((r) => r.passages);
      } catch (error) {
        if (error instanceof AppError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN' || isStop(error))) throw error;
        throw new AppError('RETRIEVAL_FAILED', `La recherche dans les documents a échoué : ${errorMessage(error)}`);
      }
      const { verdict } = await this.verified(
        rt,
        1,
        () => rt.step(1, { input: C.analysis.answerIn, output: C.analysis.answerOut }, { question: input.question, catalogue: input.catalogue, history: input.history, passages }, (t, i) => analysis.answer(t, i), (o) => (o.status === 'answered' ? 'Réponse rédigée' : o.status === 'off_topic' ? 'Hors sujet' : 'Information absente')),
        (answer) =>
          rt.step(
            2,
            { input: C.verification.answerIn, output: verdictSchema(zod.object({ status: zod.enum(['answered', 'not_found', 'off_topic']), answer: zod.string(), citations: zod.array(zod.looseObject({ chunkId: zod.string(), quote: zod.string() })) })) },
            { answer, passages, documentIds: job.documentIds },
            (t, i) => Promise.resolve(verification.verifyAnswer(t, i)),
            (v) => (v.output.status === 'answered' ? `${v.kept} citation(s) vérifiée(s)` : v.problems.length ? `Réponse écartée : ${v.problems[0]}` : 'Aucune affirmation à vérifier'),
          ),
        2,
      );
      const answered = verdict.output.status === 'answered' && !verdict.retry;
      const run = rt.finish(answered || verdict.problems.length === 0 ? 'done' : 'partial', { verified: answered });
      const output = answered ? verdict.output : { status: verdict.output.status === 'off_topic' ? ('off_topic' as const) : ('not_found' as const), answer: '', citations: [] };
      return {
        output: { ...(output as { status: 'answered' | 'not_found' | 'off_topic'; answer: string; citations: ChatCitation[] }), passages, mode: scoped.modes.has('hybrid') ? 'hybrid' : 'lexical' },
        run,
        rejected: verdict.rejected,
        problems: verdict.problems,
      };
    });
  }

  rewrite(job: JobContext, input: { passage: string; context: string; instruction: string; operation: TargetedOperation; documentText: string }): Promise<PipelineResult<{ rewritten: string; explanation: string }>> {
    const rt = this.start('correction', job);
    return this.guarded(job, rt, async () => {
      const correction = correctionAgent(this.env(job));
      const verification = verificationAgent(this.env(job));
      const { produced, verdict } = await this.verified(
        rt,
        0,
        () => rt.step(0, { input: C.correction.rewriteIn, output: C.correction.rewriteOut }, { passage: input.passage, context: input.context.slice(0, 4000), instruction: input.instruction, operation: input.operation }, (t, i) => correction.rewrite(t, i), () => 'Proposition rédigée'),
        (p) => rt.step(1, { input: C.verification.rewriteIn, output: verdictSchema(zod.object({ rewritten: zod.string() })) }, { passage: input.passage, rewritten: p.rewritten, operation: input.operation, documentText: input.documentText }, (t, i) => Promise.resolve(verification.verifyRewrite(t, i)), (v) => (v.retry ? `Rejetée : ${v.problems[0]}` : 'Faits, dates, chiffres et noms préservés')),
        1,
      );
      if (verdict.retry) throw new AppError('LLM_INVALID_RESPONSE', `La proposition a été écartée par la vérification (${verdict.problems[0] ?? 'faits modifiés'}). Reformulez votre demande.`);
      const run = rt.finish('done', { verified: true });
      return { output: { rewritten: produced.rewritten, explanation: produced.explanation }, run, rejected: 0, problems: [] };
    });
  }

  report(job: JobContext, input: { sources: ReportSource[]; title?: string; instructions: string }): Promise<PipelineResult<ReportOutput>> {
    const rt = this.start('summary_structuring', job, undefined, { 0: 'Analyse (rapport)' });
    return this.guarded(job, rt, async () => {
      const analysis = analysisAgent(this.env(job));
      const verification = verificationAgent(this.env(job));
      const produced = await rt.step(0, { input: C.analysis.reportIn, output: C.analysis.reportOut }, { sources: input.sources, ...(input.title ? { title: input.title } : {}), instructions: input.instructions }, (t, i) => analysis.report(t, i), (o) => `${o.sections.length} section(s)`);
      const verdict = await rt.step(1, { input: C.verification.reportIn, output: verdictSchema(ReportOutputSchema) }, { report: produced, sources: input.sources }, (t, i) => Promise.resolve(verification.verifyReport(t, { report: i.report, sources: input.sources })), describeVerdict);
      const run = rt.finish('done', { verified: true });
      return { output: verdict.output as ReportOutput, run, rejected: verdict.rejected, problems: verdict.problems };
    });
  }

  reportSection(job: JobContext, input: { sources: ReportSource[]; title: string; instructions: string; query: string }): Promise<PipelineResult<ReportItem[]>> {
    const rt = this.start('question', job, this.searcherFor(job), { 1: 'Analyse (section)' });
    return this.guarded(job, rt, async () => {
      const analysis = analysisAgent(this.env(job));
      const verification = verificationAgent(this.env(job));
      const found = await rt.step(0, { input: C.retrieval.searchIn, output: C.retrieval.searchOut }, { queries: [input.query], k: 8 }, (t, i) => retrievalAgent().search(t, i), (o) => `${o.results[0]?.passages.length ?? 0} passage(s) retrouvé(s)`);
      const passages = found.results.flatMap((r) => r.passages);
      const paragraphs = await rt.step(1, { input: C.analysis.sectionIn, output: C.analysis.sectionOut }, { sources: input.sources, title: input.title, instructions: input.instructions, passages }, (t, i) => analysis.reportSection(t, i), (o) => `${o.length} paragraphe(s)`);
      const verdict = await rt.step(2, { input: C.verification.paragraphsIn, output: verdictSchema(ReportParagraphsSchema) }, { paragraphs, sources: input.sources }, (t, i) => Promise.resolve(verification.verifyParagraphs(t, { paragraphs: i.paragraphs as ReportItem[], sources: input.sources })), describeVerdict);
      const run = rt.finish('done', { verified: true });
      return { output: verdict.output as ReportItem[], run, rejected: 0, problems: [] };
    });
  }
}

