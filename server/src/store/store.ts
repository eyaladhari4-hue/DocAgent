import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '../errors.js';
import { TASK_NAMES, type AnalysisState, type Conversation, type DocumentRecord, type Report, type TaskName, type TaskRun, type Workspace } from '../types.js';
import { isSessionId, isUuid } from '../util/ids.js';
import { logger } from '../util/logger.js';

interface SessionData {
  documents: Map<string, DocumentRecord>;
  analyses: Map<string, AnalysisState>;
  conversations: Map<string, Conversation>;
  reports: Map<string, Report>;
}

export function emptyAnalysis(documentId: string): AnalysisState {
  const tasks = Object.fromEntries(TASK_NAMES.map((task): [TaskName, TaskRun] => [task, { task, status: 'pending', progress: 0 }])) as Record<TaskName, TaskRun>;
  return {
    documentId,
    status: 'idle',
    tone: 'formal',
    tasks,
    changes: [],
    archivedChanges: [],
    issues: [],
    structure: null,
    summary: null,
    blockOverrides: {},
    comprehension: null,
    restructure: null,
    targetedEdits: [],
    working: null,
    scopes: {},
    instructions: '',
    notes: [],
    revision: 0,
  };
}

function migrateAnalysis(state: AnalysisState, doc: DocumentRecord): AnalysisState {
  const fresh = emptyAnalysis(doc.id);
  state.tasks ??= fresh.tasks;
  for (const task of TASK_NAMES) state.tasks[task] ??= fresh.tasks[task];
  state.working ??= null;
  if (!state.comprehension || !('errors' in state.comprehension)) state.comprehension = null;
  state.restructure ??= null;
  state.targetedEdits ??= [];
  state.archivedChanges ??= [];
  state.scopes ??= {};
  state.instructions ??= '';
  if (state.tone !== 'formal' && state.tone !== 'concise' && state.tone !== 'creative') state.tone = 'formal';
  return state;
}

function migrateDocument(doc: DocumentRecord): DocumentRecord {
  doc.workspace ??= 'analyze';
  doc.layout ??= 'structured';
  return doc;
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(value), 'utf8');
  await rename(tmp, path);
}

export class Store {
  private readonly sessions = new Map<string, SessionData>();
  private readonly writeQueues = new Map<string, Promise<void>>();

  constructor(private readonly dataDir: string) {}

  async init(): Promise<void> {
    const root = join(this.dataDir, 'sessions');
    await mkdir(root, { recursive: true });
    for (const sessionId of await readdir(root).catch(() => [] as string[])) {
      if (!isSessionId(sessionId)) continue;
      const session = this.session(sessionId);
      const docsDir = join(root, sessionId, 'documents');
      for (const docId of await readdir(docsDir).catch(() => [] as string[])) {
        if (!isUuid(docId)) continue;
        try {
          const doc = migrateDocument(JSON.parse(await readFile(join(docsDir, docId, 'document.json'), 'utf8')) as DocumentRecord);
          doc.index = { status: 'pending' };
          session.documents.set(docId, doc);
          const analysis = migrateAnalysis(
            await readFile(join(docsDir, docId, 'analysis.json'), 'utf8').then(
              (raw) => JSON.parse(raw) as AnalysisState,
              () => emptyAnalysis(docId),
            ),
            doc,
          );
          if (analysis.status === 'running') {
            analysis.status = 'failed';
            analysis.notes = [...analysis.notes, "L'analyse a été interrompue par un redémarrage du serveur."];
            for (const run of Object.values(analysis.tasks)) {
              if (run.status === 'running' || run.status === 'pending') {
                run.status = 'failed';
                run.error = 'Interrompu par un redémarrage du serveur.';
              }
            }
          }
          session.analyses.set(docId, analysis);
        } catch (error) {
          logger.warn('store.load_document_failed', { docId, error: String(error) });
        }
      }
      const reportsDir = join(root, sessionId, 'reports');
      for (const file of await readdir(reportsDir).catch(() => [] as string[])) {
        try {
          const report = JSON.parse(await readFile(join(reportsDir, file), 'utf8')) as Report;
          if (report.status === 'running') {
            report.status = 'failed';
            report.error = 'Génération interrompue par un redémarrage du serveur.';
          }
          session.reports.set(report.id, report);
        } catch {
          continue;
        }
      }
      const convDir = join(root, sessionId, 'conversations');
      for (const file of await readdir(convDir).catch(() => [] as string[])) {
        try {
          const conv = JSON.parse(await readFile(join(convDir, file), 'utf8')) as Conversation;
          if (isUuid(conv.id)) session.conversations.set(conv.id, conv);
        } catch {
          continue;
        }
      }
    }
  }

  private session(sessionId: string): SessionData {
    if (!isSessionId(sessionId)) throw new AppError('BAD_REQUEST', 'Session invalide.');
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = { documents: new Map(), analyses: new Map(), conversations: new Map(), reports: new Map() };
      this.sessions.set(sessionId, session);
    }
    return session;
  }

  private docDir(sessionId: string, docId: string): string {
    return join(this.dataDir, 'sessions', sessionId, 'documents', docId);
  }

  private persist(key: string, task: () => Promise<void>): Promise<void> {
    const previous = this.writeQueues.get(key) ?? Promise.resolve();
    const next = previous.then(task, task).catch((error) => logger.error('store.persist_failed', { key, error: String(error) }));
    this.writeQueues.set(key, next);
    return next;
  }

  async flush(): Promise<void> {
    await Promise.all(this.writeQueues.values());
  }

  async addDocument(doc: DocumentRecord, original: Buffer): Promise<void> {
    const dir = this.docDir(doc.sessionId, doc.id);
    await mkdir(dir, { recursive: true });
    const originalPath = join(dir, 'original.bin');
    await writeFile(originalPath, original, { flag: 'wx' });
    await chmod(originalPath, 0o444);
    await writeJsonAtomic(join(dir, 'document.json'), doc);
    const session = this.session(doc.sessionId);
    session.documents.set(doc.id, doc);
    session.analyses.set(doc.id, migrateAnalysis(emptyAnalysis(doc.id), doc));
    await this.persistAnalysis(doc.sessionId, doc.id);
  }

  listDocuments(sessionId: string, workspace?: Workspace): DocumentRecord[] {
    return [...this.session(sessionId).documents.values()].filter((d) => !workspace || d.workspace === workspace).sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt));
  }

  getDocument(sessionId: string, docId: string): DocumentRecord {
    if (!isUuid(docId)) throw new AppError('NOT_FOUND', 'Document introuvable.');
    const doc = this.session(sessionId).documents.get(docId);
    if (!doc) throw new AppError('NOT_FOUND', 'Document introuvable.');
    return doc;
  }

  setIndexInfo(sessionId: string, docId: string, index: DocumentRecord['index']): void {
    this.getDocument(sessionId, docId).index = index;
  }

  async readOriginal(sessionId: string, docId: string): Promise<Buffer> {
    this.getDocument(sessionId, docId);
    return readFile(join(this.docDir(sessionId, docId), 'original.bin'));
  }

  async deleteDocument(sessionId: string, docId: string): Promise<void> {
    this.getDocument(sessionId, docId);
    const session = this.session(sessionId);
    session.documents.delete(docId);
    session.analyses.delete(docId);
    await this.persist(`${sessionId}/${docId}`, async () => {
      await rm(this.docDir(sessionId, docId), { recursive: true, force: true });
    });
  }

  getAnalysis(sessionId: string, docId: string): AnalysisState {
    this.getDocument(sessionId, docId);
    const session = this.session(sessionId);
    let analysis = session.analyses.get(docId);
    if (!analysis) {
      analysis = migrateAnalysis(emptyAnalysis(docId), this.getDocument(sessionId, docId));
      session.analyses.set(docId, analysis);
    }
    return analysis;
  }

  updateAnalysis<T>(sessionId: string, docId: string, mutate: (state: AnalysisState) => T): T {
    const state = this.getAnalysis(sessionId, docId);
    const result = mutate(state);
    state.revision += 1;
    void this.persistAnalysis(sessionId, docId);
    return result;
  }

  private persistAnalysis(sessionId: string, docId: string): Promise<void> {
    return this.persist(`${sessionId}/${docId}`, async () => {
      const state = this.session(sessionId).analyses.get(docId);
      if (!state) return;
      await writeJsonAtomic(join(this.docDir(sessionId, docId), 'analysis.json'), state);
    });
  }

  hasSession(sessionId: string): boolean {
    if (!isSessionId(sessionId)) return false;
    const session = this.sessions.get(sessionId);
    return Boolean(session && (session.documents.size > 0 || session.reports.size > 0 || session.conversations.size > 0));
  }

  async reassignSession(from: string, to: string): Promise<DocumentRecord[]> {
    if (!isSessionId(from) || !isSessionId(to) || from === to) throw new AppError('BAD_REQUEST', 'Session invalide.');
    await this.flush();
    const source = this.session(from);
    const target = this.session(to);
    const moved: DocumentRecord[] = [];
    for (const [docId, doc] of source.documents) {
      if (target.documents.has(docId)) continue;
      const fromDir = this.docDir(from, docId);
      const toDir = this.docDir(to, docId);
      await mkdir(join(this.dataDir, 'sessions', to, 'documents'), { recursive: true });
      await rename(fromDir, toDir);
      doc.sessionId = to;
      await writeJsonAtomic(join(toDir, 'document.json'), doc);
      target.documents.set(docId, doc);
      const analysis = source.analyses.get(docId);
      if (analysis) target.analyses.set(docId, analysis);
      moved.push(doc);
    }
    for (const report of source.reports.values()) {
      report.sessionId = to;
      this.saveReport(report);
    }
    for (const conv of source.conversations.values()) {
      conv.sessionId = to;
      this.saveConversation(conv);
    }
    this.sessions.delete(from);
    await this.flush();
    await rm(join(this.dataDir, 'sessions', from), { recursive: true, force: true });
    return moved;
  }

  async purgeSession(sessionId: string): Promise<void> {
    if (!isSessionId(sessionId)) throw new AppError('BAD_REQUEST', 'Session invalide.');
    await this.flush();
    this.sessions.delete(sessionId);
    await rm(join(this.dataDir, 'sessions', sessionId), { recursive: true, force: true });
  }

  listReports(sessionId: string): Report[] {
    return [...this.session(sessionId).reports.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getReport(sessionId: string, reportId: string): Report {
    if (!isUuid(reportId)) throw new AppError('NOT_FOUND', 'Rapport introuvable.');
    const report = this.session(sessionId).reports.get(reportId);
    if (!report) throw new AppError('NOT_FOUND', 'Rapport introuvable.');
    return report;
  }

  saveReport(report: Report): void {
    this.session(report.sessionId).reports.set(report.id, report);
    void this.persist(`${report.sessionId}/report/${report.id}`, async () => {
      const dir = join(this.dataDir, 'sessions', report.sessionId, 'reports');
      await mkdir(dir, { recursive: true });
      await writeJsonAtomic(join(dir, `${report.id}.json`), report);
    });
  }

  async deleteReport(sessionId: string, reportId: string): Promise<void> {
    this.getReport(sessionId, reportId);
    this.session(sessionId).reports.delete(reportId);
    await this.persist(`${sessionId}/report/${reportId}`, async () => {
      await rm(join(this.dataDir, 'sessions', sessionId, 'reports', `${reportId}.json`), { force: true });
    });
  }

  getConversation(sessionId: string, conversationId: string): Conversation {
    if (!isUuid(conversationId)) throw new AppError('NOT_FOUND', 'Conversation introuvable.');
    const conv = this.session(sessionId).conversations.get(conversationId);
    if (!conv) throw new AppError('NOT_FOUND', 'Conversation introuvable.');
    return conv;
  }

  listConversations(sessionId: string): Conversation[] {
    return [...this.session(sessionId).conversations.values()];
  }

  saveConversation(conv: Conversation): void {
    this.session(conv.sessionId).conversations.set(conv.id, conv);
    void this.persist(`${conv.sessionId}/conv/${conv.id}`, async () => {
      const dir = join(this.dataDir, 'sessions', conv.sessionId, 'conversations');
      await mkdir(dir, { recursive: true });
      await writeJsonAtomic(join(dir, `${conv.id}.json`), conv);
    });
  }
}
