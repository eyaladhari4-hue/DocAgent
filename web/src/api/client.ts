import type {
  AnalysisPayload,
  AuthConfig,
  AuthUser,
  Change,
  DocumentSecurity,
  ChatResponse,
  CompareResult,
  CompareSide,
  DiffSegment,
  DocumentFull,
  DocumentSummary,
  OutboxMessage,
  ExportFormat,
  ExportMode,
  Health,
  Overview,
  Report,
  RichFormat,
  Scope,
  StructuredData,
  SummaryFocus,
  SummaryFormat,
  SummaryLength,
  TargetedEdit,
  TargetedOperation,
  TaskName,
  Tone,
  UploadResult,
  VoiceCommand,
  Workspace,
} from '../types';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const SERVER_DOWN_MESSAGE = 'Le serveur DocuHero ne répond pas (HTTP 502) : il est encore en démarrage, il s’est arrêté ou il n’est pas lancé. Regardez le terminal où tourne « npm run dev », attendez la ligne « server.listening », puis réessayez.';
const NETWORK_MESSAGE = 'Connexion au serveur DocuHero impossible. Vérifiez que le serveur est démarré et votre connexion réseau.';

let onUnauthenticated: (() => void) | null = null;

export function setUnauthenticatedHandler(handler: (() => void) | null): void {
  onUnauthenticated = handler;
}

async function request<T>(path: string, init: RequestInit = {}, keepErrorBody?: (body: unknown) => boolean): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'same-origin', ...init, headers: { accept: 'application/json', ...init.headers } });
  } catch {
    throw new ApiError('NETWORK', NETWORK_MESSAGE, 0);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text && res.status >= 502 && res.status <= 504) throw new ApiError('SERVER_UNREACHABLE', SERVER_DOWN_MESSAGE, res.status);
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError('BAD_RESPONSE', `Réponse inattendue du serveur (HTTP ${res.status}).`, res.status);
  }
  if (!res.ok && !keepErrorBody?.(body)) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    if (res.status === 401 && err?.code === 'UNAUTHENTICATED' && !path.startsWith('/api/auth/')) onUnauthenticated?.();
    throw new ApiError(err?.code ?? 'HTTP_ERROR', err?.message ?? `Erreur HTTP ${res.status}`, res.status);
  }
  return body as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function download(path: string): Promise<{ filename: string; size: number; mode: string | null }> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'same-origin' });
  } catch {
    throw new ApiError('NETWORK', NETWORK_MESSAGE, 0);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(body?.error?.code ?? 'EXPORT_FAILED', body?.error?.message ?? `Échec du téléchargement (HTTP ${res.status}).`, res.status);
  }
  const blob = await res.blob();
  if (blob.size === 0) throw new ApiError('EXPORT_FAILED', 'Le fichier reçu est vide.', res.status);
  const disposition = res.headers.get('content-disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename="([^"]+)"/i.exec(disposition)?.[1];
  const filename = encoded ? decodeURIComponent(encoded) : (plain ?? 'document');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { filename, size: blob.size, mode: res.headers.get('x-export-mode') };
}

export const api = {
  health: () => request<Health>('/api/health'),

  authConfig: () => request<AuthConfig>('/api/auth/config'),
  me: () => request<{ user: AuthUser }>('/api/auth/me').then((r) => r.user),
  login: (email: string, password: string) => request<{ user: AuthUser }>('/api/auth/login', json('POST', { email, password })).then((r) => r.user),
  register: (email: string, password: string, displayName: string) =>
    request<{ status: 'signed_in'; user: AuthUser } | { status: 'check_email'; message: string }>('/api/auth/register', json('POST', { email, password, displayName })),
  logout: () => request<void>('/api/auth/logout', json('POST')),
  updateProfile: (body: { displayName?: string; avatarUrl?: string | null }) => request<{ user: AuthUser }>('/api/auth/me', json('PATCH', body)).then((r) => r.user),
  forgotPassword: (email: string) => request<{ message: string }>('/api/auth/password/forgot', json('POST', { email })),
  resetPassword: (token: string, password: string) => request<{ message: string }>('/api/auth/password/reset', json('POST', { token, password })),
  verifyEmail: (token: string) => request<{ user: AuthUser }>('/api/auth/email/verify', json('POST', { token })).then((r) => r.user),
  resendVerification: () => request<{ message: string }>('/api/auth/email/resend', json('POST')),
  resendVerificationFor: (email: string) => request<{ message: string }>('/api/auth/email/resend-public', json('POST', { email })),
  devOutbox: () => request<{ directory: string; messages: OutboxMessage[] }>('/api/auth/dev/outbox'),
  legacyStatus: () => request<{ available: boolean; documents: number; reports: number }>('/api/account/legacy'),
  claimLegacy: () => request<{ documents: number; reports: number }>('/api/account/claim-legacy', json('POST')),
  securityStatus: () => request<{ antivirus: 'available' | 'unavailable' | 'not_configured'; engine: string | null; engineVersion: string | null; signatureVersion: string | null }>('/api/security/status'),
  blockedFiles: () => request<{ documents: DocumentSecurity[] }>('/api/documents/security').then((r) => r.documents),
  rescan: (id: string) => request<{ security: DocumentSecurity; document: DocumentSummary | null }>(`/api/documents/${id}/rescan`, json('POST')),

  listDocuments: () => request<{ documents: DocumentSummary[] }>('/api/documents').then((r) => r.documents),
  copyDocument: (id: string, workspace: Workspace) => request<{ document: DocumentSummary }>(`/api/documents/${id}/copy`, json('POST', { workspace })).then((r) => r.document),
  getDocument: (id: string) => request<{ document: DocumentFull }>(`/api/documents/${id}`).then((r) => r.document),
  deleteDocument: (id: string) => request<void>(`/api/documents/${id}`, { method: 'DELETE' }),
  uploadDocuments: (files: File[], workspace: Workspace) => {
    const form = new FormData();
    form.append('workspace', workspace);
    for (const f of files) form.append('files', f, f.name);
    const hasResults = (body: unknown) => typeof body === 'object' && body !== null && Array.isArray((body as { results?: unknown }).results);
    return request<{ results: UploadResult[] }>('/api/documents', { method: 'POST', body: form }, hasResults).then((r) => r.results);
  },
  downloadOriginal: (id: string) => download(`/api/documents/${id}/original`),

  getAnalysis: (id: string) => request<AnalysisPayload>(`/api/documents/${id}/analysis`),
  cancelTasks: (id: string) => request<AnalysisPayload>(`/api/documents/${id}/analysis/cancel`, json('POST')),
  createFromText: (workspace: Workspace, title: string, text: string, format: 'txt' | 'md') =>
    request<{ document: DocumentSummary }>('/api/documents/text', json('POST', { workspace, title, text, format })).then((r) => r.document),
  runTasks: (id: string, body: { tasks?: TaskName[]; unified?: boolean; tone?: Tone; instructions?: string; scope?: Scope } = {}) =>
    request<AnalysisPayload & { jobId: string }>(`/api/documents/${id}/analysis`, json('POST', body)),
  startSummary: (id: string, options: { length: SummaryLength; format: SummaryFormat; focus: SummaryFocus; scope?: Scope }) =>
    request<AnalysisPayload & { jobId: string }>(`/api/documents/${id}/summary`, json('POST', options)),
  exportSummary: (id: string, format: RichFormat) => download(`/api/documents/${id}/summary/export?format=${format}`),
  exportComprehension: (id: string) => download(`/api/documents/${id}/comprehension/export`),
  setTone: (id: string, tone: Tone) => request<AnalysisPayload & { jobId: string }>(`/api/documents/${id}/tone`, json('POST', { tone })),

  decide: (id: string, changeId: string, action: 'accept' | 'reject' | 'edit' | 'reset', text?: string) =>
    request<AnalysisPayload & { change: Change }>(`/api/documents/${id}/changes/${changeId}`, json('PATCH', { action, text })),
  bulk: (id: string, action: 'accept_all' | 'reject_all' | 'reset_all') =>
    request<AnalysisPayload & { affected: number }>(`/api/documents/${id}/changes/bulk`, json('POST', { action })),
  setBlock: (id: string, blockId: string, text: string) => request<AnalysisPayload>(`/api/documents/${id}/blocks/${blockId}`, json('PUT', { text })),
  clearBlock: (id: string, blockId: string) => request<AnalysisPayload>(`/api/documents/${id}/blocks/${blockId}`, { method: 'DELETE' }),
  resetBlock: (id: string, blockId: string, to: 'original' | 'suggestion') => request<AnalysisPayload>(`/api/documents/${id}/blocks/${blockId}/reset`, json('POST', { to })),
  setIssueStatus: (id: string, issueId: string, status: 'open' | 'acknowledged' | 'resolved' | 'dismissed', resolution?: string) =>
    request<AnalysisPayload>(`/api/documents/${id}/issues/${issueId}`, json('PATCH', { status, ...(resolution !== undefined ? { resolution } : {}) })),
  restructure: (id: string, action: 'apply' | 'reject') => request<AnalysisPayload>(`/api/documents/${id}/restructure/${action}`, json('POST')),
  simplifyPreview: (id: string, body: { blockId: string; workspace: Workspace; selection?: { start: number; end: number } }) =>
    request<{ blockId: string; original: string; simplified: string; explanation: string }>(`/api/documents/${id}/simplify-preview`, json('POST', body)),
  proposeTargetedEdit: (id: string, body: { blockId: string; instruction: string; operation?: TargetedOperation; selection?: { start: number; end: number } }) =>
    request<AnalysisPayload & { edit: TargetedEdit; explanation: string }>(`/api/documents/${id}/targeted-edits`, json('POST', body)),
  decideTargetedEdit: (id: string, editId: string, action: 'accept' | 'reject' | 'edit', text?: string) =>
    request<AnalysisPayload & { edit: TargetedEdit }>(`/api/documents/${id}/targeted-edits/${editId}`, json('PATCH', { action, text })),
  compare: (left: CompareSide, right: CompareSide) => request<CompareResult>('/api/compare', json('POST', { left, right })),
  listReports: () => request<{ reports: Report[] }>('/api/reports').then((r) => r.reports),
  getReport: (id: string) => request<{ report: Report }>(`/api/reports/${id}`).then((r) => r.report),
  cancelReport: (id: string) => request<{ report: Report }>(`/api/reports/${id}/cancel`, json('POST')).then((r) => r.report),
  createReport: (documentIds: string[], title: string, instructions: string) =>
    request<{ report: Report }>('/api/reports', json('POST', { documentIds, ...(title.trim() ? { title } : {}), ...(instructions.trim() ? { instructions } : {}) })).then((r) => r.report),
  saveReport: (report: Report) => request<{ report: Report }>(`/api/reports/${report.id}`, json('PUT', report)).then((r) => r.report),
  deleteReport: (id: string) => request<void>(`/api/reports/${id}`, { method: 'DELETE' }),
  regenerateReport: (id: string) => request<{ report: Report }>(`/api/reports/${id}/regenerate`, json('POST')).then((r) => r.report),
  regenerateSection: (id: string, sectionId: string) => request<{ report: Report }>(`/api/reports/${id}/sections/${sectionId}/regenerate`, json('POST')).then((r) => r.report),
  exportReport: (id: string, format: RichFormat) => download(`/api/reports/${id}/export?format=${format}`),
  overview: () => request<Overview>('/api/overview'),
  saveStructure: (id: string, data: StructuredData) => request<AnalysisPayload>(`/api/documents/${id}/structure`, json('PUT', data)),
  exportStructure: (id: string, format: 'json' | 'csv', target?: string) =>
    download(`/api/documents/${id}/structure/export?format=${format}${target ? `&target=${encodeURIComponent(target)}` : ''}`),
  comparison: (id: string) =>
    request<{ blocks: { blockId: string; original: string; proposed: string; final: string; overridden: boolean; finalDiff: DiffSegment[] }[]; manualEdits: { id: string; blockId: string; original: string; edited: string; segments: DiffSegment[] }[] }>(
      `/api/documents/${id}/comparison`,
    ),
  exportDocument: (id: string, format: ExportFormat, mode: ExportMode = 'auto') => download(`/api/documents/${id}/export?format=${format}&mode=${mode}`),

  chat: (question: string, documentIds: string[], conversationId?: string) =>
    request<ChatResponse>('/api/chat', json('POST', { question, documentIds, ...(conversationId ? { conversationId } : {}) })),
  interpretVoice: (transcript: string) => request<{ command: VoiceCommand }>('/api/voice/interpret', json('POST', { transcript })).then((r) => r.command),
};
