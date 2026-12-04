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

export type Workspace = 'analyze' | 'intelligence';
export type DocumentLayout = 'structured' | 'unstructured';

export interface DocumentSummary {
  id: string;
  workspace: Workspace;
  layout: DocumentLayout;
  copiedFrom?: { documentId: string; workspace: Workspace };
  filename: string;
  ext: 'pdf' | 'docx' | 'txt' | 'md' | 'html' | 'png' | 'jpg';
  mime: string;
  size: number;
  sha256: string;
  uploadedAt: string;
  pageCount: number | null;
  headings: { blockId: string; text: string; level: number }[];
  metadata: {
    title?: string;
    author?: string;
    ocrUsed: boolean;
    ocrPages: number[];
    ocrConfidence?: number;
    wordCount: number;
    charCount: number;
    warnings: string[];
  };
  index: { status: 'pending' | 'ready' | 'failed'; embedder?: string; chunks?: number; error?: string };
  blockCount: number;
}

export interface DocumentFull extends DocumentSummary {
  blocks: Block[];
}

export type ChangeStatus = 'pending' | 'accepted' | 'rejected' | 'manually_edited';
export type ChangeCategory =
  | 'spelling'
  | 'grammar'
  | 'punctuation'
  | 'word_usage'
  | 'clarity'
  | 'professional_tone'
  | 'repetition'
  | 'redundant_jargon'
  | 'passive_voice'
  | 'tone_polish'
  | 'syntax'
  | 'style'
  | 'reformulation';

export interface Change {
  id: string;
  source: 'correction' | 'manual';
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

export interface SourceRef {
  blockId: string;
  page?: number;
  section?: string;
}

export type IssueKind = 'contradiction' | 'date' | 'name' | 'quantity' | 'missing_info' | 'logic' | 'terminology' | 'reference' | 'unsupported_claim' | 'identifier' | 'repeated_value';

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

export type EntityType = 'person' | 'organization' | 'date' | 'amount' | 'location' | 'identifier' | 'other';

export interface StructuredData {
  documentType: string;
  entities: { id: string; type: EntityType; value: string; normalized?: string; sourceText: string; blockId: string; uncertain: boolean }[];
  fields: { id: string; name: string; value: string | null; status: 'found' | 'missing' | 'uncertain'; sourceText?: string; blockId?: string }[];
  tables: { id: string; title: string; columns: string[]; rows: string[][]; sourceBlockIds: string[] }[];
  lists: { id: string; title: string; items: string[]; sourceBlockIds: string[] }[];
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

export interface RestructureProposal {
  id: string;
  sections: { title: string; level: number; blockIds: string[] }[];
  merges: { blockIds: string[]; reason: string }[];
  splits: { blockId: string; sentenceIndex: number; reason: string }[];
  rationale: string;
  proposedBlocks: Block[];
  tableOfContents: { title: string; level: number }[];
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

export interface ReviewCounts {
  total: number;
  pending: number;
  accepted: number;
  rejected: number;
  manually_edited: number;
}

export interface Metrics {
  counts: ReviewCounts;
  readability: { original: number; final: number; proposed: number; delta: number };
  clarityGainPercent: number;
  averageConfidence: number | null;
  tone: Tone;
  issues: { total: number; open: number; confirmed: number };
  highlights: { syntacticRewrites: number; clarityRewrites: number; manualEdits: number };
}

export interface AnalysisPayload {
  analysis: AnalysisState;
  workingBlocks: Block[];
  counts: ReviewCounts;
  metrics: Metrics;
  llmConfigured: boolean;
}

export interface DiffSegment {
  op: 'equal' | 'insert' | 'delete';
  text: string;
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
  status?: 'answered' | 'not_found' | 'off_topic' | 'social' | 'command' | 'error';
  citations?: ChatCitation[];
  documentIds: string[];
  createdAt: string;
}

export interface ChatResponse {
  conversationId: string;
  message: ChatMessage;
  retrieval: { mode: 'hybrid' | 'lexical'; passages: { chunkId: string; filename: string; page?: number; section?: string; score: number }[] };
}

export interface Health {
  ok: boolean;
  llm: { provider: string; model: string; configured: boolean };
  embeddings: string;
  limits: { maxFileMb: number; maxFilesPerUpload: number; maxPages: number; acceptedExtensions: string[] };
}

export type ScanStatus = 'pending_scan' | 'scanning' | 'clean' | 'suspicious' | 'infected' | 'scan_failed' | 'not_applicable';

export interface DocumentSecurity {
  id: string;
  workspace: string;
  filename: string;
  sourceType: 'upload' | 'pasted';
  sizeBytes: number;
  sha256: string;
  mimeDetected: string | null;
  scanStatus: ScanStatus;
  scanEngine: string | null;
  scanEngineVersion: string | null;
  signatureVersion: string | null;
  threatName: string | null;
  scannedAt: string | null;
  processingStatus: 'uploaded' | 'processing' | 'ready' | 'failed';
  processingError: string | null;
  uploadedAt: string;
}

export type UploadResult =
  | { ok: true; filename: string; document: DocumentSummary; security?: DocumentSecurity }
  | { ok: false; filename: string; error: { code: string; message: string }; security?: DocumentSecurity };

export interface AuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  avatarUrl: string | null;
  authProvider: 'email' | 'google' | 'github';
  hasPassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AuthConfig {
  providers: ('google' | 'github')[];
  email: boolean;
  emailTransport: 'smtp' | 'outbox' | null;
  devMailbox: boolean;
  verificationRequired: boolean;
  passwordPolicy: { minLength: number };
}

export interface OutboxMessage {
  id: string;
  to: string;
  subject: string;
  text: string;
  links: string[];
  createdAt: string;
}

export type ExportFormat = 'docx' | 'pdf' | 'txt' | 'md' | 'html' | 'json';
export type RichFormat = Exclude<ExportFormat, 'json'>;

export type DiffKind = 'equal' | 'modified' | 'added' | 'deleted' | 'moved';

export interface DiffSide {
  blockId: string;
  index: number;
  type: BlockType;
  level?: number;
  text: string;
}

export interface DiffItem {
  id: string;
  kind: DiffKind;
  left?: DiffSide;
  right?: DiffSide;
  segments?: DiffSegment[];
  similarity?: number;
}

export type CompareVersion = 'original' | 'current' | 'proposed';

export interface CompareSide {
  documentId: string;
  version: CompareVersion;
}

export interface CompareResult {
  left: { label: string; documentId: string };
  right: { label: string; documentId: string };
  items: DiffItem[];
  stats: Record<DiffKind, number>;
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

export interface Overview {
  stats: {
    documents: number;
    analyzeDocuments: number;
    intelligenceDocuments: number;
    processedDocuments: number;
    correctionsApplied: number;
    summaries: number;
    openIssues: number;
    reportsGenerated: number;
  };
}

export type ExportMode = 'auto' | 'preserved' | 'annotated' | 'reconstructed';

export type VoiceSection = 'home' | 'analyze' | 'intelligence' | 'review' | 'reports' | 'grot';

export interface VoiceCommand {
  action: 'navigate' | 'scroll' | 'import_document' | 'start_analysis' | 'generate_summary' | 'correct_selection' | 'read_summary' | 'stop_listening' | 'none';
  section?: VoiceSection | null;
  direction?: 'up' | 'down' | 'top' | 'bottom' | null;
}

export type PipelineRole = 'analysis' | 'retrieval' | 'correction' | 'verification';
export type PipelineStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped' | 'cancelled';

export interface PipelineStep {
  id: string;
  role: PipelineRole;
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
  kind: 'full_analysis' | 'summary_structuring' | 'correction' | 'consistency' | 'question';
  status: 'running' | 'done' | 'partial' | 'failed' | 'cancelled';
  verified: boolean;
  steps: PipelineStep[];
  tokens: number;
  startedAt: string;
  finishedAt?: string;
  error?: string;
}
