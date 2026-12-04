import { describe, expect, it } from 'vitest';
import { ConcurrencyLimitedProvider, OpenAICompatibleProvider, parseWaitMs, TokenBudget } from '../src/llm/provider.js';

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

function fakeFetch(replies: Reply[]) {
  const requests: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    const r = replies.shift() ?? { status: 500 };
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

const ok = (content: string): Reply => ({ status: 200, body: { choices: [{ message: { content } }] } });
const provider = (fetchImpl: typeof fetch, apiKey = 'gsk_test') =>
  new OpenAICompatibleProvider({ apiKey, baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', fastModel: 'openai/gpt-oss-20b', timeoutMs: 2000, fetchImpl });

describe('Groq / OpenAI-compatible provider', () => {
  it('sends an authenticated JSON-mode chat completion request', async () => {
    const { impl, requests } = fakeFetch([ok('{"a":1}')]);
    const out = await provider(impl).complete([{ role: 'user', content: 'hi' }], { json: true, maxTokens: 50 });
    expect(out).toBe('{"a":1}');
    expect(requests[0].url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(requests[0].headers.authorization).toBe('Bearer gsk_test');
    expect(requests[0].body).toMatchObject({ model: 'openai/gpt-oss-120b', response_format: { type: 'json_object' }, reasoning_effort: 'low', max_tokens: 50 + 1024 });
  });

  it('uses the fast model for map steps', async () => {
    const { impl, requests } = fakeFetch([ok('x')]);
    await provider(impl).complete([{ role: 'user', content: 'hi' }], { tier: 'fast' });
    expect(requests[0].body.model).toBe('openai/gpt-oss-20b');
  });

  it('retries after a 429 honouring Retry-After, then succeeds', async () => {
    const { impl, requests } = fakeFetch([{ status: 429, headers: { 'retry-after': '0.05' } }, ok('done')]);
    await expect(provider(impl).complete([{ role: 'user', content: 'x' }])).resolves.toBe('done');
    expect(requests).toHaveLength(2);
  });

  it('explains a retired or unknown model (HTTP 404) without retrying', async () => {
    const { impl, requests } = fakeFetch([{ status: 404, body: { error: { code: 'model_not_found' } } }]);
    await expect(provider(impl).complete([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ code: 'LLM_ERROR', message: expect.stringMatching(/openai\/gpt-oss-120b.*GROQ_MODEL/s) });
    expect(requests).toHaveLength(1);
  });

  it('reports authentication failures without retrying', async () => {
    const { impl, requests } = fakeFetch([{ status: 401, body: { error: 'invalid key' } }]);
    await expect(provider(impl).complete([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ code: 'LLM_ERROR', message: expect.stringMatching(/GROQ_API_KEY/) });
    expect(requests).toHaveLength(1);
  });

  it('rejects empty completions as invalid responses', async () => {
    const { impl } = fakeFetch([{ status: 200, body: { choices: [{ message: { content: '' } }] } }]);
    await expect(provider(impl).complete([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ code: 'LLM_INVALID_RESPONSE' });
  });

  it('refuses to call the API without a key', async () => {
    const { impl, requests } = fakeFetch([]);
    await expect(provider(impl, '').complete([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ code: 'LLM_NOT_CONFIGURED' });
    expect(requests).toHaveLength(0);
  });

  it('surfaces network interruptions as LLM errors after retries', async () => {
    const failing = (async () => {
      throw new TypeError('fetch failed: ECONNRESET');
    }) as unknown as typeof fetch;
    const p = new OpenAICompatibleProvider({ apiKey: 'k', baseUrl: 'http://x', model: 'm', fastModel: 'f', timeoutMs: 1000, maxRetries: 0, fetchImpl: failing });
    await expect(p.complete([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ code: 'LLM_ERROR', message: expect.stringMatching(/ECONNRESET/) });
  });

  it('caps concurrent requests across tasks', async () => {
    let active = 0;
    let peak = 0;
    const inner = {
      name: 't',
      model: 'm',
      configured: true,
      complete: async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 20));
        active--;
        return 'ok';
      },
    };
    const limited = new ConcurrencyLimitedProvider(inner, 2);
    await Promise.all(Array.from({ length: 7 }, () => limited.complete([])));
    expect(peak).toBe(2);
  });
});

describe('gestion du débit Groq', () => {
  const opts = (fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) =>
    new OpenAICompatibleProvider({ apiKey: 'k', baseUrl: 'http://x', model: 'openai/gpt-oss-120b', fastModel: 'openai/gpt-oss-20b', timeoutMs: 2000, fetchImpl, ...extra });

  it('lit les délais d’attente de Groq dans les en-têtes et le message', () => {
    expect(parseWaitMs(new Headers({ 'retry-after': '2' }), '')).toBe(2000);
    expect(parseWaitMs(new Headers({ 'x-ratelimit-reset-tokens': '1m2.5s' }), '')).toBe(62_500);
    expect(parseWaitMs(new Headers(), 'Please try again in 7.66s. Visit ...')).toBeCloseTo(7660);
    expect(parseWaitMs(new Headers({ 'x-ratelimit-reset-tokens': '250ms' }), '')).toBe(250);
    expect(parseWaitMs(new Headers(), 'nothing')).toBeNull();
  });

  it('réduit max_tokens pour tenir dans la limite de jetons par minute', async () => {
    const { impl, requests } = fakeFetch([ok('x')]);
    await opts(impl, { tokensPerMinute: 8000 }).complete([{ role: 'user', content: 'a'.repeat(15000) }], { maxTokens: 3500 });
    const sent = requests[0].body.max_tokens as number;
    expect(sent).toBeLessThan(3500 + 1024);
    expect(sent + 5000).toBeLessThanOrEqual(8000);
  });

  it('adopte la limite annoncée par Groq dans x-ratelimit-limit-tokens', async () => {
    const { impl, requests } = fakeFetch([{ ...ok('x'), headers: { 'x-ratelimit-limit-tokens': '250000' } }, ok('y')]);
    const p = opts(impl, { tokensPerMinute: 8000 });
    await p.complete([{ role: 'user', content: 'a'.repeat(15000) }], { maxTokens: 3500 });
    await p.complete([{ role: 'user', content: 'a'.repeat(15000) }], { maxTokens: 3500 });
    expect(requests[1].body.max_tokens).toBe(3500 + 1024);
  });

  it('attend puis bascule sur le modèle rapide si le modèle principal reste limité', async () => {
    const limited = { status: 429, headers: { 'retry-after': '0.01' }, body: { error: { message: 'Rate limit reached on tokens per minute (TPM)' } } };
    const { impl, requests } = fakeFetch([limited, limited, limited, ok('rapide')]);
    await expect(opts(impl, { rateLimitRetries: 2 }).complete([{ role: 'user', content: 'x' }])).resolves.toBe('rapide');
    expect(requests.map((r) => r.body.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-120b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  });

  it('signale clairement un quota quotidien épuisé sans insister', async () => {
    const { impl, requests } = fakeFetch([{ status: 429, body: { error: { message: 'Rate limit reached on tokens per day (TPD): Limit 200000' } } }]);
    await expect(opts(impl).complete([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ code: 'RATE_LIMITED', message: expect.stringMatching(/quota quotidien/) });
    expect(requests).toHaveLength(1);
  });

  it('fait patienter les requêtes qui dépasseraient le budget de la minute', async () => {
    let now = 0;
    const budget = new TokenBudget(1000, () => now, () => new Promise((r) => setTimeout(r, 5)));
    await budget.reserve('m', 800);
    let granted = false;
    const pending = budget.reserve('m', 400).then(() => (granted = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(granted).toBe(false);
    now = 61_000;
    await pending;
    expect(granted).toBe(true);
  });
});
