export type ErrorCode =
  | 'INVALID_UPLOAD'
  | 'UNSUPPORTED_FORMAT'
  | 'FILE_TOO_LARGE'
  | 'TOO_MANY_FILES'
  | 'EMPTY_DOCUMENT'
  | 'CORRUPTED_DOCUMENT'
  | 'EXTRACTION_FAILED'
  | 'OCR_FAILED'
  | 'DOCUMENT_TOO_LONG'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'BAD_REQUEST'
  | 'CONFLICT'
  | 'LLM_NOT_CONFIGURED'
  | 'LLM_ERROR'
  | 'LLM_INVALID_RESPONSE'
  | 'EMBEDDING_FAILED'
  | 'RETRIEVAL_FAILED'
  | 'EXPORT_FAILED'
  | 'RATE_LIMITED'
  | 'CANCELLED'
  | 'UNAUTHENTICATED'
  | 'EMAIL_NOT_VERIFIED'
  | 'EMAIL_DISABLED'
  | 'FILE_BLOCKED'
  | 'DOCUMENT_BLOCKED'
  | 'QUOTA_EXCEEDED'
  | 'TASK_TIMEOUT'
  | 'TASK_LIMIT'
  | 'INTERNAL';

const STATUS: Record<ErrorCode, number> = {
  INVALID_UPLOAD: 400,
  UNSUPPORTED_FORMAT: 415,
  FILE_TOO_LARGE: 413,
  TOO_MANY_FILES: 400,
  EMPTY_DOCUMENT: 422,
  CORRUPTED_DOCUMENT: 422,
  EXTRACTION_FAILED: 422,
  OCR_FAILED: 422,
  DOCUMENT_TOO_LONG: 413,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  BAD_REQUEST: 400,
  CONFLICT: 409,
  LLM_NOT_CONFIGURED: 503,
  LLM_ERROR: 502,
  LLM_INVALID_RESPONSE: 502,
  EMBEDDING_FAILED: 500,
  RETRIEVAL_FAILED: 500,
  EXPORT_FAILED: 500,
  RATE_LIMITED: 429,
  CANCELLED: 409,
  UNAUTHENTICATED: 401,
  EMAIL_NOT_VERIFIED: 403,
  EMAIL_DISABLED: 503,
  FILE_BLOCKED: 422,
  DOCUMENT_BLOCKED: 423,
  QUOTA_EXCEEDED: 413,
  TASK_TIMEOUT: 504,
  TASK_LIMIT: 429,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
  }
}

export function toAppError(error: unknown, fallback: ErrorCode = 'INTERNAL'): AppError {
  if (error instanceof AppError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new AppError(fallback, message);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
