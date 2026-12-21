export type Stage12RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

export type Stage12ErrorCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'policy_denied'
  | 'idempotency_conflict'
  | 'upstream_unavailable'
  | 'timeout'
  | 'internal_error';

export interface Stage12RequestContext {
  requestId: string;
  tenantId: string;
  subjectId: string;
  scopes: string[];
  traceparent?: string;
  runId?: string;
  idempotencyKey?: string;
}

export interface Stage12Error {
  code: Stage12ErrorCode;
  message: string;
  requestId: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface Stage12ErrorResponse {
  error: Stage12Error;
}

export interface Stage12EventEnvelope<TData = unknown> {
  version: 1;
  eventId: string;
  eventType: string;
  seq: number;
  occurredAt: string;
  requestId: string;
  runId: string;
  tenantId: string;
  data: TData;
}

export interface Stage12IdempotencyRequest {
  tenantId: string;
  idempotencyKey: string;
  requestHash: string;
}

export interface Stage12IdempotencyResult<TResponse = unknown> {
  replayed: boolean;
  response: TResponse;
}
