import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { AppError, toAppError } from '../errors.js';
import { EXPORT_FORMATS, exportBaseName, exportBlocks, exportDocument, exportStructured, RICH_FORMATS, type ExportFormat, type ExportMode, type RichFormat } from '../export/exporter.js';
import { reportToBlocks, summaryToBlocks } from '../export/rich.js';
import { claimLegacySession, LEGACY_COOKIE, legacySummary } from '../account/legacy.js';
import type { OAuthService } from '../auth/oauth.js';
import type { AuthService } from '../auth/service.js';
import { isUsable, toSecurity } from '../db/documents.js';
import { copyDocument, ingestText, ingestUpload, removeDocument, rescanDocument, type SecurityDeps } from '../ingest/service.js';
import { createAuthRouter, requireAuth, sameOriginGuard } from './auth.js';
import { ACCEPTED_EXTENSIONS } from '../ingest/validate.js';
import { Orchestrator } from '../agents/orchestrator.js';
import { cancelTasks, startTasks, UNIFIED_PASS, type IntelligenceDeps } from '../intelligence/documentIntelligenceService.js';
import { cancelReport, regenerateSection, reportSources, startReport } from '../intelligence/reportJobs.js';
import { verifyReportItem } from '../intelligence/tasks/report.js';
import { StructuredDataSchema } from '../intelligence/tasks/structuring.js';
import { detectOperation } from '../intelligence/tasks/targeted.js';
import type { LLMProvider } from '../llm/provider.js';
import { answerQuestion } from '../rag/chat.js';
import type { Retriever } from '../rag/retriever.js';
import { compareBlocks } from '../review/compare.js';
import {
  buildBlocks,
  bulkDecide,
  clearBlockOverride,
  computeComparison,
  computeMetrics,
  decideChange,
  resetBlockToOriginal,
  resetBlockToSuggestion,
  reviewCounts,
  setBlockOverride,
  workingBlocks,
} from '../review/changes.js';
import type { Store } from '../store/store.js';
import { TASK_NAMES, WORKSPACES, type DocumentRecord, type Report, type TargetedEdit, type TaskName, type Workspace } from '../types.js';
import { isShortId, isUuid, shortId } from '../util/ids.js';
import { logger } from '../util/logger.js';
import { interpretVoiceCommand } from '../voice/interpret.js';

export interface AppDeps {
  config: AppConfig;
  store: Store;
  llm: LLMProvider;
  retriever: Retriever;
  auth: AuthService;
  oauth: OAuthService;
  security: SecurityDeps;
  staticDir?: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    sessionId: string;
  }
}

function documentSummary(doc: DocumentRecord) {
  const { blocks, sessionId: _session, ...rest } = doc;
  return { ...rest, blockCount: blocks.length };
}

function contentDisposition(filename: string): string {
  const ascii = filename.normalize('NFD').replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

const asyncRoute =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError('BAD_REQUEST', 'Requête invalide.', result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  return result.data;
}

const param = (req: Request, name: string): string => String(req.params[name] ?? '');

function abortOnClose(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
}

const ToneSchema = z.enum(['formal', 'concise', 'creative']);
const WorkspaceSchema = z.enum(WORKSPACES as [Workspace, ...Workspace[]]);
const ScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('document') }),
  z.object({ kind: z.literal('blocks'), blockIds: z.array(z.string().max(40)).min(1).max(2000) }),
  z.object({
    kind: z.literal('passage'),
    start: z.object({ blockId: z.string().max(40), offset: z.number().int().min(0) }),
    end: z.object({ blockId: z.string().max(40), offset: z.number().int().min(0) }),
  }),
]);
const SummaryOptionsSchema = z.object({
  length: z.enum(['quick', 'standard', 'detailed']).default('standard'),
  format: z.enum(['key_points', 'paragraphs', 'structured']).default('key_points'),
  focus: z.enum(['full', 'decisions', 'citations']).default('full'),
});

export function createApp(deps: AppDeps): express.Express {
  const { config, store, llm, retriever, auth, oauth, security } = deps;
  const intelligence: IntelligenceDeps = { llm, store, config, retriever };
  const orchestrator = new Orchestrator({ llm, config, retriever });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
          'img-src': ["'self'", 'data:', 'blob:'],
          'connect-src': ["'self'"],
          'worker-src': ["'self'", 'blob:'],
          'media-src': ["'self'", 'blob:'],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', sameOriginGuard(config));

  const generalLimiter = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-8', legacyHeaders: false });
  const heavyLimiter = rateLimit({
    windowMs: 60_000,
    limit: config.limits.heavyRequestsPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError('RATE_LIMITED', 'Trop de requêtes, patientez une minute.')),
  });
  app.use('/api', generalLimiter);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.limits.maxFileBytes, files: config.limits.maxFilesPerUpload, fields: 10, parts: config.limits.maxFilesPerUpload + 10 },
    defParamCharset: 'utf8',
  } as multer.Options);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      llm: { provider: llm.name, model: llm.model, configured: llm.configured },
      embeddings: retriever.embedderName,
      limits: {
        maxFileMb: Math.round(config.limits.maxFileBytes / 1048576),
        maxFilesPerUpload: config.limits.maxFilesPerUpload,
        maxPages: config.limits.maxPages,
        acceptedExtensions: ACCEPTED_EXTENSIONS,
      },
    });
  });

  app.use('/api/auth', createAuthRouter({ config, auth, oauth }));
  app.use('/api', requireAuth(auth));

  const uploadLimiter = rateLimit({
    windowMs: 60_000,
    limit: config.security.uploadsPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => (req as Request).owner.userId,
    handler: (_req, _res, next) => next(new AppError('RATE_LIMITED', 'Trop d’imports en une minute : patientez avant d’importer d’autres fichiers.')),
  });

  const usableIds = (req: Request, ids: string[]) => {
    for (const id of ids) {
      const row = isUuid(id) ? security.documents.get(req.owner.userId, id) : null;
      if (!row) throw new AppError('NOT_FOUND', 'Document introuvable.');
      if (!isUsable(row)) throw new AppError('DOCUMENT_BLOCKED', `« ${row.original_filename} » est bloqué par l’analyse de sécurité : il ne peut pas être utilisé.`);
    }
  };

  app.get('/api/security/status', asyncRoute(async (_req, res) => {
    const engine = await security.scanner.engineStatus();
    res.json({ antivirus: engine.configured ? (engine.available ? 'available' : 'unavailable') : 'not_configured', engine: engine.version?.engine ?? null, engineVersion: engine.version?.engineVersion ?? null, signatureVersion: engine.version?.signatureVersion ?? null });
  }));

  app.get('/api/documents/security', (req, res) => {
    res.json({ documents: security.documents.listBlocked(req.owner.userId).map(toSecurity) });
  });

  app.use('/api/documents/:id', (req, _res, next) => {
    const id = String(req.params.id ?? '');
    if (!isUuid(id)) return next();
    const row = security.documents.get(req.owner.userId, id);
    if (!row) return next(new AppError('NOT_FOUND', 'Document introuvable.'));
    if (req.method === 'DELETE' && req.path === '/') return next();
    if (req.path === '/rescan' || req.path === '/security') return next();
    if (!isUsable(row)) return next(new AppError('DOCUMENT_BLOCKED', 'Ce document est bloqué par l’analyse de sécurité : il ne peut être ni ouvert, ni traité, ni téléchargé.', { document: toSecurity(row) }));
    next();
  });

  app.get('/api/documents/:id/security', (req, res) => {
    const row = security.documents.get(req.owner.userId, param(req, 'id'));
    if (!row) throw new AppError('NOT_FOUND', 'Document introuvable.');
    res.json({ document: toSecurity(row) });
  });

  app.post(
    '/api/documents/:id/rescan',
    uploadLimiter,
    asyncRoute(async (req, res) => {
      const { row, document } = await rescanDocument(ingestDeps, req.owner, param(req, 'id'));
      res.json({ security: toSecurity(row), document: document ? documentSummary(document) : null });
    }),
  );

  app.get('/api/account/legacy', (req, res) => {
    res.json(legacySummary(ingestDeps, req.cookies?.[LEGACY_COOKIE]));
  });

  app.post(
    '/api/account/claim-legacy',
    asyncRoute(async (req, res) => {
      const result = await claimLegacySession(ingestDeps, req.owner, req.cookies?.[LEGACY_COOKIE]);
      res.clearCookie(LEGACY_COOKIE, { path: '/' });
      res.json(result);
    }),
  );

  const fontDir = join(config.serverRoot, 'assets', 'fonts');
  const sendDownload = (res: Response, out: { buffer: Buffer; mime: string; filename: string }) => {
    res.setHeader('content-type', out.mime);
    res.setHeader('content-disposition', contentDisposition(out.filename));
    res.setHeader('x-content-type-options', 'nosniff');
    res.send(out.buffer);
  };
  const richFormat = (value: unknown): RichFormat => {
    const format = String(value ?? '');
    if (!(RICH_FORMATS as readonly string[]).includes(format)) throw new AppError('BAD_REQUEST', `Format d'export invalide. Formats : ${RICH_FORMATS.join(', ')}.`);
    return format as RichFormat;
  };
  const ingestDeps = { config, store, retriever, security };

  app.post(
    '/api/documents',
    heavyLimiter,
    uploadLimiter,
    upload.array('files', config.limits.maxFilesPerUpload),
    asyncRoute(async (req, res) => {
      const workspace = parse(WorkspaceSchema, (req.body as Record<string, unknown> | undefined)?.workspace);
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) throw new AppError('INVALID_UPLOAD', 'Aucun fichier reçu. Utilisez le champ « files ».');
      const results = [];
      for (const file of files) {
        try {
          const doc = await ingestUpload(ingestDeps, req.owner, workspace, file.originalname, file.buffer, { declaredMime: file.mimetype });
          results.push({ ok: true as const, filename: doc.filename, document: documentSummary(doc), security: toSecurity(security.documents.byId(doc.id)!) });
        } catch (error) {
          const e = toAppError(error, 'EXTRACTION_FAILED');
          const blocked = (e.details as { document?: unknown } | undefined)?.document;
          results.push({ ok: false as const, filename: file.originalname, error: { code: e.code, message: e.message }, ...(blocked ? { security: blocked } : {}) });
        }
      }
      const anyOk = results.some((r) => r.ok);
      const firstError = results.find((r) => !r.ok);
      const status = anyOk ? 201 : firstError && !firstError.ok ? new AppError(firstError.error.code, '').status : 400;
      res.status(status).json({ results });
    }),
  );

  app.post(
    '/api/documents/text',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      const body = parse(
        z.object({ workspace: WorkspaceSchema, title: z.string().max(200).default(''), text: z.string().min(1).max(500_000), format: z.enum(['txt', 'md']).default('txt') }),
        req.body,
      );
      if (!body.text.trim()) throw new AppError('EMPTY_DOCUMENT', 'Le texte collé est vide.');
      const doc = await ingestText(ingestDeps, req.owner, body.workspace, body.title, body.text, body.format);
      res.status(201).json({ document: documentSummary(doc) });
    }),
  );

  app.post(
    '/api/documents/:id/copy',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      const { workspace } = parse(z.object({ workspace: WorkspaceSchema }), req.body);
      const doc = await copyDocument(ingestDeps, req.owner, param(req, 'id'), workspace);
      res.status(201).json({ document: documentSummary(doc) });
    }),
  );

  app.get('/api/documents', (req, res) => {
    const workspace = req.query.workspace === undefined ? undefined : parse(WorkspaceSchema, req.query.workspace);
    const usable = new Set(security.documents.listByUser(req.owner.userId).filter(isUsable).map((r) => r.id));
    res.json({ documents: store.listDocuments(req.sessionId, workspace).filter((d) => usable.has(d.id)).map(documentSummary) });
  });

  app.get('/api/documents/:id', (req, res) => {
    const doc = store.getDocument(req.sessionId, param(req, 'id'));
    res.json({ document: { ...documentSummary(doc), blocks: doc.blocks } });
  });

  app.delete(
    '/api/documents/:id',
    asyncRoute(async (req, res) => {
      const id = param(req, 'id');
      const stored = store.listDocuments(req.sessionId).some((d) => d.id === id);
      if (stored && store.getAnalysis(req.sessionId, id).status === 'running') throw new AppError('CONFLICT', 'Traitement en cours : suppression impossible.');
      await removeDocument(ingestDeps, req.owner, id);
      res.status(204).end();
    }),
  );

  app.get(
    '/api/documents/:id/original',
    asyncRoute(async (req, res) => {
      const doc = store.getDocument(req.sessionId, param(req, 'id'));
      const buffer = await store.readOriginal(req.sessionId, doc.id);
      sendDownload(res, { buffer, mime: doc.mime, filename: doc.filename });
    }),
  );

  const analysisPayload = (sessionId: string, docId: string) => {
    const doc = store.getDocument(sessionId, docId);
    const state = store.getAnalysis(sessionId, docId);
    return {
      analysis: state,
      workingBlocks: workingBlocks(doc, state),
      counts: reviewCounts(state),
      metrics: computeMetrics(doc, state),
      llmConfigured: llm.configured,
    };
  };

  app.post('/api/documents/:id/analysis', heavyLimiter, (req, res) => {
    const body = parse(
      z.object({
        tasks: z.array(z.enum(TASK_NAMES as [TaskName, ...TaskName[]])).optional(),
        unified: z.boolean().optional(),
        tone: ToneSchema.optional(),
        summary: SummaryOptionsSchema.optional(),
        instructions: z.string().max(1500).optional(),
        scope: ScopeSchema.optional(),
      }),
      req.body ?? {},
    );
    const docId = param(req, 'id');
    const { jobId } = startTasks(intelligence, req.sessionId, docId, {
      tasks: body.unified ? UNIFIED_PASS : body.tasks,
      tone: body.tone,
      summary: body.summary,
      instructions: body.instructions,
      scope: body.scope,
    });
    res.status(202).json({ jobId, ...analysisPayload(req.sessionId, docId) });
  });

  app.get('/api/documents/:id/analysis', (req, res) => {
    res.json(analysisPayload(req.sessionId, param(req, 'id')));
  });

  app.post('/api/documents/:id/analysis/cancel', (req, res) => {
    const docId = param(req, 'id');
    cancelTasks(intelligence, req.sessionId, docId);
    res.status(202).json(analysisPayload(req.sessionId, docId));
  });

  app.post('/api/documents/:id/summary', heavyLimiter, (req, res) => {
    const body = parse(SummaryOptionsSchema.extend({ scope: ScopeSchema.optional() }), req.body ?? {});
    const { scope, ...options } = body;
    const { jobId } = startTasks(intelligence, req.sessionId, param(req, 'id'), { tasks: ['summary'], summary: options, scope });
    res.status(202).json({ jobId, ...analysisPayload(req.sessionId, param(req, 'id')) });
  });

  app.get(
    '/api/documents/:id/summary/export',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      const doc = store.getDocument(req.sessionId, param(req, 'id'));
      const state = store.getAnalysis(req.sessionId, doc.id);
      if (!state.summary) throw new AppError('NOT_FOUND', 'Aucune synthèse pour ce document : générez-la d’abord.');
      const format = richFormat(req.query.format);
      const out = await exportBlocks(summaryToBlocks(state.summary, doc.filename), format, `Synthèse — ${doc.filename}`, exportBaseName(doc.filename).replace(/_revise$/, '_synthese'), fontDir);
      sendDownload(res, out);
    }),
  );

  app.post('/api/documents/:id/tone', heavyLimiter, (req, res) => {
    const { tone } = parse(z.object({ tone: ToneSchema }), req.body ?? {});
    const { jobId } = startTasks(intelligence, req.sessionId, param(req, 'id'), { tasks: ['correction'], tone });
    res.status(202).json({ jobId, ...analysisPayload(req.sessionId, param(req, 'id')) });
  });

  app.patch('/api/documents/:id/changes/:changeId', (req, res) => {
    const docId = param(req, 'id');
    store.getDocument(req.sessionId, docId);
    const changeId = param(req, 'changeId');
    if (!isShortId(changeId)) throw new AppError('NOT_FOUND', 'Modification introuvable.');
    const body = parse(z.object({ action: z.enum(['accept', 'reject', 'edit', 'reset']), text: z.string().max(20_000).optional() }), req.body);
    const change = store.updateAnalysis(req.sessionId, docId, (state) => decideChange(state, changeId, body.action, body.text));
    res.json({ change, ...analysisPayload(req.sessionId, docId) });
  });

  app.post('/api/documents/:id/changes/bulk', (req, res) => {
    const docId = param(req, 'id');
    store.getDocument(req.sessionId, docId);
    const { action } = parse(z.object({ action: z.enum(['accept_all', 'reject_all', 'reset_all']) }), req.body);
    const affected = store.updateAnalysis(req.sessionId, docId, (state) => bulkDecide(state, action));
    res.json({ affected, ...analysisPayload(req.sessionId, docId) });
  });

  app.put('/api/documents/:id/blocks/:blockId', (req, res) => {
    const docId = param(req, 'id');
    const doc = store.getDocument(req.sessionId, docId);
    const { text } = parse(z.object({ text: z.string().max(100_000) }), req.body);
    store.updateAnalysis(req.sessionId, docId, (state) => setBlockOverride(doc, state, param(req, 'blockId'), text));
    res.json(analysisPayload(req.sessionId, docId));
  });

  app.delete('/api/documents/:id/blocks/:blockId', (req, res) => {
    const docId = param(req, 'id');
    const doc = store.getDocument(req.sessionId, docId);
    store.updateAnalysis(req.sessionId, docId, (state) => clearBlockOverride(doc, state, param(req, 'blockId')));
    res.json(analysisPayload(req.sessionId, docId));
  });

  app.post('/api/documents/:id/blocks/:blockId/reset', (req, res) => {
    const docId = param(req, 'id');
    const doc = store.getDocument(req.sessionId, docId);
    const { to } = parse(z.object({ to: z.enum(['original', 'suggestion']) }), req.body);
    const blockId = param(req, 'blockId');
    store.updateAnalysis(req.sessionId, docId, (state) => (to === 'original' ? resetBlockToOriginal(doc, state, blockId) : resetBlockToSuggestion(doc, state, blockId)));
    res.json(analysisPayload(req.sessionId, docId));
  });

  app.patch('/api/documents/:id/issues/:issueId', (req, res) => {
    const docId = param(req, 'id');
    store.getDocument(req.sessionId, docId);
    const issueId = param(req, 'issueId');
    const { status, resolution } = parse(z.object({ status: z.enum(['open', 'acknowledged', 'resolved', 'dismissed']), resolution: z.string().max(2000).optional() }), req.body);
    store.updateAnalysis(req.sessionId, docId, (state) => {
      const found = state.issues.find((i) => i.id === issueId);
      if (!found) throw new AppError('NOT_FOUND', 'Point de cohérence introuvable.');
      found.status = status;
      if (resolution !== undefined) found.resolution = resolution.trim();
      return found;
    });
    res.json(analysisPayload(req.sessionId, docId));
  });

  app.put('/api/documents/:id/structure', (req, res) => {
    const docId = param(req, 'id');
    const data = parse(StructuredDataSchema, req.body);
    store.updateAnalysis(req.sessionId, docId, (state) => {
      state.structure = { ...data, editedByUser: true, updatedAt: new Date().toISOString() };
    });
    res.json(analysisPayload(req.sessionId, docId));
  });

  app.get('/api/documents/:id/structure/export', (req, res) => {
    const doc = store.getDocument(req.sessionId, param(req, 'id'));
    const state = store.getAnalysis(req.sessionId, doc.id);
    if (!state.structure) throw new AppError('NOT_FOUND', "Aucune donnée structurée : lancez d'abord la structuration des données.");
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const target = typeof req.query.target === 'string' ? req.query.target.slice(0, 60) : undefined;
    sendDownload(res, exportStructured(state.structure, doc.filename, format, target));
  });

  app.get('/api/documents/:id/comprehension/export', (req, res) => {
    const doc = store.getDocument(req.sessionId, param(req, 'id'));
    const state = store.getAnalysis(req.sessionId, doc.id);
    if (!state.comprehension) throw new AppError('NOT_FOUND', "Aucun résultat d'analyse pour ce document.");
    sendDownload(res, { buffer: Buffer.from(JSON.stringify(state.comprehension, null, 2), 'utf8'), mime: 'application/json; charset=utf-8', filename: `${exportBaseName(doc.filename).replace(/_revise$/, '_analyse')}.json` });
  });

  app.post('/api/documents/:id/restructure/:action', (req, res) => {
    const docId = param(req, 'id');
    const doc = store.getDocument(req.sessionId, docId);
    const action = param(req, 'action');
    if (action !== 'apply' && action !== 'reject') throw new AppError('NOT_FOUND', 'Action inconnue.');
    if (store.getAnalysis(req.sessionId, docId).status === 'running') throw new AppError('CONFLICT', 'Traitement en cours : réessayez dans un instant.');
    store.updateAnalysis(req.sessionId, docId, (state) => {
      const proposal = state.restructure;
      if (!proposal || proposal.status !== 'pending') throw new AppError('NOT_FOUND', 'Aucune proposition de structure en attente.');
      const now = new Date().toISOString();
      proposal.decidedAt = now;
      if (action === 'reject') {
        proposal.status = 'rejected';
        return;
      }
      const current = buildBlocks(doc, state, 'final');
      const stillValid = proposal.proposedBlocks.filter((b) => b.type !== 'heading').every((b) => current.some((c) => b.text.includes(c.text) || c.text.includes(b.text)));
      if (!stillValid) throw new AppError('CONFLICT', 'Le document a changé depuis la proposition : relancez la structuration.');
      proposal.status = 'applied';
      state.archivedChanges.push(...state.changes.filter((c) => c.status !== 'pending'));
      state.changes = [];
      state.blockOverrides = {};
      for (const edit of state.targetedEdits) {
        if (edit.status === 'pending') {
          edit.status = 'rejected';
          edit.decidedAt = now;
        }
      }
      state.issues = [];
      state.working = proposal.proposedBlocks;
      state.tasks.correction = { task: 'correction', status: 'pending', progress: 0 };
      state.tasks.consistency = { task: 'consistency', status: 'pending', progress: 0 };
      state.notes.push('Nouvelle structure appliquée : relancez la correction et la cohérence sur le document réorganisé.');
    });
    res.json(analysisPayload(req.sessionId, docId));
  });

  app.get('/api/documents/:id/comparison', (req, res) => {
    const doc = store.getDocument(req.sessionId, param(req, 'id'));
    res.json(computeComparison(doc, store.getAnalysis(req.sessionId, doc.id)));
  });

  app.get(
    '/api/documents/:id/export',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      const format = String(req.query.format ?? '');
      if (!(EXPORT_FORMATS as readonly string[]).includes(format)) {
        throw new AppError('BAD_REQUEST', `Format d'export invalide. Formats : ${EXPORT_FORMATS.join(', ')}.`);
      }
      const mode = parse(z.enum(['auto', 'preserved', 'annotated', 'reconstructed']).default('auto'), req.query.mode) as ExportMode;
      const doc = store.getDocument(req.sessionId, param(req, 'id'));
      const original = doc.ext === 'docx' || doc.ext === 'pdf' ? await store.readOriginal(req.sessionId, doc.id) : undefined;
      const out = await exportDocument(doc, store.getAnalysis(req.sessionId, doc.id), format as ExportFormat, fontDir, { mode, original });
      res.setHeader('x-export-mode', out.mode);
      sendDownload(res, out);
    }),
  );

  app.post(
    '/api/documents/:id/simplify-preview',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      const docId = param(req, 'id');
      const doc = store.getDocument(req.sessionId, docId);
      const body = parse(
        z.object({
          blockId: z.string().max(40),
          workspace: WorkspaceSchema,
          selection: z.object({ start: z.number().int().min(0), end: z.number().int().min(1) }).optional(),
        }),
        req.body,
      );
      if (doc.workspace !== body.workspace) throw new AppError('FORBIDDEN', "Ce document n'appartient pas à l'espace de travail courant.");
      if (!llm.configured) throw new AppError('LLM_NOT_CONFIGURED', "Aucune clé d'API LLM n'est configurée (GROQ_API_KEY).");
      const final = buildBlocks(doc, store.getAnalysis(req.sessionId, docId), 'final');
      const index = final.findIndex((b) => b.id === body.blockId);
      if (index < 0) throw new AppError('NOT_FOUND', 'Paragraphe introuvable dans la version actuelle.');
      const block = final[index];
      if (body.selection && (body.selection.end > block.text.length || body.selection.start >= body.selection.end)) throw new AppError('BAD_REQUEST', 'Sélection hors du paragraphe.');
      const passage = body.selection ? block.text.slice(body.selection.start, body.selection.end) : block.text;
      if (!passage.trim()) throw new AppError('BAD_REQUEST', 'Le passage sélectionné est vide.');
      const { output, run } = await orchestrator.rewrite(
        { sessionId: req.sessionId, documentIds: [docId], workspace: doc.workspace, signal: abortOnClose(res), meta: { documentId: docId, userId: req.owner.userId } },
        {
          passage,
          context: final.slice(Math.max(0, index - 2), index + 3).map((b) => b.text).join('\n\n'),
          instruction: 'Simplifie ce passage pour une lecture facile, en gardant tous les faits, dates, chiffres et termes techniques.',
          operation: 'simplify',
          documentText: final.map((b) => b.text).join('\n'),
        },
      );
      res.json({ blockId: block.id, original: passage, simplified: output.rewritten, explanation: output.explanation, pipeline: run });
    }),
  );

  app.post(
    '/api/documents/:id/targeted-edits',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      const docId = param(req, 'id');
      const doc = store.getDocument(req.sessionId, docId);
      const body = parse(
        z.object({
          blockId: z.string().max(40),
          selection: z.object({ start: z.number().int().min(0), end: z.number().int().min(1) }).optional(),
          instruction: z.string().min(2).max(600),
          operation: z.enum(['rephrase', 'simplify', 'expand', 'tone', 'correct', 'custom']).optional(),
        }),
        req.body,
      );
      if (!llm.configured) throw new AppError('LLM_NOT_CONFIGURED', "Aucune clé d'API LLM n'est configurée (GROQ_API_KEY).");
      const state = store.getAnalysis(req.sessionId, docId);
      const final = buildBlocks(doc, state, 'final');
      const index = final.findIndex((b) => b.id === body.blockId);
      if (index < 0) throw new AppError('NOT_FOUND', 'Paragraphe introuvable dans la version actuelle.');
      const block = final[index];
      if (body.selection && (body.selection.end > block.text.length || body.selection.start >= body.selection.end)) throw new AppError('BAD_REQUEST', 'Sélection hors du paragraphe.');
      const operation = body.operation ?? detectOperation(body.instruction);
      const passage = body.selection ? block.text.slice(body.selection.start, body.selection.end) : block.text;
      if (!passage.trim()) throw new AppError('BAD_REQUEST', 'Le passage sélectionné est vide.');
      const { output, run } = await orchestrator.rewrite(
        { sessionId: req.sessionId, documentIds: [docId], workspace: doc.workspace, signal: abortOnClose(res), meta: { documentId: docId, userId: req.owner.userId } },
        {
          passage,
          context: final.slice(Math.max(0, index - 2), index + 3).map((b) => b.text).join('\n\n'),
          instruction: body.instruction,
          operation,
          documentText: final.map((b) => b.text).join('\n'),
        },
      );
      const explanation = output.explanation;
      const after = body.selection ? block.text.slice(0, body.selection.start) + output.rewritten + block.text.slice(body.selection.end) : output.rewritten;
      const edit: TargetedEdit = {
        id: shortId('ted'),
        blockId: block.id,
        ...(body.selection ? { selection: { ...body.selection, text: block.text.slice(body.selection.start, body.selection.end) } } : {}),
        instruction: body.instruction.trim(),
        operation,
        before: block.text,
        after,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      store.updateAnalysis(req.sessionId, docId, (s) => {
        s.targetedEdits.push(edit);
        if (explanation) s.notes.push(`Modification proposée : ${explanation}`);
      });
      res.status(201).json({ edit, explanation, pipeline: run, ...analysisPayload(req.sessionId, docId) });
    }),
  );

  app.patch('/api/documents/:id/targeted-edits/:editId', (req, res) => {
    const docId = param(req, 'id');
    const doc = store.getDocument(req.sessionId, docId);
    const editId = param(req, 'editId');
    const body = parse(z.object({ action: z.enum(['accept', 'reject', 'edit']), text: z.string().max(20_000).optional() }), req.body);
    const edit = store.updateAnalysis(req.sessionId, docId, (state) => {
      const found = state.targetedEdits.find((e) => e.id === editId);
      if (!found) throw new AppError('NOT_FOUND', 'Proposition introuvable.');
      if (found.status !== 'pending') throw new AppError('CONFLICT', 'Cette proposition a déjà été traitée.');
      if (body.action === 'reject') {
        found.status = 'rejected';
      } else {
        const current = buildBlocks(doc, state, 'final').find((b) => b.id === found.blockId);
        if (!current || current.text !== found.before) throw new AppError('CONFLICT', 'Le paragraphe a changé depuis la proposition : générez une nouvelle proposition.');
        const text = body.action === 'edit' ? (body.text ?? '') : found.after;
        if (body.action === 'edit' && !text.trim()) throw new AppError('BAD_REQUEST', 'Le texte modifié est vide.');
        setBlockOverride(doc, state, found.blockId, text);
        found.status = body.action === 'edit' ? 'manually_edited' : 'accepted';
        if (body.action === 'edit') found.editedText = text;
      }
      found.decidedAt = new Date().toISOString();
      return found;
    });
    res.json({ edit, ...analysisPayload(req.sessionId, docId) });
  });

  const SideSchema = z.object({ documentId: z.string().max(64), version: z.enum(['original', 'current', 'proposed']).default('current') });
  const VERSION_LABEL = { original: 'original', current: 'version de travail validée', proposed: 'proposition de l’IA' } as const;
  const resolveSide = (sessionId: string, side: z.infer<typeof SideSchema>) => {
    const doc = store.getDocument(sessionId, side.documentId);
    const state = store.getAnalysis(sessionId, doc.id);
    const blocks = side.version === 'original' ? doc.blocks : buildBlocks(doc, state, side.version === 'current' ? 'final' : 'proposed');
    return { doc, blocks, label: `${doc.filename} — ${VERSION_LABEL[side.version]}` };
  };

  app.post('/api/compare', (req, res) => {
    const body = parse(z.object({ left: SideSchema, right: SideSchema }), req.body);
    usableIds(req, [body.left.documentId, body.right.documentId]);
    const left = resolveSide(req.sessionId, body.left);
    const right = resolveSide(req.sessionId, body.right);
    const result = compareBlocks(left.blocks, right.blocks);
    res.json({ left: { label: left.label, documentId: left.doc.id }, right: { label: right.label, documentId: right.doc.id }, ...result });
  });

  app.get('/api/reports', (req, res) => {
    res.json({ reports: store.listReports(req.sessionId) });
  });

  app.post('/api/reports', heavyLimiter, (req, res) => {
    const body = parse(z.object({ documentIds: z.array(z.string().max(64)).min(1).max(10), title: z.string().max(200).optional(), instructions: z.string().max(1500).optional() }), req.body);
    usableIds(req, body.documentIds);
    const report = startReport({ llm, store, config }, req.sessionId, body);
    res.status(202).json({ report });
  });

  app.post('/api/reports/:id/cancel', (req, res) => {
    const report = store.getReport(req.sessionId, param(req, 'id'));
    cancelReport(report.id);
    res.status(202).json({ report });
  });

  app.get('/api/reports/:id', (req, res) => {
    res.json({ report: store.getReport(req.sessionId, param(req, 'id')) });
  });

  app.post('/api/reports/:id/regenerate', heavyLimiter, (req, res) => {
    const existing = store.getReport(req.sessionId, param(req, 'id'));
    usableIds(req, existing.documentIds);
    const report = startReport({ llm, store, config }, req.sessionId, { documentIds: existing.documentIds, title: existing.title, instructions: existing.instructions }, existing);
    res.status(202).json({ report });
  });

  app.post(
    '/api/reports/:id/sections/:sectionId/regenerate',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      usableIds(req, store.getReport(req.sessionId, param(req, 'id')).documentIds);
      const report = await regenerateSection({ llm, store, retriever, config }, req.sessionId, param(req, 'id'), param(req, 'sectionId'));
      res.json({ report });
    }),
  );

  const ReportItemSchema = z.object({
    text: z.string().max(5000),
    sources: z.array(z.object({ documentId: z.string().max(64), blockId: z.string().max(40), filename: z.string().max(300), page: z.number().optional(), section: z.string().max(300).optional() })).max(50),
  });
  const ItemList = z.array(ReportItemSchema).max(60);
  const ReportEditSchema = z.object({
    title: z.string().min(1).max(200),
    executiveSummary: ReportItemSchema.nullable(),
    context: ItemList,
    sections: z
      .array(
        z.object({
          id: z.string().max(40),
          title: z.string().min(1).max(300),
          paragraphs: ItemList,
          table: z.object({ title: z.string().max(300), columns: z.array(z.string().max(200)).min(1).max(20), rows: z.array(z.array(z.string().max(1000))).max(300) }).nullable(),
        }),
      )
      .max(40),
    findings: ItemList,
    extractedInformation: ItemList,
    inconsistencies: ItemList,
    pointsToVerify: ItemList,
    conclusion: ReportItemSchema.nullable(),
    recommendations: ItemList,
  });

  app.put('/api/reports/:id', (req, res) => {
    const report = store.getReport(req.sessionId, param(req, 'id'));
    if (report.status !== 'done') throw new AppError('CONFLICT', 'Le rapport n’est pas encore prêt.');
    const data = parse(ReportEditSchema, req.body);
    const sources = reportSources(store, req.sessionId, report.documentIds);
    const verify = (item: z.infer<typeof ReportItemSchema>) => verifyReportItem(item, sources);
    const updated: Partial<Report> = {
      title: data.title,
      executiveSummary: data.executiveSummary ? verify(data.executiveSummary) : null,
      context: data.context.map(verify),
      sections: data.sections.map((s) => ({ ...s, paragraphs: s.paragraphs.map(verify) })),
      findings: data.findings.map(verify),
      extractedInformation: data.extractedInformation.map(verify),
      inconsistencies: data.inconsistencies.map(verify),
      pointsToVerify: data.pointsToVerify.map(verify),
      conclusion: data.conclusion ? verify(data.conclusion) : null,
      recommendations: data.recommendations.map(verify),
    };
    Object.assign(report, updated, { editedByUser: true, updatedAt: new Date().toISOString() });
    store.saveReport(report);
    res.json({ report });
  });

  app.delete(
    '/api/reports/:id',
    asyncRoute(async (req, res) => {
      const report = store.getReport(req.sessionId, param(req, 'id'));
      await store.deleteReport(req.sessionId, report.id);
      res.status(204).end();
    }),
  );

  app.get(
    '/api/reports/:id/export',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      const report = store.getReport(req.sessionId, param(req, 'id'));
      if (report.status !== 'done') throw new AppError('CONFLICT', 'Le rapport n’est pas encore prêt.');
      const format = richFormat(req.query.format);
      const base = report.title.replace(/[^\p{L}\p{N}._ -]+/gu, '_').trim().slice(0, 80) || 'rapport';
      const names = report.documentIds.map((id) => {
        try {
          return store.getDocument(req.sessionId, id).filename;
        } catch {
          return 'document supprimé';
        }
      });
      const out = await exportBlocks(reportToBlocks(report, names), format, report.title, base, fontDir);
      sendDownload(res, out);
    }),
  );

  app.get('/api/overview', (req, res) => {
    const usable = new Set(security.documents.listByUser(req.owner.userId).filter(isUsable).map((r) => r.id));
    const docs = store.listDocuments(req.sessionId).filter((d) => usable.has(d.id));
    const states = docs.map((d) => store.getAnalysis(req.sessionId, d.id));
    const db = security.documents.stats(req.owner.userId);
    const reports = store.listReports(req.sessionId);
    const applied = (status: string) => status === 'accepted' || status === 'manually_edited';
    res.json({
      stats: {
        documents: db.ready,
        analyzeDocuments: db.analyze,
        intelligenceDocuments: db.intelligence,
        blockedFiles: db.blocked,
        pendingScans: db.pending,
        processedDocuments: states.filter((s) => Object.values(s.tasks).some((t) => t.status === 'done')).length,
        correctionsApplied: states.reduce((n, s) => n + [...s.changes, ...s.archivedChanges].filter((c) => applied(c.status)).length + s.targetedEdits.filter((e) => applied(e.status)).length, 0),
        summaries: states.filter((s) => s.summary).length,
        openIssues: states.reduce((n, s) => n + s.issues.filter((i) => i.status === 'open').length, 0),
        reportsGenerated: reports.filter((r) => r.status === 'done').length,
      },
    });
  });

  app.post(
    '/api/voice/interpret',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      const { transcript } = parse(z.object({ transcript: z.string().min(1).max(300) }), req.body);
      res.json({ command: await interpretVoiceCommand(llm, transcript) });
    }),
  );

  app.post(
    '/api/chat',
    heavyLimiter,
    asyncRoute(async (req, res) => {
      const body = parse(
        z.object({
          question: z.string().min(1).max(2000),
          documentIds: z.array(z.string().max(64)).max(20),
          conversationId: z.string().max(64).optional(),
          workspace: WorkspaceSchema.optional(),
        }),
        req.body,
      );
      usableIds(req, body.documentIds);
      res.json(await answerQuestion({ llm, store, retriever, config }, { sessionId: req.sessionId, ...body, signal: abortOnClose(res) }));
    }),
  );

  app.get('/api/conversations/:id', (req, res) => {
    res.json({ conversation: store.getConversation(req.sessionId, param(req, 'id')) });
  });

  app.use('/api', (_req, _res, next) => next(new AppError('NOT_FOUND', 'Route API inconnue.')));

  const staticDir = deps.staticDir ?? resolve(config.serverRoot, '..', 'web', 'dist');
  if (existsSync(join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(join(staticDir, 'index.html')));
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    let appError: AppError;
    if (error instanceof multer.MulterError) {
      appError =
        error.code === 'LIMIT_FILE_SIZE'
          ? new AppError('FILE_TOO_LARGE', `Fichier trop volumineux (maximum ${Math.round(config.limits.maxFileBytes / 1048576)} Mo).`)
          : error.code === 'LIMIT_FILE_COUNT'
            ? new AppError('TOO_MANY_FILES', `Trop de fichiers (maximum ${config.limits.maxFilesPerUpload} par envoi).`)
            : new AppError('INVALID_UPLOAD', `Envoi invalide (${error.code}).`);
    } else if (error instanceof SyntaxError && 'body' in (error as object)) {
      appError = new AppError('BAD_REQUEST', 'Corps JSON invalide.');
    } else {
      appError = toAppError(error);
    }
    if (appError.status >= 500) logger.error('http.error', { code: appError.code, message: appError.message });
    res.status(appError.status).json({ error: { code: appError.code, message: appError.message, ...(appError.details ? { details: appError.details } : {}) } });
  });

  return app;
}

