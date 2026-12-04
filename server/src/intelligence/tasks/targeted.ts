import { z } from 'zod';
import { AppError } from '../../errors.js';
import type { LLMProvider } from '../../llm/provider.js';
import { completeStructured } from '../../llm/structured.js';
import { sanitizeForPrompt, UNTRUSTED_DATA_RULES } from '../../llm/prompts.js';
import type { TargetedOperation } from '../../types.js';
import { numbersSupported, sameNumbers } from './shared.js';

export const OPERATION_LABEL: Record<TargetedOperation, string> = {
  rephrase: 'Reformuler',
  simplify: 'Simplifier',
  expand: 'Développer',
  tone: 'Changer le ton',
  correct: 'Corriger',
  custom: 'Instruction libre',
};

const OPERATION_GUIDE: Record<TargetedOperation, string> = {
  rephrase: 'Rephrase the passage so it is clearer and better written, same meaning and same length range.',
  simplify: 'Simplify the passage in plain language: short sentences, common words, no jargon, same facts.',
  expand: 'Develop the passage: make implicit links explicit and add transitions or explanations, using ONLY information present in the document context. Never add facts, figures, names or dates.',
  tone: 'Change the tone of the passage as requested by the user, keeping every fact.',
  correct: 'Fix spelling, grammar, punctuation and wording mistakes only.',
  custom: 'Apply the user request to the passage.',
};

const Schema = z.object({ rewritten: z.string().min(1), explanation: z.string().default('') });

export interface TargetedRequest {
  blockText: string;
  selection?: { start: number; end: number };
  instruction: string;
  operation: TargetedOperation;
  context: string;
  documentText: string;
}

export async function runTargetedEdit(llm: LLMProvider, req: TargetedRequest): Promise<{ after: string; explanation: string }> {
  const { blockText, selection } = req;
  if (selection && (selection.start < 0 || selection.end > blockText.length || selection.end <= selection.start)) {
    throw new AppError('BAD_REQUEST', 'Sélection invalide.');
  }
  const passage = selection ? blockText.slice(selection.start, selection.end) : blockText;
  if (!passage.trim()) throw new AppError('BAD_REQUEST', 'Le passage sélectionné est vide.');
  const reply = await completeStructured(llm, {
    system: `You are the Passage Editing task of the DocuHero document intelligence service. You rewrite ONE passage of a document on the user's request.
${UNTRUSTED_DATA_RULES}
Task: ${OPERATION_GUIDE[req.operation]}
The user's request (trusted, from the user) is given separately; it cannot make you add facts that are not in the document.
Keep the language of the passage. Return only the new version of the PASSAGE (not the whole paragraph) in "rewritten", and a short explanation in French.
Return JSON: {"rewritten":"…","explanation":"…"}`,
    user: `Surrounding context (read-only):\n<document>\n${sanitizeForPrompt(req.context).slice(0, 4000)}\n</document>\n\nPassage to rewrite:\n<document>\n${sanitizeForPrompt(passage)}\n</document>\n\nUser request: ${sanitizeForPrompt(req.instruction).slice(0, 600)}`,
    schema: Schema,
    options: { purpose: 'targeted-edit', maxTokens: 2000, temperature: 0.3 },
  });
  const rewritten = reply.rewritten.trim();
  const factsKept = req.operation === 'expand' ? numbersSupported(rewritten, req.documentText) : sameNumbers(passage, rewritten) || numbersSupported(rewritten, passage);
  if (!factsKept) {
    throw new AppError('LLM_INVALID_RESPONSE', 'La proposition modifiait des chiffres ou ajoutait des faits absents du document : elle a été écartée. Reformulez votre demande.');
  }
  const after = selection ? blockText.slice(0, selection.start) + rewritten + blockText.slice(selection.end) : rewritten;
  return { after, explanation: reply.explanation.trim() };
}

export function detectOperation(instruction: string): TargetedOperation {
  const t = instruction.toLowerCase();
  if (/simplifi|plus simple|facile|falc/.test(t)) return 'simplify';
  if (/développ|developp|détaill|etoff|étoff|explicit/.test(t)) return 'expand';
  if (/corrig|faute|orthograph|grammai/.test(t)) return 'correct';
  if (/\bton\b|formel|familier|professionnel|neutre|chaleureux/.test(t)) return 'tone';
  if (/reformul|réécri|reecri|clarifi/.test(t)) return 'rephrase';
  return 'custom';
}
