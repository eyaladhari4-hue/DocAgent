import { z } from 'zod';
import { AppError } from '../../errors.js';
import { completeStructured } from '../../llm/structured.js';
import { languageInstruction, renderBlocks, sanitizeForPrompt, UNTRUSTED_DATA_RULES, withInstructions } from '../../llm/prompts.js';
import type { Block, Scope, Summary, SummaryFocus, SummaryFormat, SummaryItem, SummaryLength } from '../../types.js';
import { settleLimit } from '../../util/concurrency.js';
import { numbersSupported, sourceRef, splitIntoSections, type TaskContext } from './shared.js';

const RawItem = z.union([
  z.object({ text: z.string(), sources: z.array(z.string()).default([]) }),
  z.string().transform((text) => ({ text, sources: [] as string[] })),
]);

const RawSummarySchema = z.object({
  overview: RawItem,
  mainIdeas: z.array(RawItem).default([]),
  importantFacts: z.array(RawItem).default([]),
  keyDatesFigures: z.array(RawItem).default([]),
  decisions: z.array(RawItem).default([]),
  actionItems: z.array(RawItem).default([]),
  openQuestions: z.array(RawItem).default([]),
  outline: z.array(z.object({ heading: z.string(), points: z.array(RawItem).default([]) })).default([]),
  paragraphs: z.array(RawItem).default([]),
});

const SectionNotesSchema = z.object({
  points: z.array(z.object({ text: z.string(), sources: z.array(z.string()).default([]), kind: z.string().default('idea') })).default([]),
});

const LENGTH_GUIDE: Record<SummaryLength, string> = {
  quick: 'QUICK summary: overview of 1-2 sentences, 3 main ideas maximum, only the most critical facts/dates/decisions/actions.',
  standard: 'STANDARD summary: overview of 2-4 sentences, 4-7 main ideas, the important facts, dates, figures, decisions and actions.',
  detailed: 'DETAILED summary: overview of 4-6 sentences, 7-12 main ideas, all notable facts, dates, figures, decisions, actions and open questions, plus a section-by-section outline.',
};

const FORMAT_GUIDE: Record<SummaryFormat, string> = {
  paragraphs: 'Primary format: executive paragraphs. Write 2-5 flowing, decision-oriented "paragraphs" items in addition to the lists.',
  key_points: 'Primary format: key points. Fill "mainIdeas" with short, punchy key points (one idea each, max 15 words); "paragraphs" may stay empty.',
  structured: 'Primary format: structured outline. Fill "outline" with one entry per major section of the document (heading + points).',
};

const FOCUS_GUIDE: Record<SummaryFocus, string> = {
  full: 'FOCUS: full summary covering the whole content.',
  decisions: 'FOCUS: decisions and action items. Fill "decisions" and "actionItems" exhaustively (who, what, when as written); keep the other lists short. If the document contains no decision or action, say so in the overview instead of inventing.',
  citations: 'FOCUS: traceable citations. Every item must be a precise statement taken from the document with the exact block ids; prefer short factual items that can be checked against their source.',
};

const SYSTEM = (length: SummaryLength, format: SummaryFormat, lang: 'fr' | 'en', focus: SummaryFocus) => `You are the Instant Summary task of the DocuHero document intelligence service.
${UNTRUSTED_DATA_RULES}
Summarise faithfully. Every statement must be supported by the document; never add outside knowledge, never speculate.
Every item has "sources": the ids of the blocks (e.g. "b12") that support it. Copy numbers, dates and names exactly as written.
Leave a list empty when the document has nothing for it (e.g. no decisions).
${LENGTH_GUIDE[length]}
${FORMAT_GUIDE[format]}
${FOCUS_GUIDE[focus]}
${languageInstruction(lang)}
Return JSON: {"overview":{"text":"…","sources":["b1"]},"mainIdeas":[…],"importantFacts":[…],"keyDatesFigures":[…],"decisions":[…],"actionItems":[…],"openQuestions":[…],"outline":[{"heading":"…","points":[…]}],"paragraphs":[…]}
Each list item is {"text":"…","sources":["b…"]}.`;

const SECTION_SYSTEM = (lang: 'fr' | 'en') => `You condense ONE part of a long document into faithful notes for a later global summary.
${UNTRUSTED_DATA_RULES}
Write 3-10 dense notes covering the main ideas, facts, dates, figures, decisions, action items and open questions of this part.
"sources" lists the supporting block ids. kind is one of: idea, fact, date, decision, action, question. Copy numbers exactly.
${languageInstruction(lang)}
Return JSON: {"points":[{"text":"…","sources":["b3"],"kind":"fact"}]}`;

export function groundItems(blocks: Block[], items: Array<{ text: string; sources: string[] }>): { items: SummaryItem[]; dropped: number } {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const allText = blocks.map((b) => b.text).join('\n');
  const out: SummaryItem[] = [];
  let dropped = 0;
  for (const item of items) {
    const text = item.text.trim();
    if (!text) continue;
    const sources = [...new Set(item.sources.map((s) => s.trim()))].map((id) => byId.get(id)).filter((b): b is Block => Boolean(b));
    const reference = sources.length ? sources.map((b) => b.text).join('\n') : allText;
    if (!numbersSupported(text, reference) && !numbersSupported(text, allText)) {
      dropped++;
      continue;
    }
    out.push({ text, sources: sources.map(sourceRef) });
  }
  return { items: out, dropped };
}

const DIRECT_LIMIT = 12_000;

export async function runSummaryTask(
  blocks: Block[],
  ctx: TaskContext,
  options: { length: SummaryLength; format: SummaryFormat; focus: SummaryFocus; scope: Scope },
): Promise<{ summary: Summary; dropped: number }> {
  const totalChars = blocks.reduce((n, b) => n + b.text.length + 12, 0);
  let strategy: Summary['strategy'] = 'direct';
  let sectionCount = 1;
  let userContent: string;

  if (totalChars <= DIRECT_LIMIT) {
    ctx.onProgress?.(0.25, 'Lecture du document');
    userContent = `Summarise this document:\n${renderBlocks(blocks)}`;
  } else {
    strategy = 'hierarchical';
    const sections = splitIntoSections(blocks, 7000);
    sectionCount = sections.length;
    let done = 0;
    const notes = await settleLimit(sections, ctx.concurrency, async (section) => {
      const reply = await completeStructured(ctx.llm, {
        system: SECTION_SYSTEM(ctx.lang),
        user: `Part ${section.index + 1}/${sections.length} — "${sanitizeForPrompt(section.title)}":\n${renderBlocks(section.blocks)}`,
        schema: SectionNotesSchema,
        options: { purpose: 'summary-map', tier: 'fast', maxTokens: 1800 },
      });
      done++;
      ctx.onProgress?.((done / sections.length) * 0.75, `Condensation ${done}/${sections.length}`);
      return { section, points: groundItems(section.blocks, reply.points).items };
    });
    const failed = notes.filter((n) => !n.ok).length;
    if (failed === sections.length) {
      const first = notes[0];
      throw first && !first.ok ? first.error : new AppError('LLM_ERROR', 'Résumé impossible.');
    }
    const digest = notes
      .map((n, i) =>
        n.ok
          ? `## Part ${i + 1}: ${sanitizeForPrompt(n.value.section.title)}\n${n.value.points
              .map((p) => `- ${sanitizeForPrompt(p.text)} [sources: ${p.sources.map((s) => s.blockId).join(', ')}]`)
              .join('\n')}`
          : `## Part ${i + 1}: (unavailable)`,
      )
      .join('\n');
    userContent = `The document is long. These are faithful notes covering ALL its parts in order, each with its source block ids. Build the final summary from them and keep the source ids.\n<document>\n${digest}\n</document>`;
    if (failed > 0) userContent += `\nNote: ${failed} part(s) could not be condensed; do not speculate about them.`;
  }

  ctx.onProgress?.(0.85, 'Synthèse finale');
  const raw = await completeStructured(ctx.llm, {
    system: withInstructions(SYSTEM(options.length, options.format, ctx.lang, options.focus), ctx.instructions),
    user: userContent,
    schema: RawSummarySchema,
    options: { purpose: 'summary', maxTokens: options.length === 'detailed' ? 4000 : 2500, temperature: 0.2 },
  });

  let dropped = 0;
  const ground = (items: Array<{ text: string; sources: string[] }>) => {
    const r = groundItems(blocks, items);
    dropped += r.dropped;
    return r.items;
  };
  const overview = ground([raw.overview])[0];
  if (!overview) throw new AppError('LLM_INVALID_RESPONSE', "La vue d'ensemble générée n'est pas fidèle au document.");
  const summary: Summary = {
    length: options.length,
    format: options.format,
    overview,
    mainIdeas: ground(raw.mainIdeas),
    importantFacts: ground(raw.importantFacts),
    keyDatesFigures: ground(raw.keyDatesFigures),
    decisions: ground(raw.decisions),
    actionItems: ground(raw.actionItems),
    openQuestions: ground(raw.openQuestions),
    outline: raw.outline.map((o) => ({ heading: o.heading.trim(), points: ground(o.points) })).filter((o) => o.heading && o.points.length > 0),
    paragraphs: ground(raw.paragraphs),
    focus: options.focus,
    scope: options.scope,
    strategy,
    sectionCount,
    generatedAt: new Date().toISOString(),
    model: ctx.llm.model,
  };
  ctx.onProgress?.(1);
  return { summary, dropped };
}
