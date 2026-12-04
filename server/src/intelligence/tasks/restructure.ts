import { z } from 'zod';
import { AppError } from '../../errors.js';
import { completeStructured } from '../../llm/structured.js';
import { languageInstruction, renderBlocks, UNTRUSTED_DATA_RULES, withInstructions } from '../../llm/prompts.js';
import type { Block, RestructureProposal, RestructureSection } from '../../types.js';
import { shortId } from '../../util/ids.js';
import { splitSentences } from '../../util/text.js';
import type { TaskContext } from './shared.js';

const RawSchema = z.object({
  sections: z.array(z.object({ title: z.string().min(1), level: z.union([z.number(), z.string()]).default(2), blockIds: z.array(z.string()).default([]) })).min(1),
  merges: z.array(z.object({ blockIds: z.array(z.string()).min(2), reason: z.string().default('') })).default([]),
  splits: z.array(z.object({ blockId: z.string(), sentenceIndex: z.union([z.number(), z.string()]), reason: z.string().default('') })).default([]),
  rationale: z.string().default(''),
});
type Raw = z.infer<typeof RawSchema>;

const SYSTEM = (lang: 'fr' | 'en') => `You are the Smart Structuring (document structure) task of the DocuHero document intelligence service. You reorganise a document to improve its hierarchy and readability WITHOUT changing its content.
${UNTRUSTED_DATA_RULES}
You receive the document as blocks with ids. Propose a better organisation:
- sections: ordered list of sections. Each has a clear "title" (you may write new titles and sub-titles), a "level" (1 = main section, 2 = sub-section) and "blockIds": the ids of the NON-heading blocks it contains, in reading order.
  Every non-heading block id must appear EXACTLY ONCE across all sections. Existing heading blocks are replaced by your titles, do not list them.
  You may reorder sections and blocks when it makes the document more logical.
- merges: groups of 2+ consecutive short paragraphs (same section) that should become one paragraph.
- splits: long paragraphs to split after sentence number "sentenceIndex" (1-based; the split happens after that sentence).
- rationale: 2-4 sentences explaining the improvements.
NEVER rewrite, summarise, add or remove sentences: only titles are new text.
${languageInstruction(lang)}
Return JSON: {"sections":[{"title":"…","level":1,"blockIds":["b2","b3"]}],"merges":[{"blockIds":["b5","b6"],"reason":"…"}],"splits":[{"blockId":"b9","sentenceIndex":2,"reason":"…"}],"rationale":"…"}`;

export function buildProposal(blocks: Block[], raw: Raw, revision: number): RestructureProposal {
  const content = blocks.filter((b) => b.type !== 'heading');
  const byId = new Map(content.map((b) => [b.id, b]));
  const used = new Set<string>();
  const sections: RestructureSection[] = raw.sections.map((s) => ({
    title: s.title.trim().slice(0, 200),
    level: Math.min(3, Math.max(1, Number(s.level) || 2)),
    blockIds: s.blockIds.filter((id) => {
      if (!byId.has(id) || used.has(id)) return false;
      used.add(id);
      return true;
    }),
  }));
  const missing = content.filter((b) => !used.has(b.id));
  if (missing.length > content.length * 0.5) {
    throw new AppError('LLM_INVALID_RESPONSE', 'La proposition de structure omet trop de paragraphes : elle a été écartée pour préserver le contenu.');
  }
  for (const block of missing) {
    const originalPos = content.indexOf(block);
    let target = sections[0];
    for (const section of sections) {
      if (section.blockIds.some((id) => content.findIndex((c) => c.id === id) < originalPos)) target = section;
    }
    const ids = target.blockIds;
    const insertAt = ids.findIndex((id) => content.findIndex((c) => c.id === id) > originalPos);
    if (insertAt < 0) ids.push(block.id);
    else ids.splice(insertAt, 0, block.id);
  }

  const sectionOf = new Map<string, number>();
  sections.forEach((s, i) => s.blockIds.forEach((id) => sectionOf.set(id, i)));
  const merges = raw.merges
    .map((m) => ({ blockIds: m.blockIds.filter((id) => byId.has(id)), reason: m.reason.trim() }))
    .filter((m) => {
      if (m.blockIds.length < 2) return false;
      const sec = sectionOf.get(m.blockIds[0]);
      if (sec === undefined || m.blockIds.some((id) => sectionOf.get(id) !== sec)) return false;
      const ids = sections[sec].blockIds;
      const positions = m.blockIds.map((id) => ids.indexOf(id));
      return positions.every((p, i) => i === 0 || p === positions[i - 1] + 1) && m.blockIds.every((id) => byId.get(id)?.type === 'paragraph');
    });
  const merged = new Set(merges.flatMap((m) => m.blockIds));
  const splits = raw.splits
    .map((s) => ({ blockId: s.blockId, sentenceIndex: Math.floor(Number(s.sentenceIndex)), reason: s.reason.trim() }))
    .filter((s) => {
      const block = byId.get(s.blockId);
      if (!block || merged.has(s.blockId) || block.type !== 'paragraph') return false;
      const count = splitSentences(block.text).length;
      return s.sentenceIndex >= 1 && s.sentenceIndex < count;
    });

  const proposed: Block[] = [];
  const push = (block: Omit<Block, 'id' | 'index'>) => proposed.push({ ...block, id: `p${proposed.length}`, index: proposed.length });
  for (const section of sections) {
    push({ type: 'heading', level: section.level, text: section.title });
    const ids = section.blockIds;
    for (let i = 0; i < ids.length; i++) {
      const block = byId.get(ids[i]) as Block;
      const merge = merges.find((m) => m.blockIds[0] === block.id);
      if (merge) {
        push({ type: 'paragraph', text: merge.blockIds.map((id) => byId.get(id)?.text ?? '').join(' '), ...(block.page ? { page: block.page } : {}), section: section.title });
        i += merge.blockIds.length - 1;
        continue;
      }
      const split = splits.find((s) => s.blockId === block.id);
      if (split) {
        const sentences = splitSentences(block.text);
        push({ type: 'paragraph', text: sentences.slice(0, split.sentenceIndex).join(' '), ...(block.page ? { page: block.page } : {}), section: section.title });
        push({ type: 'paragraph', text: sentences.slice(split.sentenceIndex).join(' '), ...(block.page ? { page: block.page } : {}), section: section.title });
        continue;
      }
      const { id: _id, index: _index, section: _section, ...rest } = block;
      push({ ...rest, section: section.title });
    }
  }
  return {
    id: shortId('str'),
    sections,
    merges,
    splits,
    rationale: raw.rationale.trim(),
    proposedBlocks: proposed,
    tableOfContents: sections.map((s) => ({ title: s.title, level: s.level })),
    basedOnRevision: revision,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
}

export async function runRestructureTask(blocks: Block[], revision: number, ctx: TaskContext): Promise<RestructureProposal> {
  const total = blocks.reduce((n, b) => n + b.text.length, 0);
  if (total > 60_000) throw new AppError('DOCUMENT_TOO_LONG', 'Document trop long pour une réorganisation globale (60 000 caractères maximum).');
  ctx.onProgress?.(0.2, 'Lecture du plan actuel');
  const raw = await completeStructured(ctx.llm, {
    system: withInstructions(SYSTEM(ctx.lang), ctx.instructions),
    user: `Propose a better structure for this document:\n${renderBlocks(blocks)}`,
    schema: RawSchema,
    options: { purpose: 'restructure', maxTokens: 4000 },
  });
  ctx.onProgress?.(1);
  return buildProposal(blocks, raw, revision);
}
