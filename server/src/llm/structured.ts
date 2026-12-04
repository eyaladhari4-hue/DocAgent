import type { z } from 'zod';
import { AppError } from '../errors.js';
import { logger } from '../util/logger.js';
import type { CompletionOptions, LLMMessage, LLMProvider } from './provider.js';

export function extractJson(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(text);
  } catch {
  }
  const start = text.search(/[{[]/);
  if (start === -1) throw new SyntaxError('Aucun objet JSON dans la réponse.');
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        const candidate = text.slice(start, i + 1);
        try {
          return JSON.parse(candidate);
        } catch {
          return JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1'));
        }
      }
    }
  }
  throw new SyntaxError('JSON incomplet dans la réponse.');
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((i) => `- ${i.path.join('.') || '(racine)'} : ${i.message}`)
    .join('\n');
}

export interface StructuredCall<S extends z.ZodTypeAny> {
  system: string;
  user: string;
  schema: S;
  options?: CompletionOptions;
  repairs?: number;
}

export async function completeStructured<S extends z.ZodTypeAny>(llm: LLMProvider, call: StructuredCall<S>): Promise<z.infer<S>> {
  const messages: LLMMessage[] = [
    { role: 'system', content: call.system },
    { role: 'user', content: call.user },
  ];
  const repairs = call.repairs ?? 1;
  let lastProblem = '';
  for (let attempt = 0; attempt <= repairs; attempt++) {
    const raw = await llm.complete(messages, { ...call.options, json: true });
    let parsed: unknown;
    try {
      parsed = extractJson(raw);
    } catch (error) {
      lastProblem = `JSON invalide : ${(error as Error).message}`;
      logger.warn('llm.invalid_json', { purpose: call.options?.purpose, attempt });
      messages.push({ role: 'assistant', content: raw.slice(0, 4000) });
      messages.push({ role: 'user', content: 'Your previous reply was not valid JSON. Reply again with ONLY one valid JSON object that follows the required schema.' });
      continue;
    }
    const result = call.schema.safeParse(parsed);
    if (result.success) return result.data;
    lastProblem = describeIssues(result.error);
    logger.warn('llm.schema_mismatch', { purpose: call.options?.purpose, attempt, issues: result.error.issues.length });
    messages.push({ role: 'assistant', content: raw.slice(0, 4000) });
    messages.push({
      role: 'user',
      content: `Your JSON does not match the required schema:\n${lastProblem}\nReply again with ONLY the corrected JSON object.`,
    });
  }
  throw new AppError('LLM_INVALID_RESPONSE', 'Le modèle a renvoyé une réponse non conforme au schéma attendu.', { problem: lastProblem });
}
