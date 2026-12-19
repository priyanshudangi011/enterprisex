export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  OPTIMISTIC_LOCK_FAILED: 'OPTIMISTIC_LOCK_FAILED',
  TENANT_VIOLATION: 'TENANT_VIOLATION',
  APPROVAL_LIMIT_EXCEEDED: 'APPROVAL_LIMIT_EXCEEDED',
  SEPARATION_OF_DUTIES: 'SEPARATION_OF_DUTIES',
  PERIOD_CLOSED: 'PERIOD_CLOSED',
  UNBALANCED_JOURNAL: 'UNBALANCED_JOURNAL',
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  MATCH_FAILED: 'MATCH_FAILED',
  DUPLICATE_DOCUMENT: 'DUPLICATE_DOCUMENT',
  CSRF_INVALID: 'CSRF_INVALID',
  RATE_LIMITED: 'RATE_LIMITED',
  AI_DISABLED: 'AI_DISABLED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  meta?: {
    page?: number;
    pageSize?: number;
    total?: number;
    totalPages?: number;
    correlationId?: string;
    replayed?: boolean;
  };
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    correlationId?: string;
  };
}
