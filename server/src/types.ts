export type BlockType = 'heading' | 'paragraph' | 'list-item' | 'table-row' | 'quote' | 'code';

export interface Block {
  id: string;
  index: number;
  type: BlockType;
  level?: number;
  text: string;
  page?: number;
  section?: string;
}

export type SupportedExtension = 'pdf' | 'docx' | 'txt' | 'md' | 'html' | 'png' | 'jpg';

export interface DocumentMetadata {
  title?: string;
  author?: string;
  ocrUsed: boolean;
  ocrPages: number[];
  ocrConfidence?: number;
  wordCount: number;
  charCount: number;
  warnings: string[];
}

export interface IndexInfo {
  status: 'pending' | 'ready' | 'failed';
  embedder?: string;
  chunks?: number;
  error?: string;
}

export type Workspace = 'analyze' | 'intelligence';
export const WORKSPACES: Workspace[] = ['analyze', 'intelligence'];

export type DocumentLayout = 'structured' | 'unstructured';

export interface DocumentRecord {
  userId?: string;
  id: string;
  sessionId: string;
  workspace: Workspace;
  layout: DocumentLayout;
  copiedFrom?: { documentId: string; workspace: Workspace };
  filename: string;
  ext: SupportedExtension;
  mime: string;
  size: number;
  sha256: string;
  uploadedAt: string;
  pageCount: number | null;
  headings: { blockId: string; text: string; level: number }[];
  blocks: Block[];
  metadata: DocumentMetadata;
  index: IndexInfo;
}

export type ChangeStatus = 'pending' | 'accepted' | 'rejected' | 'manually_edited';

export const CHANGE_CATEGORIES = [
  'spelling',
  'grammar',
  'punctuation',
  'word_usage',
  'clarity',
  'professional_tone',
  'repetition',
  'redundant_jargon',
  'passive_voice',
  'tone_polish',
  'syntax',
  'style',
  'reformulation',
] as const;
export type ChangeCategory = (typeof CHANGE_CATEGORIES)[number];

export type ChangeSource = 'correction' | 'manual';

export interface Change {
  id: string;
  source: ChangeSource;
  blockId: string;
  start: number;
  end: number;
  original: string;
  proposed: string;
  category: ChangeCategory;
  explanation: string;
  confidence: number | null;
  status: ChangeStatus;
  editedText?: string;
  page?: number;
  section?: string;
  createdAt: string;
  decidedAt?: string;
}

export const ISSUE_KINDS = [
  'contradiction',
  'date',
  'name',
  'quantity',
  'missing_info',
  'logic',
  'terminology',
  'reference',
  'unsupported_claim',
  'identifier',
  'repeated_value',
] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

export interface SourceRef {
  blockId: string;
  page?: number;
  section?: string;
}

export interface ConsistencyIssue {
  id: string;
  kind: IssueKind;
  certainty: 'confirmed' | 'possible';
  description: string;
  originalText: string;
  location: SourceRef;
  evidence: (SourceRef & { text: string })[];
  suggestedResolution?: string;
  confidence: number;
  status: 'open' | 'acknowledged' | 'resolved' | 'dismissed';
  resolution?: string;
}

export const ENTITY_TYPES = ['person', 'organization', 'date', 'amount', 'location', 'identifier', 'other'] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export interface StructuredEntity {
  id: string;
  type: EntityType;
  value: string;
  normalized?: string;
  sourceText: string;
  blockId: string;
  uncertain: boolean;
}

export interface StructuredField {
  id: string;
  name: string;
  value: string | null;
  status: 'found' | 'missing' | 'uncertain';
  sourceText?: string;
  blockId?: string;
}

export interface StructuredTable {
  id: string;
  title: string;
  columns: string[];
  rows: string[][];
  sourceBlockIds: string[];
}

export interface StructuredList {
  id: string;
  title: string;
  items: string[];
  sourceBlockIds: string[];
}

export interface StructuredData {
  documentType: string;
  entities: StructuredEntity[];
  fields: StructuredField[];
  tables: StructuredTable[];
  lists: StructuredList[];
  editedByUser: boolean;
  updatedAt: string;
}

export type SummaryLength = 'quick' | 'standard' | 'detailed';
export type SummaryFormat = 'key_points' | 'paragraphs' | 'structured';
export type SummaryFocus = 'full' | 'decisions' | 'citations';

export type Scope =
  | { kind: 'document' }
  | { kind: 'blocks'; blockIds: string[] }
  | { kind: 'passage'; start: { blockId: string; offset: number }; end: { blockId: string; offset: number } };

export interface SummaryItem {
  text: string;
  sources: SourceRef[];
}

export interface Summary {
  length: SummaryLength;
  format: SummaryFormat;
  overview: SummaryItem;
  mainIdeas: SummaryItem[];
  importantFacts: SummaryItem[];
  keyDatesFigures: SummaryItem[];
  decisions: SummaryItem[];
  actionItems: SummaryItem[];
  openQuestions: SummaryItem[];
  outline: { heading: string; points: SummaryItem[] }[];
  paragraphs: SummaryItem[];
  focus: SummaryFocus;
  scope: Scope;
  strategy: 'direct' | 'hierarchical';
  sectionCount: number;
  generatedAt: string;
  model: string;
}

export type TaskName = 'comprehension' | 'correction' | 'consistency' | 'structuring' | 'restructure' | 'summary';
export const TASK_NAMES: TaskName[] = ['comprehension', 'correction', 'consistency', 'structuring', 'restructure', 'summary'];

export interface TaskRun {
  task: TaskName;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  progress: number;
  detail?: string;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export type Tone = 'formal' | 'concise' | 'creative';

export interface OverviewFinding {
  blockId: string;
  excerpt: string;
  detail: string;
  suggestion?: string;
  evidence?: (SourceRef & { text: string })[];
}

export interface Comprehension {
  documentType: string;
  summary: string;
  errors: { count: number; examples: OverviewFinding[] };
  structure: { count: number; suggestions: OverviewFinding[] };
  coherence: { count: number; issues: OverviewFinding[] };
  stats: { words: number; paragraphs: number; headings: number; sentences: number; avgSentenceWords: number; longSentences: number; readability: number };
  quality: number;
  coverage: number;
  generatedAt: string;
}

export interface RestructureSection {
  title: string;
  level: number;
  blockIds: string[];
}

export interface RestructureProposal {
  id: string;
  sections: RestructureSection[];
  merges: { blockIds: string[]; reason: string }[];
  splits: { blockId: string; sentenceIndex: number; reason: string }[];
  rationale: string;
  proposedBlocks: Block[];
  tableOfContents: { title: string; level: number }[];
  basedOnRevision: number;
  status: 'pending' | 'applied' | 'rejected';
  createdAt: string;
  decidedAt?: string;
}

export type TargetedOperation = 'rephrase' | 'simplify' | 'expand' | 'tone' | 'correct' | 'custom';

export interface TargetedEdit {
  id: string;
  blockId: string;
  selection?: { start: number; end: number; text: string };
  instruction: string;
  operation: TargetedOperation;
  before: string;
  after: string;
  editedText?: string;
  status: 'pending' | 'accepted' | 'rejected' | 'manually_edited';
  createdAt: string;
  decidedAt?: string;
}

export interface AnalysisState {
  documentId: string;
  status: 'idle' | 'running' | 'done' | 'partial' | 'failed';
  jobId?: string;
  tone: Tone;
  tasks: Record<TaskName, TaskRun>;
  changes: Change[];
  archivedChanges: Change[];
  issues: ConsistencyIssue[];
  structure: StructuredData | null;
  summary: Summary | null;
  blockOverrides: Record<string, string>;
  comprehension: Comprehension | null;
  restructure: RestructureProposal | null;
  targetedEdits: TargetedEdit[];
  working: Block[] | null;
  scopes: Partial<Record<TaskName, Scope>>;
  instructions: string;
  notes: string[];
  startedAt?: string;
  finishedAt?: string;
  revision: number;
  pipelines?: Partial<Record<TaskName, PipelineRun>>;
}

export interface ChatCitation {
  chunkId: string;
  documentId: string;
  filename: string;
  paragraphIds?: string[];
  page?: number;
  section?: string;
  quote: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status?: 'answered' | 'not_found' | 'off_topic' | 'social' | 'error';
  citations?: ChatCitation[];
  documentIds: string[];
  createdAt: string;
}

export interface Conversation {
  id: string;
  sessionId: string;
  documentIds: string[];
  messages: ChatMessage[];
  createdAt: string;
}

export interface ReportItem {
  text: string;
  sources: { documentId: string; blockId: string; filename: string; page?: number; section?: string }[];
  verified: boolean;
}

export interface ReportSection {
  id: string;
  title: string;
  paragraphs: ReportItem[];
  table: { title: string; columns: string[]; rows: string[][] } | null;
}

export interface Report {
  id: string;
  sessionId: string;
  title: string;
  documentIds: string[];
  instructions: string;
  status: 'running' | 'done' | 'failed';
  error?: string;
  progress: number;
  executiveSummary: ReportItem | null;
  context: ReportItem[];
  sections: ReportSection[];
  findings: ReportItem[];
  extractedInformation: ReportItem[];
  inconsistencies: ReportItem[];
  pointsToVerify: ReportItem[];
  conclusion: ReportItem | null;
  recommendations: ReportItem[];
  editedByUser: boolean;
  createdAt: string;
  updatedAt: string;
  pipeline?: PipelineRun;
}

export type AgentRole = 'analysis' | 'retrieval' | 'correction' | 'verification';
export const AGENT_ROLES: AgentRole[] = ['analysis', 'retrieval', 'correction', 'verification'];

export type PipelineKind = 'full_analysis' | 'summary_structuring' | 'correction' | 'consistency' | 'question';

export type PipelineStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped' | 'cancelled';

export interface PipelineStep {
  id: string;
  role: AgentRole;
  label: string;
  status: PipelineStepStatus;
  attempts: number;
  tokens: number;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  detail?: string;
  error?: string;
}

export interface PipelineRun {
  id: string;
  kind: PipelineKind;
  status: 'running' | 'done' | 'partial' | 'failed' | 'cancelled';
  verified: boolean;
  steps: PipelineStep[];
  tokens: number;
  startedAt: string;
  finishedAt?: string;
  error?: string;
}
