import { z } from 'zod';
import { AppError } from '../../errors.js';
import { completeStructured } from '../../llm/structured.js';
import { sanitizeForPrompt, UNTRUSTED_DATA_RULES, withInstructions } from '../../llm/prompts.js';
import type { LLMProvider } from '../../llm/provider.js';
import type { AnalysisState, Block, DocumentRecord, ReportItem, ReportSection } from '../../types.js';
import { settleLimit } from '../../util/concurrency.js';
import { shortId } from '../../util/ids.js';
import { findAllTolerant, tokenCoverage } from '../../util/text.js';
import { numbersSupported, splitIntoSections } from './shared.js';

export interface ReportSource {
  doc: DocumentRecord;
  state: AnalysisState;
  blocks: Block[];
}

const Item = z.union([z.object({ text: z.string(), sources: z.array(z.string()).default([]) }), z.string().transform((text) => ({ text, sources: [] as string[] }))]);

const RawReportSchema = z.object({
  title: z.string().default('Rapport'),
  executiveSummary: Item,
  sections: z
    .array(
      z.object({
        title: z.string(),
        paragraphs: z.array(Item).default([]),
        table: z.object({ title: z.string().default(''), columns: z.array(z.string()).min(1), rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))).default([]) }).nullable().optional(),
      }),
    )
    .default([]),
  context: z.array(Item).default([]),
  findings: z.array(Item).default([]),
  extractedInformation: z.array(Item).default([]),
  inconsistencies: z.array(Item).default([]),
  pointsToVerify: z.array(Item).default([]),
  conclusion: Item.nullable().optional(),
  recommendations: z.array(Item).default([]),
});

const SectionSchema = z.object({ paragraphs: z.array(Item).default([]) });

const NotesSchema = z.object({ notes: z.array(z.object({ text: z.string(), sources: z.array(z.string()).default([]) })).default([]) });

const SYSTEM = `You are the Report Generation task of the DocuHero document intelligence service. You write a professional, structured report in French from the material provided.
${UNTRUSTED_DATA_RULES}
Rules:
- Use ONLY the provided material (document excerpts, notes, previous analysis results). Never add outside facts, figures or names.
- Every item has "sources": references like "D1:b12" (document D1, block b12) taken from the material.
- Copy numbers, dates and names exactly.
- "context": 1-3 items describing the context and purpose of the documents.
- "sections": the thematic body of the report (2-6 sections), with a table when the material contains comparable data (amounts, dates, responsibilities); every cell must come from the material.
- "findings": key findings. "extractedInformation": key facts, dates, amounts, names and responsibilities extracted from the documents.
- "inconsistencies": contradictions or conflicting values between passages or documents (only if supported by quotes in the material).
- "pointsToVerify": statements that need human verification or information that is missing.
- "recommendations" must follow from the findings (verify, harmonise, complete…), not from outside knowledge.
Return JSON: {"title":"…","executiveSummary":{"text":"…","sources":["D1:b2"]},"context":[…],"sections":[{"title":"…","paragraphs":[{"text":"…","sources":["D1:b4"]}],"table":{"title":"…","columns":["…"],"rows":[["…"]]}}],"findings":[…],"extractedInformation":[…],"inconsistencies":[…],"pointsToVerify":[…],"conclusion":{"text":"…","sources":[…]},"recommendations":[…]}
Each list item is {"text":"…","sources":["D1:b3"]}. Leave a list empty when the material has nothing for it.`;

const SECTION_SYSTEM = `You rewrite ONE section of a report from retrieved passages only.
${UNTRUSTED_DATA_RULES}
Write 1-5 paragraphs in French for the requested section title. Every paragraph has "sources" listing passage references exactly as given (e.g. "D1:b4"). Use only the passages; copy numbers exactly; if the passages do not cover the topic, return one paragraph saying so with no sources.
Return JSON: {"paragraphs":[{"text":"…","sources":["D1:b4"]}]}`;

const NOTES_SYSTEM = `You condense one part of a document into faithful notes for a report.
${UNTRUSTED_DATA_RULES}
Write 4-12 dense notes (facts, figures, dates, decisions, responsibilities, risks). "sources" lists the block references exactly as given (e.g. "D2:b7"). Copy numbers exactly. Write in French.
Return JSON: {"notes":[{"text":"…","sources":["D2:b7"]}]}`;

const renderDocBlocks = (tag: string, blocks: Block[]): string =>
  blocks.map((b) => `[${tag}:${b.id}]${b.page ? ` (p.${b.page})` : ''} ${sanitizeForPrompt(b.text)}`).join('\n');

function previousResults(tag: string, state: AnalysisState): string {
  const lines: string[] = [];
  for (const issue of state.issues.filter((i) => i.status !== 'dismissed').slice(0, 15)) {
    lines.push(`- Incohérence (${issue.certainty === 'confirmed' ? 'confirmée' : 'à vérifier'}) [${tag}:${issue.location.blockId}] ${sanitizeForPrompt(issue.description)}`);
  }
  for (const point of state.comprehension?.coherence.issues.filter((i) => i.blockId).slice(0, 10) ?? []) lines.push(`- Point à vérifier [${tag}:${point.blockId}] ${sanitizeForPrompt(point.detail)}`);
  for (const field of state.structure?.fields.filter((f) => f.status === 'missing').slice(0, 10) ?? []) lines.push(`- Information manquante : ${sanitizeForPrompt(field.name)}`);
  return lines.join('\n');
}

export interface ReportOutput {
  title: string;
  executiveSummary: ReportItem | null;
  context: ReportItem[];
  sections: ReportSection[];
  findings: ReportItem[];
  extractedInformation: ReportItem[];
  inconsistencies: ReportItem[];
  pointsToVerify: ReportItem[];
  conclusion: ReportItem | null;
  recommendations: ReportItem[];
  dropped: number;
}

type Lookup = Map<string, { source: ReportSource; block: Block }>;

function makeGrounder(lookup: Lookup, allText: string) {
  let dropped = 0;
  const ground = (item: { text: string; sources: string[] }): ReportItem | null => {
    const text = item.text.trim();
    if (!text) return null;
    const refs = [...new Set(item.sources.map((r) => r.trim().replace(/^\[|\]$/g, '')))].map((r) => lookup.get(r)).filter((x): x is { source: ReportSource; block: Block } => Boolean(x));
    const reference = refs.length ? refs.map((r) => r.block.text).join('\n') : allText;
    if (!numbersSupported(text, reference) && !numbersSupported(text, allText)) {
      dropped++;
      return null;
    }
    return {
      text,
      sources: refs.map(({ source, block }) => ({
        documentId: source.doc.id,
        blockId: block.id,
        filename: source.doc.filename,
        ...(block.page !== undefined ? { page: block.page } : {}),
        ...(block.section !== undefined ? { section: block.section } : {}),
      })),
      verified: refs.length > 0 && numbersSupported(text, reference) && tokenCoverage(text, reference) >= 0.3,
    };
  };
  const list = (items: { text: string; sources: string[] }[]) => items.map(ground).filter((x): x is ReportItem => x !== null);
  return { ground, list, dropped: () => dropped };
}

export function verifyReportItem(item: Omit<ReportItem, 'verified'>, sources: ReportSource[]): ReportItem {
  const texts = item.sources.map((ref) => sources.find((s) => s.doc.id === ref.documentId)?.blocks.find((b) => b.id === ref.blockId)?.text).filter((t): t is string => Boolean(t));
  const reference = texts.join('\n');
  return { ...item, verified: texts.length > 0 && texts.length === item.sources.length && numbersSupported(item.text, reference) && tokenCoverage(item.text, reference) >= 0.3 };
}

export async function regenerateReportSection(
  llm: LLMProvider,
  sources: ReportSource[],
  passages: { documentId: string; blockIds: string[] }[],
  input: { title: string; instructions?: string },
): Promise<ReportItem[]> {
  const tags = new Map(sources.map((s, i) => [s.doc.id, `D${i + 1}`]));
  const lookup: Lookup = new Map();
  sources.forEach((s) => s.blocks.forEach((b) => lookup.set(`${tags.get(s.doc.id)}:${b.id}`, { source: s, block: b })));
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const p of passages) {
    const tag = tags.get(p.documentId);
    if (!tag) continue;
    for (const id of p.blockIds) {
      const ref = `${tag}:${id}`;
      const hit = lookup.get(ref);
      if (!hit || seen.has(ref)) continue;
      seen.add(ref);
      lines.push(`[${ref}] ${sanitizeForPrompt(hit.block.text)}`);
    }
  }
  if (lines.length === 0) throw new AppError('NOT_FOUND', "Aucun passage des documents sources ne traite de cette section : régénération impossible sans inventer.");
  const raw = await completeStructured(llm, {
    system: withInstructions(SECTION_SYSTEM, input.instructions),
    user: `Section title: ${sanitizeForPrompt(input.title)}\nRetrieved passages:\n<document>\n${lines.join('\n')}\n</document>`,
    schema: SectionSchema,
    options: { purpose: 'report-section', maxTokens: 2000, temperature: 0.2 },
  });
  const allText = sources.flatMap((s) => s.blocks.map((b) => b.text)).join('\n');
  const g = makeGrounder(lookup, allText);
  const items = g.list(raw.paragraphs);
  if (items.length === 0) throw new AppError('LLM_INVALID_RESPONSE', "La section régénérée n'est pas fidèle aux documents.");
  return items;
}

export async function runReportTask(
  llm: LLMProvider,
  sources: ReportSource[],
  options: { title?: string; instructions?: string; concurrency: number; onProgress?: (p: number) => void },
): Promise<ReportOutput> {
  if (sources.length === 0) throw new AppError('BAD_REQUEST', 'Sélectionnez au moins un document.');
  const tags = sources.map((_, i) => `D${i + 1}`);
  const totalChars = sources.reduce((n, s) => n + s.blocks.reduce((m, b) => m + b.text.length, 0), 0);
  const material: string[] = [];

  if (totalChars <= 22_000) {
    sources.forEach((s, i) => material.push(`## ${tags[i]} — ${sanitizeForPrompt(s.doc.filename)}\n${renderDocBlocks(tags[i], s.blocks)}`));
    options.onProgress?.(0.4);
  } else {
    const jobs = sources.flatMap((s, i) => splitIntoSections(s.blocks, 7000).map((section) => ({ i, section })));
    let done = 0;
    const notes = await settleLimit(jobs, options.concurrency, async ({ i, section }) => {
      const reply = await completeStructured(llm, {
        system: NOTES_SYSTEM,
        user: `<document>\n${renderDocBlocks(tags[i], section.blocks)}\n</document>`,
        schema: NotesSchema,
        options: { purpose: 'report-notes', tier: 'fast', maxTokens: 1800 },
      });
      done++;
      options.onProgress?.((done / jobs.length) * 0.7);
      return { i, notes: reply.notes };
    });
    if (notes.every((n) => !n.ok)) {
      const first = notes[0];
      throw first && !first.ok ? first.error : new AppError('LLM_ERROR', 'Rapport impossible.');
    }
    sources.forEach((s, i) => {
      const docNotes = notes.flatMap((n) => (n.ok && n.value.i === i ? n.value.notes : []));
      material.push(`## ${tags[i]} — ${sanitizeForPrompt(s.doc.filename)} (notes)\n${docNotes.map((n) => `- ${sanitizeForPrompt(n.text)} [${n.sources.join(', ')}]`).join('\n')}`);
    });
  }
  sources.forEach((s, i) => {
    const findings = previousResults(tags[i], s.state);
    if (findings) material.push(`## Résultats d'analyse existants pour ${tags[i]}\n${findings}`);
    if (s.state.summary) material.push(`## Synthèse existante de ${tags[i]}\n${sanitizeForPrompt(s.state.summary.overview.text)}`);
  });

  const raw = await completeStructured(llm, {
    system: withInstructions(SYSTEM, options.instructions),
    user: `${options.title ? `Requested title: ${sanitizeForPrompt(options.title)}\n` : ''}Material:\n<document>\n${material.join('\n\n')}\n</document>`,
    schema: RawReportSchema,
    options: { purpose: 'report', maxTokens: 5000, temperature: 0.2 },
  });
  options.onProgress?.(0.95);

  const lookup: Lookup = new Map();
  sources.forEach((s, i) => s.blocks.forEach((b) => lookup.set(`${tags[i]}:${b.id}`, { source: s, block: b })));
  const allText = sources.flatMap((s) => s.blocks.map((b) => b.text)).join('\n');
  const { ground, list, dropped: droppedCount } = makeGrounder(lookup, allText);
  let dropped = 0;

  const sections: ReportSection[] = raw.sections
    .map((s) => {
      let table: ReportSection['table'] = null;
      if (s.table) {
        const rows = s.table.rows.map((r) => s.table!.columns.map((_, i) => (r[i] === null || r[i] === undefined ? '' : String(r[i]).trim())));
        const cells = rows.flat().filter(Boolean);
        const supported = cells.filter((c) => tokenCoverage(c, allText) >= 0.5 || findAllTolerant(allText, c).length > 0);
        if (rows.length && cells.length && supported.length / cells.length >= 0.75) table = { title: s.table.title.trim(), columns: s.table.columns.map((c) => c.trim()), rows };
        else dropped++;
      }
      return { id: shortId('sec'), title: s.title.trim(), paragraphs: list(s.paragraphs), table };
    })
    .filter((s) => s.title && (s.paragraphs.length > 0 || s.table));

  return {
    title: options.title?.trim() || raw.title.trim() || 'Rapport',
    executiveSummary: ground(raw.executiveSummary),
    context: list(raw.context),
    sections,
    findings: list(raw.findings),
    extractedInformation: list(raw.extractedInformation),
    inconsistencies: list(raw.inconsistencies),
    pointsToVerify: list(raw.pointsToVerify),
    conclusion: raw.conclusion ? ground(raw.conclusion) : null,
    recommendations: list(raw.recommendations),
    dropped: dropped + droppedCount(),
  };
}
