import type { z } from 'zod';
import { AppError, errorMessage, toAppError } from '../errors.js';
import { estimateTokens, type CompletionOptions, type LLMMessage, type LLMProvider } from '../llm/provider.js';
import type { AgentRole, PipelineKind, PipelineRun, PipelineStep } from '../types.js';
import { newId, shortId } from '../util/ids.js';
import { logger } from '../util/logger.js';
import { AGENT_TOOLS, PIPELINES, ROLE_LABEL, type Passage, type Tool } from './contracts.js';

export interface PipelineLimits {
  maxSteps: number;
  maxAttempts: number;
  maxTokens: number;
  timeoutMs: number;
}

export const DEFAULT_LIMITS: PipelineLimits = { maxSteps: 12, maxAttempts: 2, maxTokens: 3_000_000, timeoutMs: 1_800_000 };

export type Searcher = (query: string, k: number) => Promise<Passage[]>;

export interface AgentTools {
  readonly role: AgentRole;
  readonly llm: LLMProvider;
  readonly search: Searcher;
  readonly signal: AbortSignal;
}

export interface RuntimeOptions {
  kind: PipelineKind;
  llm: LLMProvider;
  limits: PipelineLimits;
  searcher?: Searcher;
  publish?: (run: PipelineRun) => void;
  labels?: Partial<Record<number, string>>;
  meta?: { jobId?: string; documentId?: string; reportId?: string; userId?: string };
}

type StopReason = 'cancelled' | 'timeout' | 'limit';

const STOP_ERRORS: Record<StopReason, () => AppError> = {
  cancelled: () => new AppError('CANCELLED', 'Traitement annulé par l’utilisateur.'),
  timeout: () => new AppError('TASK_TIMEOUT', 'Délai maximal du traitement dépassé : le traitement a été interrompu.'),
  limit: () => new AppError('TASK_LIMIT', 'Budget maximal de jetons du traitement atteint : le traitement a été interrompu.'),
};

class ScopedLLM implements LLMProvider {
  constructor(
    private readonly inner: LLMProvider,
    private readonly runtime: PipelineRuntime,
    private readonly account: (tokens: number) => void,
  ) {}

  get name(): string {
    return this.inner.name;
  }
  get model(): string {
    return this.inner.model;
  }
  get configured(): boolean {
    return this.inner.configured;
  }

  async complete(messages: LLMMessage[], options: CompletionOptions = {}): Promise<string> {
    const input = estimateTokens(messages);
    this.runtime.reserve(input + (options.maxTokens ?? 0));
    try {
      const content = await this.runtime.race(this.inner.complete(messages, { ...options, signal: this.runtime.signal }));
      this.account(input + Math.ceil(content.length / 3));
      return content;
    } catch (error) {
      this.account(input);
      throw error;
    }
  }
}

export class PipelineRuntime {
  readonly run: PipelineRun;
  private readonly controller = new AbortController();
  private stopReason: StopReason | null = null;
  private executions = 0;
  private readonly timer: ReturnType<typeof setTimeout>;
  private readonly startedMs = Date.now();

  constructor(private readonly opts: RuntimeOptions) {
    const roles = PIPELINES[opts.kind];
    this.run = {
      id: newId(),
      kind: opts.kind,
      status: 'running',
      verified: false,
      tokens: 0,
      startedAt: new Date().toISOString(),
      steps: roles.map(
        (role, index): PipelineStep => ({ id: shortId('stp'), role, label: opts.labels?.[index] ?? ROLE_LABEL[role], status: 'pending', attempts: 0, tokens: 0 }),
      ),
    };
    this.timer = setTimeout(() => this.stop('timeout'), opts.limits.timeoutMs);
    this.timer.unref?.();
    this.publish();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get stopped(): boolean {
    return this.stopReason !== null;
  }

  stop(reason: StopReason): void {
    if (this.stopReason) return;
    this.stopReason = reason;
    this.controller.abort();
  }

  cancel(): void {
    this.stop('cancelled');
  }

  guard(): void {
    if (this.stopReason) throw STOP_ERRORS[this.stopReason]();
  }

  reserve(tokens: number): void {
    this.guard();
    if (this.run.tokens + tokens > this.opts.limits.maxTokens) {
      this.stop('limit');
      this.guard();
    }
  }

  race<T>(promise: Promise<T>): Promise<T> {
    if (this.stopReason) {
      promise.catch(() => undefined);
      return Promise.reject(STOP_ERRORS[this.stopReason]());
    }
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(STOP_ERRORS[this.stopReason ?? 'cancelled']());
      this.controller.signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (value) => {
          this.controller.signal.removeEventListener('abort', onAbort);
          if (this.stopReason) reject(STOP_ERRORS[this.stopReason]());
          else resolve(value);
        },
        (error) => {
          this.controller.signal.removeEventListener('abort', onAbort);
          reject(this.stopReason ? STOP_ERRORS[this.stopReason]() : error);
        },
      );
    });
  }

  toolsFor(index: number): AgentTools {
    const step = this.run.steps[index];
    const role = step.role;
    const granted = AGENT_TOOLS[role];
    const deny = (tool: Tool): never => {
      throw new AppError('FORBIDDEN', `L’agent ${ROLE_LABEL[role]} n’a pas accès à l’outil « ${tool} ».`);
    };
    const account = (tokens: number) => {
      step.tokens += tokens;
      this.run.tokens += tokens;
    };
    const llm = new ScopedLLM(this.opts.llm, this, account);
    const searcher = this.opts.searcher;
    const search: Searcher = async (query, k) => {
      if (!searcher) throw new AppError('RETRIEVAL_FAILED', 'Index de recherche indisponible pour ce traitement.');
      return this.race(searcher(query, k));
    };
    const signal = this.controller.signal;
    return Object.freeze({
      role,
      signal,
      get llm(): LLMProvider {
        return granted.includes('llm') ? llm : deny('llm');
      },
      get search(): Searcher {
        return granted.includes('index') ? search : deny('index');
      },
    });
  }

  canRetry(index: number): boolean {
    return !this.stopped && this.run.steps[index].attempts < this.opts.limits.maxAttempts && this.executions < this.opts.limits.maxSteps;
  }

  async step<I, O>(
    index: number,
    contract: { input: z.ZodTypeAny; output: z.ZodTypeAny },
    rawInput: I,
    work: (tools: AgentTools, input: I) => Promise<O>,
    describe?: (output: O) => string | undefined,
  ): Promise<O> {
    const step = this.run.steps[index];
    if (!step) throw new AppError('INTERNAL', 'Étape de pipeline inconnue.');
    const parsedInput = contract.input.safeParse(rawInput);
    if (!parsedInput.success) {
      this.fail(index, new AppError('INTERNAL', `Contrat d’entrée invalide pour l’agent ${ROLE_LABEL[step.role]}.`));
      throw new AppError('INTERNAL', `Contrat d’entrée invalide pour l’agent ${ROLE_LABEL[step.role]}.`, { issues: parsedInput.error.issues.length });
    }
    let lastProblem = '';
    for (;;) {
      try {
        this.guard();
        if (this.executions >= this.opts.limits.maxSteps) {
          this.stop('limit');
          throw new AppError('TASK_LIMIT', 'Nombre maximal d’étapes du traitement atteint.');
        }
        if (step.attempts >= this.opts.limits.maxAttempts) {
          throw new AppError('LLM_INVALID_RESPONSE', `L’agent ${ROLE_LABEL[step.role]} n’a pas produit de résultat valide après ${step.attempts} tentative(s)${lastProblem ? ` (${lastProblem})` : ''}.`);
        }
        this.executions++;
        step.attempts++;
        step.status = 'running';
        step.startedAt ??= new Date().toISOString();
        delete step.error;
        this.publish();
        const started = Date.now();
        const output = await this.race(work(this.toolsFor(index), parsedInput.data as I));
        const parsed = contract.output.safeParse(output);
        if (!parsed.success) {
          lastProblem = `sortie non conforme au contrat (${parsed.error.issues.length} écart(s))`;
          logger.warn('pipeline.contract_violation', { ...this.logMeta(index), issues: parsed.error.issues.length });
          continue;
        }
        step.status = 'done';
        step.finishedAt = new Date().toISOString();
        step.durationMs = (step.durationMs ?? 0) + (Date.now() - started);
        const result = parsed.data as O;
        const detail = describe?.(result);
        if (detail) step.detail = detail;
        this.log(index, 'done');
        this.publish();
        return result;
      } catch (error) {
        const appError = toAppError(error, 'LLM_ERROR');
        if (appError.code === 'LLM_INVALID_RESPONSE' && step.attempts < this.opts.limits.maxAttempts && !this.stopped) {
          lastProblem = appError.message;
          logger.warn('pipeline.retry', { ...this.logMeta(index), code: appError.code });
          continue;
        }
        this.fail(index, appError);
        throw appError;
      }
    }
  }

  reopen(index: number): void {
    const step = this.run.steps[index];
    step.status = 'pending';
    delete step.finishedAt;
    this.publish();
  }

  skip(index: number, detail: string): void {
    const step = this.run.steps[index];
    if (step.status === 'done' || step.status === 'failed') return;
    step.status = 'skipped';
    step.detail = detail;
    this.log(index, 'skipped');
    this.publish();
  }

  note(index: number, detail: string): void {
    this.run.steps[index].detail = detail;
    this.publish();
  }

  private fail(index: number, error: AppError): void {
    const step = this.run.steps[index];
    step.status = error.code === 'CANCELLED' ? 'cancelled' : 'failed';
    step.error = error.message;
    step.finishedAt = new Date().toISOString();
    this.log(index, step.status, error.code);
    for (const later of this.run.steps.slice(index + 1)) {
      if (later.status === 'pending') later.status = error.code === 'CANCELLED' ? 'cancelled' : 'skipped';
    }
    this.publish();
  }

  finish(status: Exclude<PipelineRun['status'], 'running'>, options: { verified?: boolean; error?: string } = {}): PipelineRun {
    clearTimeout(this.timer);
    const final = this.stopReason === 'cancelled' ? 'cancelled' : status;
    this.run.status = final;
    this.run.verified = final !== 'failed' && final !== 'cancelled' && Boolean(options.verified);
    this.run.finishedAt = new Date().toISOString();
    if (options.error) this.run.error = options.error;
    for (const step of this.run.steps) {
      if (step.status === 'pending' || step.status === 'running') step.status = final === 'cancelled' ? 'cancelled' : 'skipped';
    }
    logger.info('pipeline.finished', {
      pipelineId: this.run.id,
      kind: this.run.kind,
      ...this.opts.meta,
      status: final,
      verified: this.run.verified,
      durationMs: Date.now() - this.startedMs,
      tokens: this.run.tokens,
      executions: this.executions,
    });
    this.publish();
    return this.run;
  }

  private logMeta(index: number) {
    const step = this.run.steps[index];
    return { pipelineId: this.run.id, kind: this.run.kind, ...this.opts.meta, agent: step.role, step: index, attempt: step.attempts };
  }

  private log(index: number, status: string, code?: string): void {
    const step = this.run.steps[index];
    logger.info('pipeline.step', { ...this.logMeta(index), status, durationMs: step.durationMs ?? 0, tokens: step.tokens, ...(code ? { code } : {}) });
  }

  private publish(): void {
    if (!this.opts.publish) return;
    try {
      this.opts.publish(structuredClone(this.run));
    } catch (error) {
      logger.warn('pipeline.publish_failed', { pipelineId: this.run.id, error: errorMessage(error) });
    }
  }
}
