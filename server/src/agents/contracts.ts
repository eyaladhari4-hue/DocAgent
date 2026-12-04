import { z } from 'zod';
import { CHANGE_CATEGORIES, ENTITY_TYPES, ISSUE_KINDS, type AgentRole, type PipelineKind } from '../types.js';

export type Tool = 'llm' | 'index';

export const AGENT_TOOLS: Record<AgentRole, readonly Tool[]> = {
  analysis: ['llm'],
  retrieval: ['index'],
  correction: ['llm'],
  verification: ['llm'],
};

export const ROLE_LABEL: Record<AgentRole, string> = {
  analysis: 'Analyse',
  retrieval: 'Recherche',
  correction: 'Correction',
  verification: 'Vérification',
};

export const PIPELINES: Record<PipelineKind, readonly AgentRole[]> = {
  full_analysis: ['analysis', 'retrieval', 'verification'],
  summary_structuring: ['analysis', 'verification'],
  correction: ['correction', 'verification'],
  consistency: ['verification', 'retrieval', 'verification'],
  question: ['retrieval', 'analysis', 'verification'],
};

const Lang = z.enum(['fr', 'en']);
const Instructions = z.string().max(1500).optional();

export const BlockSchema = z.looseObject({
  id: z.string().min(1).max(40),
  index: z.number().int().min(0),
  type: z.enum(['heading', 'paragraph', 'list-item', 'table-row', 'quote', 'code']),
  level: z.number().optional(),
  text: z.string(),
  page: z.number().optional(),
  section: z.string().optional(),
});

const Blocks = z.array(BlockSchema).min(1);

export const SourceRefSchema = z.looseObject({ blockId: z.string().min(1), page: z.number().optional(), section: z.string().optional() });
const EvidenceSchema = SourceRefSchema.extend({ text: z.string().min(1) });

export const ChangeSchema = z.looseObject({
  id: z.string().min(1),
  source: z.enum(['correction', 'manual']),
  blockId: z.string().min(1),
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  original: z.string().min(1),
  proposed: z.string(),
  category: z.enum(CHANGE_CATEGORIES),
  explanation: z.string(),
  confidence: z.number().min(0).max(1).nullable(),
  status: z.literal('pending'),
});

export const IssueSchema = z.looseObject({
  id: z.string().min(1),
  kind: z.enum(ISSUE_KINDS),
  certainty: z.enum(['confirmed', 'possible']),
  description: z.string().min(1),
  originalText: z.string().min(1),
  location: SourceRefSchema,
  evidence: z.array(EvidenceSchema),
  confidence: z.number().min(0).max(1),
  status: z.enum(['open', 'acknowledged', 'resolved', 'dismissed']),
});

const SummaryItemSchema = z.looseObject({ text: z.string().min(1), sources: z.array(SourceRefSchema) });

export const SummarySchema = z.looseObject({
  overview: SummaryItemSchema,
  mainIdeas: z.array(SummaryItemSchema),
  importantFacts: z.array(SummaryItemSchema),
  keyDatesFigures: z.array(SummaryItemSchema),
  decisions: z.array(SummaryItemSchema),
  actionItems: z.array(SummaryItemSchema),
  openQuestions: z.array(SummaryItemSchema),
  outline: z.array(z.looseObject({ heading: z.string().min(1), points: z.array(SummaryItemSchema) })),
  paragraphs: z.array(SummaryItemSchema),
  strategy: z.enum(['direct', 'hierarchical']),
});

const FindingSchema = z.looseObject({ blockId: z.string(), excerpt: z.string(), detail: z.string(), suggestion: z.string().optional(), evidence: z.array(EvidenceSchema).optional() });

export const ComprehensionSchema = z.looseObject({
  documentType: z.string(),
  summary: z.string(),
  errors: z.looseObject({ count: z.number().int().min(0), examples: z.array(FindingSchema) }),
  structure: z.looseObject({ count: z.number().int().min(0), suggestions: z.array(FindingSchema) }),
  coherence: z.looseObject({ count: z.number().int().min(0), issues: z.array(FindingSchema) }),
  quality: z.number().min(0).max(100),
  coverage: z.number().min(0).max(1),
});

export const StructuredDataOutSchema = z.looseObject({
  documentType: z.string(),
  entities: z.array(z.looseObject({ id: z.string(), type: z.enum(ENTITY_TYPES), value: z.string(), sourceText: z.string(), blockId: z.string(), uncertain: z.boolean() })),
  fields: z.array(z.looseObject({ id: z.string(), name: z.string().min(1), value: z.string().nullable(), status: z.enum(['found', 'missing', 'uncertain']) })),
  tables: z.array(z.looseObject({ columns: z.array(z.string()).min(1), rows: z.array(z.array(z.string())) })),
  lists: z.array(z.looseObject({ items: z.array(z.string()) })),
});

export const RestructureSchema = z.looseObject({
  id: z.string().min(1),
  sections: z.array(z.looseObject({ title: z.string().min(1), level: z.number().int().min(1).max(3), blockIds: z.array(z.string()) })).min(1),
  proposedBlocks: z.array(BlockSchema).min(1),
  basedOnRevision: z.number().int().min(0),
  status: z.literal('pending'),
});

export const PassageSchema = z.object({
  chunkId: z.string().min(1),
  documentId: z.string().min(1),
  filename: z.string(),
  blockIds: z.array(z.string()),
  paragraphIds: z.array(z.string()),
  page: z.number().optional(),
  pageEnd: z.number().optional(),
  section: z.string().optional(),
  text: z.string().min(1),
  score: z.number(),
});
export type Passage = z.infer<typeof PassageSchema>;

const ReportItemSchema = z.looseObject({
  text: z.string().min(1),
  sources: z.array(z.looseObject({ documentId: z.string().min(1), blockId: z.string().min(1), filename: z.string() })),
  verified: z.boolean(),
});

export const ReportOutputSchema = z.looseObject({
  title: z.string().min(1),
  executiveSummary: ReportItemSchema.nullable(),
  context: z.array(ReportItemSchema),
  sections: z.array(z.looseObject({ id: z.string(), title: z.string().min(1), paragraphs: z.array(ReportItemSchema) })),
  findings: z.array(ReportItemSchema),
  extractedInformation: z.array(ReportItemSchema),
  inconsistencies: z.array(ReportItemSchema),
  pointsToVerify: z.array(ReportItemSchema),
  conclusion: ReportItemSchema.nullable(),
  recommendations: z.array(ReportItemSchema),
  dropped: z.number().int().min(0),
});

export const ReportParagraphsSchema = z.array(ReportItemSchema).min(1);

export const ReportSourceSchema = z.looseObject({
  doc: z.looseObject({ id: z.string().min(1), sessionId: z.string().min(1), filename: z.string() }),
  state: z.looseObject({ documentId: z.string().min(1) }),
  blocks: z.array(BlockSchema),
});

export const Contracts = {
  analysis: {
    overviewIn: z.object({ blocks: Blocks, lang: Lang, instructions: Instructions }),
    overviewOut: z.object({ result: ComprehensionSchema, dropped: z.number().int().min(0) }),
    summaryIn: z.object({
      blocks: Blocks,
      lang: Lang,
      instructions: Instructions,
      scope: z.looseObject({ kind: z.enum(['document', 'blocks', 'passage']) }),
      length: z.enum(['quick', 'standard', 'detailed']),
      format: z.enum(['key_points', 'paragraphs', 'structured']),
      focus: z.enum(['full', 'decisions', 'citations']),
    }),
    summaryOut: z.object({ summary: SummarySchema, dropped: z.number().int().min(0) }),
    structureIn: z.object({ blocks: Blocks, lang: Lang, instructions: Instructions }),
    structureOut: z.object({ data: StructuredDataOutSchema, dropped: z.number().int().min(0) }),
    restructureIn: z.object({ blocks: Blocks, lang: Lang, instructions: Instructions, revision: z.number().int().min(0) }),
    restructureOut: RestructureSchema,
    answerIn: z.object({ question: z.string().min(1).max(2000), catalogue: z.string(), history: z.string(), passages: z.array(PassageSchema) }),
    answerOut: z.object({
      status: z.enum(['answered', 'not_found', 'off_topic']),
      answer: z.string(),
      citations: z.array(z.object({ chunkId: z.string(), quote: z.string() })),
    }),
    reportIn: z.object({ sources: z.array(ReportSourceSchema).min(1).max(10), title: z.string().optional(), instructions: z.string().max(1500) }),
    reportOut: ReportOutputSchema,
    sectionIn: z.object({ sources: z.array(ReportSourceSchema).min(1).max(10), title: z.string().min(1), instructions: z.string().max(1500), passages: z.array(PassageSchema) }),
    sectionOut: ReportParagraphsSchema,
  },
  retrieval: {
    searchIn: z.object({ queries: z.array(z.string().min(1).max(2000)).min(1).max(40), k: z.number().int().min(1).max(20) }),
    searchOut: z.object({ results: z.array(z.object({ query: z.string(), passages: z.array(PassageSchema) })) }),
  },
  correction: {
    correctIn: z.object({ blocks: Blocks, lang: Lang, instructions: Instructions, tone: z.enum(['formal', 'concise', 'creative']) }),
    correctOut: z.object({ changes: z.array(ChangeSchema), dropped: z.number().int().min(0), failedSections: z.number().int().min(0), totalSections: z.number().int().min(1) }),
    rewriteIn: z.object({
      passage: z.string().min(1).max(20_000),
      context: z.string().max(4000),
      instruction: z.string().min(1).max(600),
      operation: z.enum(['rephrase', 'simplify', 'expand', 'tone', 'correct', 'custom']),
    }),
    rewriteOut: z.object({ rewritten: z.string().min(1), explanation: z.string() }),
  },
  verification: {
    consistencyIn: z.object({ blocks: Blocks, lang: Lang, instructions: Instructions }),
    consistencyOut: z.object({ issues: z.array(IssueSchema), dropped: z.number().int().min(0) }),
    overviewIn: z.object({ blocks: Blocks, overview: ComprehensionSchema, passages: z.array(PassageSchema) }),
    issuesIn: z.object({ blocks: Blocks, issues: z.array(IssueSchema), passages: z.array(PassageSchema) }),
    changesIn: z.object({ blocks: Blocks, changes: z.array(ChangeSchema) }),
    summaryIn: z.object({ blocks: Blocks, summary: SummarySchema }),
    structureIn: z.object({ blocks: Blocks, data: StructuredDataOutSchema }),
    restructureIn: z.object({ blocks: Blocks, proposal: RestructureSchema }),
    rewriteIn: z.object({ passage: z.string().min(1), rewritten: z.string().min(1), operation: z.string(), documentText: z.string() }),
    answerIn: z.object({
      answer: z.object({ status: z.enum(['answered', 'not_found', 'off_topic']), answer: z.string(), citations: z.array(z.object({ chunkId: z.string(), quote: z.string() })) }),
      passages: z.array(PassageSchema),
      documentIds: z.array(z.string().min(1)).min(1),
    }),
    reportIn: z.object({ report: ReportOutputSchema, sources: z.array(ReportSourceSchema).min(1) }),
    paragraphsIn: z.object({ paragraphs: ReportParagraphsSchema, sources: z.array(ReportSourceSchema).min(1) }),
  },
} as const;

export interface Verdict<T> {
  output: T;
  kept: number;
  rejected: number;
  problems: string[];
  retry: boolean;
}

export function verdictSchema<S extends z.ZodTypeAny>(output: S) {
  return z.object({ output, kept: z.number().int().min(0), rejected: z.number().int().min(0), problems: z.array(z.string()), retry: z.boolean() });
}
