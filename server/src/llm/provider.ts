import { AppError, errorMessage } from '../errors.js';
import { sleep } from '../util/concurrency.js';
import { logger } from '../util/logger.js';

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionOptions {
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  tier?: 'main' | 'fast';
  purpose?: string;
  signal?: AbortSignal;
}

export const isReasoningModel = (model: string): boolean => /gpt-oss|qwen3|deepseek-r1|reason/i.test(model);

export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  readonly configured: boolean;
  complete(messages: LLMMessage[], options?: CompletionOptions): Promise<string>;
}

export interface OpenAICompatibleOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  fastModel: string;
  timeoutMs: number;
  maxRetries?: number;
  rateLimitRetries?: number;
  tokensPerMinute?: number;
  fetchImpl?: typeof fetch;
}

const REASONING_HEADROOM = 1024;
const MIN_COMPLETION_TOKENS = 512;
const MAX_RATE_LIMIT_WAIT_MS = 65_000;
const WINDOW_MS = 60_000;

export const estimateTokens = (messages: LLMMessage[]): number => messages.reduce((n, m) => n + Math.ceil(m.content.length / 3) + 8, 16);

export function parseWaitMs(headers: Headers, detail: string): number | null {
  const candidates: number[] = [];
  const retryAfter = Number(headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) candidates.push(retryAfter * 1000);
  for (const raw of [headers.get('x-ratelimit-reset-tokens'), headers.get('x-ratelimit-reset-requests'), /try again in ([0-9hms.]+)/i.exec(detail)?.[1] ?? null]) {
    if (!raw) continue;
    const parts = [...raw.matchAll(/([0-9.]+)(ms|h|m|s)/g)];
    if (!parts.length) continue;
    const unit: Record<string, number> = { h: 3_600_000, m: 60_000, s: 1000, ms: 1 };
    candidates.push(parts.reduce((t, [, v, u]) => t + Number(v) * unit[u], 0));
  }
  return candidates.length ? Math.max(...candidates) : null;
}

interface Reservation {
  at: number;
  tokens: number;
}

export class TokenBudget {
  private readonly windows = new Map<string, Reservation[]>();
  private readonly limits = new Map<string, number>();
  private readonly blockedUntil = new Map<string, number>();

  constructor(
    private readonly defaultLimit: number,
    private readonly now: () => number = Date.now,
    private readonly wait: (ms: number) => Promise<void> = sleep,
  ) {}

  limitFor(model: string): number {
    return this.limits.get(model) ?? this.defaultLimit;
  }

  learn(model: string, headers: Headers): void {
    const limit = Number(headers.get('x-ratelimit-limit-tokens'));
    if (Number.isFinite(limit) && limit > 0) this.limits.set(model, limit);
  }

  block(model: string, ms: number): void {
    this.blockedUntil.set(model, Math.max(this.blockedUntil.get(model) ?? 0, this.now() + ms));
  }

  private used(model: string): number {
    const list = (this.windows.get(model) ?? []).filter((r) => this.now() - r.at < WINDOW_MS);
    this.windows.set(model, list);
    return list.reduce((n, r) => n + r.tokens, 0);
  }

  async reserve(model: string, tokens: number): Promise<Reservation> {
    for (;;) {
      const limit = this.limitFor(model);
      const blocked = (this.blockedUntil.get(model) ?? 0) - this.now();
      if (blocked > 0) {
        await this.wait(Math.min(blocked, MAX_RATE_LIMIT_WAIT_MS));
        continue;
      }
      const used = this.used(model);
      if (limit <= 0 || used === 0 || used + tokens <= limit) {
        const reservation = { at: this.now(), tokens };
        this.windows.get(model)!.push(reservation);
        return reservation;
      }
      const oldest = this.windows.get(model)![0];
      const wait = Math.max(50, WINDOW_MS - (this.now() - oldest.at) + 50);
      logger.info('llm.token_budget_wait', { model, waitMs: wait, used, limit });
      await this.wait(Math.min(wait, WINDOW_MS));
    }
  }
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly name = 'groq';
  readonly model: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly rateLimitRetries: number;
  private readonly budget: TokenBudget;

  constructor(private readonly opts: OpenAICompatibleOptions) {
    this.model = opts.model;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.maxRetries = opts.maxRetries ?? 4;
    this.rateLimitRetries = opts.rateLimitRetries ?? 6;
    this.budget = new TokenBudget(opts.tokensPerMinute ?? 0);
  }

  get configured(): boolean {
    return this.opts.apiKey.length > 0;
  }

  async complete(messages: LLMMessage[], options: CompletionOptions = {}): Promise<string> {
    if (!this.configured) {
      throw new AppError(
        'LLM_NOT_CONFIGURED',
        "Aucune clé d'API LLM n'est configurée. Renseignez GROQ_API_KEY dans le fichier .env du serveur puis redémarrez-le.",
      );
    }
    const primary = options.tier === 'fast' ? this.opts.fastModel : this.opts.model;
    try {
      return await this.completeWith(primary, messages, options);
    } catch (error) {
      if (error instanceof AppError && error.code === 'RATE_LIMITED' && primary !== this.opts.fastModel && !(error.details as { daily?: boolean } | undefined)?.daily) {
        logger.warn('llm.fallback_fast_model', { from: primary, to: this.opts.fastModel, purpose: options.purpose });
        return this.completeWith(this.opts.fastModel, messages, options);
      }
      throw error;
    }
  }

  private completionBudget(model: string, messages: LLMMessage[], requested: number): number {
    const limit = this.budget.limitFor(model);
    if (limit <= 0) return requested;
    const room = limit - estimateTokens(messages) - 256;
    return Math.max(MIN_COMPLETION_TOKENS, Math.min(requested, room));
  }

  private async completeWith(model: string, messages: LLMMessage[], options: CompletionOptions): Promise<string> {
    const reasoning = isReasoningModel(model);
    let maxTokens = (options.maxTokens ?? 2048) + (reasoning ? REASONING_HEADROOM : 0);
    let attempt = 0;
    let limited = 0;
    let shrunk = false;
    for (;;) {
      attempt++;
      maxTokens = this.completionBudget(model, messages, maxTokens);
      const body = {
        model,
        messages,
        temperature: options.temperature ?? 0.1,
        max_tokens: maxTokens,
        ...(reasoning ? { reasoning_effort: 'low', include_reasoning: false } : {}),
        ...(options.json ? { response_format: { type: 'json_object' } } : {}),
      };
      const reservation = await this.budget.reserve(model, estimateTokens(messages) + maxTokens);
      if (options.signal?.aborted) throw new AppError('CANCELLED', 'Traitement annulé.');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs);
      const relay = () => controller.abort();
      options.signal?.addEventListener('abort', relay, { once: true });
      const started = Date.now();
      try {
        const res = await this.fetchImpl(`${this.opts.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${this.opts.apiKey}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        this.budget.learn(model, res.headers);
        if (res.status === 401 || res.status === 403) {
          throw new AppError('LLM_ERROR', "La clé d'API LLM est refusée par le fournisseur (401/403). Vérifiez GROQ_API_KEY.");
        }
        if (res.status === 429) {
          const detail = await res.text().catch(() => '');
          const daily = /per day|\bTPD\b|\bRPD\b/i.test(detail);
          const waitMs = parseWaitMs(res.headers, detail) ?? Math.min(2000 * 2 ** limited, 30_000);
          limited++;
          if (daily || limited > this.rateLimitRetries || waitMs > MAX_RATE_LIMIT_WAIT_MS * 2) {
            throw new AppError(
              'RATE_LIMITED',
              daily
                ? `Le quota quotidien Groq du modèle « ${model} » est épuisé. Réessayez plus tard, ou choisissez un autre modèle dans GROQ_MODEL / GROQ_FAST_MODEL.`
                : `Limite de débit Groq atteinte pour le modèle « ${model} » malgré plusieurs attentes. Patientez une minute puis relancez ; avec le palier gratuit, évitez de lancer plusieurs traitements en même temps.`,
              { status: 429, daily, detail: detail.slice(0, 300) },
            );
          }
          this.budget.block(model, waitMs);
          logger.warn('llm.rate_limited', { model, attempt: limited, waitMs, purpose: options.purpose });
          continue;
        }
        if (res.status >= 500) {
          const detail = await res.text().catch(() => '');
          if (attempt > this.maxRetries) {
            throw new AppError('LLM_ERROR', `Le fournisseur LLM est indisponible (HTTP ${res.status}).`, { status: res.status, detail: detail.slice(0, 300) });
          }
          const waitMs = Math.min(1000 * 2 ** attempt, 20_000);
          logger.warn('llm.retry', { status: res.status, attempt, waitMs, purpose: options.purpose });
          await sleep(waitMs);
          continue;
        }
        if (res.status === 404) {
          const detail = await res.text().catch(() => '');
          throw new AppError(
            'LLM_ERROR',
            `Le modèle « ${model} » est introuvable chez le fournisseur (HTTP 404) : il n'existe pas ou a été retiré. ` +
              `Choisissez un identifiant actuel sur https://console.groq.com/docs/models, mettez à jour ${model === this.opts.fastModel ? 'GROQ_FAST_MODEL' : 'GROQ_MODEL'} dans .env puis redémarrez le serveur.`,
            { status: 404, detail: detail.slice(0, 500) },
          );
        }
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          if (res.status === 413 && !shrunk && /rate_limit|too large|tokens per minute/i.test(detail)) {
            shrunk = true;
            maxTokens = Math.max(MIN_COMPLETION_TOKENS, Math.floor(maxTokens / 2));
            logger.warn('llm.request_too_large', { model, maxTokens, purpose: options.purpose });
            continue;
          }
          if (res.status === 400 && options.json && /json_validate_failed|failed_generation/.test(detail) && attempt <= 2) {
            logger.warn('llm.json_validate_failed', { attempt, purpose: options.purpose });
            continue;
          }
          if (res.status === 413) {
            throw new AppError('LLM_ERROR', `La requête dépasse la limite de jetons par minute du modèle « ${model} » (HTTP 413). Utilisez un document plus court ou un modèle avec une limite plus élevée.`, { detail: detail.slice(0, 500) });
          }
          throw new AppError('LLM_ERROR', `Requête LLM refusée (HTTP ${res.status}).`, { detail: detail.slice(0, 500) });
        }
        const data = (await res.json()) as { choices?: { message?: { content?: string | null } }[]; usage?: { total_tokens?: number } };
        if (typeof data.usage?.total_tokens === 'number') reservation.tokens = data.usage.total_tokens;
        const content = data.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || content.trim() === '') {
          throw new AppError('LLM_INVALID_RESPONSE', 'Le modèle a renvoyé une réponse vide.');
        }
        logger.debug('llm.ok', { model, ms: Date.now() - started, purpose: options.purpose, chars: content.length });
        return content;
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (options.signal?.aborted) throw new AppError('CANCELLED', 'Traitement annulé.');
        const aborted = (error as { name?: string })?.name === 'AbortError';
        if (attempt > this.maxRetries) {
          throw new AppError(
            'LLM_ERROR',
            aborted
              ? `Le fournisseur LLM n'a pas répondu dans le délai imparti (${Math.round(this.opts.timeoutMs / 1000)} s).`
              : `Connexion au fournisseur LLM impossible : ${errorMessage(error)}`,
          );
        }
        logger.warn('llm.network_retry', { attempt, aborted, purpose: options.purpose });
        await sleep(Math.min(1000 * 2 ** attempt, 15_000));
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', relay);
      }
    }
  }
}

export class ConcurrencyLimitedProvider implements LLMProvider {
  private active = 0;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly inner: LLMProvider, private readonly limit: number) {}

  get name(): string {
    return this.inner.name;
  }
  get model(): string {
    return this.inner.model;
  }
  get configured(): boolean {
    return this.inner.configured;
  }

  async complete(messages: LLMMessage[], options?: CompletionOptions): Promise<string> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
    if (options?.signal?.aborted) {
      this.active--;
      this.queue.shift()?.();
      throw new AppError('CANCELLED', 'Traitement annulé.');
    }
    try {
      return await this.inner.complete(messages, options);
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}
