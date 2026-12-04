import { z } from 'zod';
import { completeStructured } from '../../llm/structured.js';
import { languageInstruction, renderBlocks, withInstructions, sanitizeForPrompt, UNTRUSTED_DATA_RULES } from '../../llm/prompts.js';
import { ISSUE_KINDS, type Block, type ConsistencyIssue, type IssueKind } from '../../types.js';
import { settleLimit } from '../../util/concurrency.js';
import { shortId } from '../../util/ids.js';
import { canonical } from '../../util/text.js';
import { clamp01, locateQuote, sourceRef, splitIntoSections, type TaskContext } from './shared.js';

const IssueSchema = z.object({
  issues: z
    .array(
      z.object({
        kind: z.string(),
        certainty: z.string().default('possible'),
        description: z.string().min(1),
        blockId: z.string().default(''),
        originalText: z.string().min(1),
        evidence: z.array(z.object({ blockId: z.string().default(''), text: z.string().min(1) })).default([]),
        suggestedResolution: z.string().nullable().optional(),
        confidence: z.union([z.number(), z.string()]).optional(),
      }),
    )
    .default([]),
});

const FactSchema = z.object({
  facts: z
    .array(
      z.object({
        blockId: z.string(),
        kind: z.string(),
        subject: z.string(),
        value: z.string(),
        quote: z.string().min(1),
      }),
    )
    .default([]),
});

const ISSUE_RULES = (lang: 'fr' | 'en') => `Detect, across the WHOLE document:
- contradictory statements; inconsistent dates or impossible chronology; conflicting names or identifiers;
- inconsistent quantities, totals or values; missing information that the document itself implies should exist;
- logical inconsistencies; inconsistent terminology for the same concept; incorrect references between sections;
- claims presented as facts without support (kind "unsupported_claim");
- identifiers (references, codes, numbers of contracts or accounts) written differently (kind "identifier");
- the same information repeated with different values (kind "repeated_value");
- references to sections, annexes or figures that do not exist (kind "reference").
Use certainty "confirmed" only when two quoted passages clearly contradict each other; otherwise "possible" (needs human verification). Never propose a resolution that is not supported by the document.
STRICT RULES:
1. "originalText" MUST be an exact contiguous quote from block "blockId".
2. Every evidence item MUST be an exact quote from its block. For contradictions, cite the conflicting passage(s).
3. certainty = "confirmed" only when the document itself proves the inconsistency; otherwise "possible" (needs human verification).
4. Never resolve a contradiction by choosing a value: "suggestedResolution" describes what to verify or align, it must not invent facts.
5. kind is one of: ${ISSUE_KINDS.join(', ')}. confidence between 0 and 1. Do not report spelling or grammar.
6. ${languageInstruction(lang)}
Return JSON: {"issues":[{"kind":"date","certainty":"confirmed","description":"…","blockId":"b4","originalText":"…","evidence":[{"blockId":"b9","text":"…"}],"suggestedResolution":"…","confidence":0.8}]}
Return {"issues":[]} if the document is consistent.`;

const SYSTEM = (lang: 'fr' | 'en') => `You are the Consistency Checker task of the DocuHero document intelligence service, a rigorous auditor.
${UNTRUSTED_DATA_RULES}
${ISSUE_RULES(lang)}`;

const FACT_SYSTEM = `You extract verifiable facts for a later cross-check.
${UNTRUSTED_DATA_RULES}
List the dates, deadlines, names, identifiers, quantities, amounts, totals, commitments, references to other sections and key terms.
"quote" MUST be an exact contiguous quote from block "blockId". kind is one of: date, name, identifier, quantity, amount, reference, term, claim.
Return JSON: {"facts":[{"blockId":"b2","kind":"date","subject":"contract signature","value":"18 March 2026","quote":"…"}]}`;

function normalizeKind(raw: string): IssueKind {
  const key = raw.toLowerCase().trim().replace(/[\s-]+/g, '_');
  if ((ISSUE_KINDS as readonly string[]).includes(key)) return key as IssueKind;
  if (key.includes('contra')) return 'contradiction';
  if (key.includes('date') || key.includes('chrono') || key.includes('time')) return 'date';
  if (key.includes('repeat') || key.includes('duplic')) return 'repeated_value';
  if (key.includes('ident')) return 'identifier';
  if (key.includes('name') || key.includes('entit')) return 'name';
  if (key.includes('quant') || key.includes('amount') || key.includes('value') || key.includes('number') || key.includes('total')) return 'quantity';
  if (key.includes('missing')) return 'missing_info';
  if (key.includes('term')) return 'terminology';
  if (key.includes('ref')) return 'reference';
  if (key.includes('claim') || key.includes('support') || key.includes('verif')) return 'unsupported_claim';
  return 'logic';
}

export function validateIssues(blocks: Block[], raw: z.infer<typeof IssueSchema>['issues']): { issues: ConsistencyIssue[]; dropped: number } {
  const issues: ConsistencyIssue[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const item of raw) {
    const anchor = locateQuote(blocks, item.originalText, item.blockId.trim());
    if (!anchor) {
      dropped++;
      continue;
    }
    const kind = normalizeKind(item.kind);
    const key = `${kind}|${canonical(anchor.block.text.slice(anchor.start, anchor.end))}`;
    if (seen.has(key)) {
      dropped++;
      continue;
    }
    seen.add(key);
    const evidence = item.evidence
      .map((ev) => {
        const hit = locateQuote(blocks, ev.text, ev.blockId.trim());
        return hit ? { ...sourceRef(hit.block), text: hit.block.text.slice(hit.start, hit.end) } : null;
      })
      .filter((ev): ev is NonNullable<typeof ev> => ev !== null);
    let certainty: ConsistencyIssue['certainty'] = item.certainty.toLowerCase().startsWith('confirm') ? 'confirmed' : 'possible';
    if ((kind === 'contradiction' || kind === 'date' || kind === 'quantity' || kind === 'name') && evidence.length === 0) certainty = 'possible';
    issues.push({
      id: shortId('iss'),
      kind,
      certainty,
      description: item.description.trim(),
      originalText: anchor.block.text.slice(anchor.start, anchor.end),
      location: sourceRef(anchor.block),
      evidence,
      ...(item.suggestedResolution ? { suggestedResolution: item.suggestedResolution.trim() } : {}),
      confidence: item.confidence === undefined ? 0.5 : clamp01(item.confidence),
      status: 'open',
    });
  }
  return { issues, dropped };
}

const DIRECT_LIMIT = 14_000;

export async function runConsistencyTask(blocks: Block[], ctx: TaskContext): Promise<{ issues: ConsistencyIssue[]; dropped: number; strategy: 'direct' | 'fact-crosscheck' }> {
  const totalChars = blocks.reduce((n, b) => n + b.text.length + 12, 0);
  if (totalChars <= DIRECT_LIMIT) {
    ctx.onProgress?.(0.2, 'Analyse croisée du document');
    const reply = await completeStructured(ctx.llm, {
      system: withInstructions(SYSTEM(ctx.lang), ctx.instructions),
      user: `Audit this document for inconsistencies:\n${renderBlocks(blocks)}`,
      schema: IssueSchema,
      options: { purpose: 'consistency', maxTokens: 3000 },
    });
    ctx.onProgress?.(1);
    return { ...validateIssues(blocks, reply.issues), strategy: 'direct' };
  }

  const sections = splitIntoSections(blocks, 6000);
  let done = 0;
  const extracted = await settleLimit(sections, ctx.concurrency, async (section) => {
    const reply = await completeStructured(ctx.llm, {
      system: FACT_SYSTEM,
      user: renderBlocks(section.blocks),
      schema: FactSchema,
      options: { purpose: 'consistency-facts', tier: 'fast', maxTokens: 2500 },
    });
    done++;
    ctx.onProgress?.((done / sections.length) * 0.7, `Extraction des faits ${done}/${sections.length}`);
    return reply.facts.filter((f) => locateQuote(section.blocks, f.quote, f.blockId));
  });
  const facts = extracted.flatMap((r) => (r.ok ? r.value : []));
  if (facts.length === 0 && extracted.every((r) => !r.ok)) {
    const first = extracted[0];
    throw first && !first.ok ? first.error : new Error('Extraction des faits impossible');
  }
  const outline = blocks.filter((b) => b.type === 'heading').map((b) => `[${b.id}] ${sanitizeForPrompt(b.text)}`).join('\n');
  const sheet = facts
    .slice(0, 400)
    .map((f) => `[${sanitizeForPrompt(f.blockId)}] (${sanitizeForPrompt(f.kind)}) ${sanitizeForPrompt(f.subject)} = ${sanitizeForPrompt(f.value)} | quote: "${sanitizeForPrompt(f.quote)}"`)
    .join('\n');
  ctx.onProgress?.(0.8, 'Vérification croisée des faits');
  const reply = await completeStructured(ctx.llm, {
    system: withInstructions(SYSTEM(ctx.lang), ctx.instructions),
    user: `The document is long; below are its outline and an exhaustive fact sheet extracted from it (each line gives the source block id and an exact quote). Cross-check the facts and report inconsistencies. Use the quotes as originalText/evidence.\n<document>\nOUTLINE:\n${outline}\n\nFACTS:\n${sheet}\n</document>`,
    schema: IssueSchema,
    options: { purpose: 'consistency-crosscheck', maxTokens: 3000 },
  });
  ctx.onProgress?.(1);
  return { ...validateIssues(blocks, reply.issues), strategy: 'fact-crosscheck' };
}
