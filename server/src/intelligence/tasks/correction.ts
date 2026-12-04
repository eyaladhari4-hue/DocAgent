import { z } from 'zod';
import { completeStructured } from '../../llm/structured.js';
import { languageInstruction, renderBlocks, withInstructions, UNTRUSTED_DATA_RULES } from '../../llm/prompts.js';
import { CHANGE_CATEGORIES, type Block, type Change, type ChangeCategory, type Tone } from '../../types.js';
import { settleLimit } from '../../util/concurrency.js';
import { shortId } from '../../util/ids.js';
import { anchorSnippet, clamp01, sameNumbers, splitIntoSections, type TaskContext } from './shared.js';

const CorrectionSchema = z.object({
  corrections: z
    .array(
      z.object({
        blockId: z.string(),
        original: z.string().min(1),
        corrected: z.string(),
        category: z.string(),
        explanation: z.string().default(''),
        confidence: z.union([z.number(), z.string()]).optional(),
      }),
    )
    .default([]),
});

const TONE_GUIDE: Record<Tone, string> = {
  formal: 'Target register: FORMAL and professional. Prefer precise, neutral, business-appropriate wording.',
  concise: 'Target register: CONCISE. Prefer removing redundancy, filler words and wordy constructions while keeping every fact.',
  creative: 'Target register: CREATIVE but professional. Prefer vivid, engaging wording while keeping every fact unchanged.',
};

const SYSTEM = (tone: Tone, lang: 'fr' | 'en') => `You are the Smart Correction task of the DocuHero document intelligence service, a meticulous copy-editor.
${UNTRUSTED_DATA_RULES}

TASK: find problems in the document blocks and propose minimal corrections:
spelling, grammar, punctuation, syntax, incorrect word usage, awkward or unclear sentences, unprofessional phrasing,
unnecessary repetition, redundant jargon, passive voice that hurts clarity, weak style, sentences that need reformulation for clarity.
${TONE_GUIDE[tone]}

STRICT RULES:
1. "original" MUST be copied character-for-character from ONE block (exact contiguous substring). Keep it minimal:
   the smallest span that contains the problem (a word, a phrase, at most one sentence).
2. "corrected" replaces exactly that span. Preserve meaning, facts, names, numbers, dates, amounts and units.
   Never invent or remove information. Never change a fact to make the text sound better.
3. Do not propose a change when the text is already correct. Do not touch headings unless they contain an error.
4. category is one of: ${CHANGE_CATEGORIES.join(', ')}.
5. explanation: one short sentence. confidence: number between 0 and 1.
6. ${languageInstruction(lang)}

Return JSON: {"corrections":[{"blockId":"b3","original":"…","corrected":"…","category":"grammar","explanation":"…","confidence":0.9}]}
Return {"corrections":[]} when nothing needs fixing.`;

function normalizeCategory(raw: string): ChangeCategory {
  const key = raw.toLowerCase().trim().replace(/[\s-]+/g, '_');
  if ((CHANGE_CATEGORIES as readonly string[]).includes(key)) return key as ChangeCategory;
  if (key.includes('spell') || key.includes('ortho')) return 'spelling';
  if (key.includes('punct')) return 'punctuation';
  if (key.includes('passive')) return 'passive_voice';
  if (key.includes('jargon') || key.includes('redund')) return 'redundant_jargon';
  if (key.includes('repet')) return 'repetition';
  if (key.includes('syntax') || key.includes('syntaxe')) return 'syntax';
  if (key.includes('reformul') || key.includes('rephras')) return 'reformulation';
  if (key.includes('style')) return 'style';
  if (key.includes('tone')) return 'tone_polish';
  if (key.includes('profession')) return 'professional_tone';
  if (key.includes('word') || key.includes('usage') || key.includes('vocab')) return 'word_usage';
  if (key.includes('clar') || key.includes('awkward') || key.includes('unclear')) return 'clarity';
  return 'grammar';
}

export function resolveOverlaps<T extends { blockId: string; start: number; end: number; confidence: number | null }>(items: T[]): T[] {
  const ranked = [...items].sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0) || a.end - a.start - (b.end - b.start));
  const kept: T[] = [];
  for (const item of ranked) {
    const clash = kept.some((k) => k.blockId === item.blockId && item.start < k.end && item.end > k.start);
    if (!clash) kept.push(item);
  }
  return kept.sort((a, b) => a.blockId.localeCompare(b.blockId, undefined, { numeric: true }) || a.start - b.start);
}

export function anchorCorrections(blocks: Block[], raw: z.infer<typeof CorrectionSchema>['corrections']): { changes: Change[]; dropped: number } {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const taken = new Map<string, Array<[number, number]>>();
  const changes: Change[] = [];
  let dropped = 0;
  const now = new Date().toISOString();
  for (const item of raw) {
    const block = byId.get(item.blockId.trim());
    const corrected = item.corrected;
    if (!block || corrected === item.original || corrected.trim() === item.original.trim()) {
      dropped++;
      continue;
    }
    if (!sameNumbers(item.original, corrected) || corrected.length > item.original.length * 3 + 60) {
      dropped++;
      continue;
    }
    const occurrenceKey = `${block.id}\u0000${item.original}`;
    const ranges = taken.get(occurrenceKey) ?? [];
    const hit = anchorSnippet(block.text, item.original, ranges);
    if (!hit) {
      dropped++;
      continue;
    }
    ranges.push(hit);
    taken.set(occurrenceKey, ranges);
    changes.push({
      id: shortId('chg'),
      source: 'correction',
      blockId: block.id,
      start: hit[0],
      end: hit[1],
      original: block.text.slice(hit[0], hit[1]),
      proposed: corrected,
      category: normalizeCategory(item.category),
      explanation: item.explanation.trim(),
      confidence: item.confidence === undefined ? null : clamp01(item.confidence),
      status: 'pending',
      ...(block.page !== undefined ? { page: block.page } : {}),
      ...(block.section !== undefined ? { section: block.section } : {}),
      createdAt: now,
    });
  }
  const resolved = resolveOverlaps(changes);
  return { changes: resolved, dropped: dropped + (changes.length - resolved.length) };
}

export interface CorrectionResult {
  changes: Change[];
  dropped: number;
  failedSections: number;
  totalSections: number;
}

export async function runCorrectionTask(blocks: Block[], tone: Tone, ctx: TaskContext): Promise<CorrectionResult> {
  const sections = splitIntoSections(blocks, 3500);
  let done = 0;
  const results = await settleLimit(sections, ctx.concurrency, async (section) => {
    const reply = await completeStructured(ctx.llm, {
      system: withInstructions(SYSTEM(tone, ctx.lang), ctx.instructions),
      user: `Section "${section.title}" (${section.blocks.length} blocks). Review every block:\n${renderBlocks(section.blocks)}`,
      schema: CorrectionSchema,
      options: { purpose: 'correction', maxTokens: 3000, temperature: 0.1 },
    });
    done++;
    ctx.onProgress?.(done / sections.length, `Section ${done}/${sections.length}`);
    return anchorCorrections(section.blocks, reply.corrections);
  });
  const failures = results.filter((r) => !r.ok);
  if (failures.length === sections.length && failures[0] && !failures[0].ok) throw failures[0].error;
  const changes: Change[] = [];
  let dropped = 0;
  for (const r of results) {
    if (r.ok) {
      changes.push(...r.value.changes);
      dropped += r.value.dropped;
    }
  }
  return { changes, dropped, failedSections: failures.length, totalSections: sections.length };
}
