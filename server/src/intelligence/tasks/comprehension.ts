import { z } from 'zod';
import { completeStructured } from '../../llm/structured.js';
import { languageInstruction, renderBlocks, UNTRUSTED_DATA_RULES, withInstructions } from '../../llm/prompts.js';
import type { Block, Comprehension, OverviewFinding } from '../../types.js';
import { readability, splitSentences, wordCount } from '../../util/text.js';
import { locateQuote, type TaskContext } from './shared.js';

export const OVERVIEW_CHAR_BUDGET = 12_000;
const MAX_EXAMPLES = 5;
const LONG_SENTENCE_WORDS = 35;

const Count = z.union([z.number(), z.string()]).transform((v) => Math.max(0, Math.round(Number(String(v).replace(/[^\d.]/g, '')) || 0)));
const Finding = z.object({ blockId: z.string().default(''), excerpt: z.string().default(''), detail: z.string().default(''), suggestion: z.string().default('') });

const RawSchema = z.object({
  documentType: z.string().default('document'),
  summary: z.string().default(''),
  errors: z.object({ count: Count.default(0), examples: z.array(Finding).default([]) }).default({ count: 0, examples: [] }),
  structure: z.object({ count: Count.default(0), suggestions: z.array(Finding).default([]) }).default({ count: 0, suggestions: [] }),
  coherence: z.object({ count: Count.default(0), issues: z.array(Finding).default([]) }).default({ count: 0, issues: [] }),
});
type Raw = z.infer<typeof RawSchema>;

const SYSTEM = (lang: 'fr' | 'en') => `You are the General Analysis task of the DocuHero document intelligence service. You give a QUICK overall diagnosis of a document in a single pass. You never rewrite it.
${UNTRUSTED_DATA_RULES}
Return:
- documentType: short precise type (e.g. "proposition commerciale", "compte rendu de réunion").
- summary: one sentence saying what the document is about.
- errors: count = number of spelling, grammar, conjugation, agreement and punctuation errors you find in the text; examples = up to ${MAX_EXAMPLES} of them, each with blockId, excerpt (the EXACT erroneous words copied from the block), detail (what is wrong), suggestion (the corrected words).
- structure: count = number of structure improvements you recommend (missing or unclear titles, sections in the wrong order, paragraphs to merge or split, missing introduction or conclusion); suggestions = up to ${MAX_EXAMPLES}, each with blockId (or ""), excerpt (exact words or ""), detail.
- coherence: count = number of inconsistencies (contradictory dates, figures, names, identifiers or statements between parts of the document); issues = up to ${MAX_EXAMPLES}, each with blockId, excerpt (EXACT words), detail explaining the contradiction.
Count only real problems; 0 is a valid answer. Keep every text short.
${languageInstruction(lang)}
Return JSON with keys documentType, summary, errors, structure, coherence.`;

export function documentStats(blocks: Block[]): Comprehension['stats'] {
  const text = blocks.map((b) => b.text).join('\n');
  const sentences = blocks.filter((b) => b.type !== 'heading').flatMap((b) => splitSentences(b.text));
  const words = wordCount(text);
  return {
    words,
    paragraphs: blocks.filter((b) => b.type !== 'heading').length,
    headings: blocks.filter((b) => b.type === 'heading').length,
    sentences: sentences.length,
    avgSentenceWords: sentences.length ? Math.round((sentences.reduce((n, s) => n + wordCount(s), 0) / sentences.length) * 10) / 10 : 0,
    longSentences: sentences.filter((s) => wordCount(s) > LONG_SENTENCE_WORDS).length,
    readability: readability(text),
  };
}

export function qualityScore(stats: Comprehension['stats'], errors: number, structure: number, coherence: number): number {
  const perHundred = stats.words > 0 ? (errors / stats.words) * 100 : 0;
  const score = 100 - perHundred * 10 - coherence * 7 - structure * 3 - Math.min(10, stats.longSentences * 2);
  return Math.max(5, Math.min(100, Math.round(score)));
}

function ground(blocks: Block[], items: z.infer<typeof Finding>[], requireExcerpt: boolean): { kept: OverviewFinding[]; dropped: number } {
  const ids = new Set(blocks.map((b) => b.id));
  const kept: OverviewFinding[] = [];
  let dropped = 0;
  for (const item of items.slice(0, MAX_EXAMPLES)) {
    const excerpt = item.excerpt.trim();
    const detail = item.detail.trim();
    if (!detail && !excerpt) continue;
    const hit = excerpt ? locateQuote(blocks, excerpt, item.blockId) : null;
    if (requireExcerpt && !hit) {
      dropped++;
      continue;
    }
    kept.push({
      blockId: hit?.block.id ?? (ids.has(item.blockId) ? item.blockId : ''),
      excerpt: hit ? hit.block.text.slice(hit.start, hit.end) : '',
      detail,
      ...(item.suggestion.trim() ? { suggestion: item.suggestion.trim() } : {}),
    });
  }
  return { kept, dropped };
}

export function selectForOverview(blocks: Block[], budget = OVERVIEW_CHAR_BUDGET): Block[] {
  const out: Block[] = [];
  let used = 0;
  for (const block of blocks) {
    if (out.length > 0 && used + block.text.length > budget) break;
    out.push(block.text.length > budget ? { ...block, text: block.text.slice(0, budget) } : block);
    used += block.text.length;
  }
  return out;
}

export function buildOverview(blocks: Block[], analysed: Block[], raw: Raw): { result: Comprehension; dropped: number } {
  const errors = ground(analysed, raw.errors.examples, true);
  const structure = ground(analysed, raw.structure.suggestions, false);
  const coherence = ground(analysed, raw.coherence.issues, true);
  const stats = documentStats(blocks);
  const analysedChars = analysed.reduce((n, b) => n + b.text.length, 0);
  const totalChars = blocks.reduce((n, b) => n + b.text.length, 0) || 1;
  const errorCount = Math.max(raw.errors.count, errors.kept.length);
  const structureCount = Math.max(raw.structure.count, structure.kept.length);
  const coherenceCount = Math.max(raw.coherence.count - coherence.dropped, coherence.kept.length);
  return {
    result: {
      documentType: raw.documentType.trim() || 'document',
      summary: raw.summary.trim(),
      errors: { count: errorCount, examples: errors.kept },
      structure: { count: structureCount, suggestions: structure.kept },
      coherence: { count: coherenceCount, issues: coherence.kept },
      stats,
      quality: qualityScore(stats, errorCount, structureCount, coherenceCount),
      coverage: Math.min(1, Math.round((analysedChars / totalChars) * 100) / 100),
      generatedAt: new Date().toISOString(),
    },
    dropped: errors.dropped + coherence.dropped,
  };
}

export async function runComprehensionTask(blocks: Block[], ctx: TaskContext): Promise<{ result: Comprehension; dropped: number }> {
  const analysed = selectForOverview(blocks);
  ctx.onProgress?.(0.2, 'Lecture du document');
  const raw = await completeStructured(ctx.llm, {
    system: withInstructions(SYSTEM(ctx.lang), ctx.instructions),
    user: `${analysed.length < blocks.length ? `Only the beginning of a longer document is shown (${analysed.length}/${blocks.length} blocks).\n` : ''}${renderBlocks(analysed)}`,
    schema: RawSchema,
    options: { purpose: 'comprehension', tier: 'fast', maxTokens: 1200, temperature: 0 },
  });
  ctx.onProgress?.(0.9, 'Vérification des extraits');
  return buildOverview(blocks, analysed, raw);
}
