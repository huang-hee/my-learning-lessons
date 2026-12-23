// #region context-types
export interface RequestContext {
  requestId: string;
  tenantId: string;
  subjectId: string;
  scopes: string[];
  traceparent?: string;
  runId?: string;
  idempotencyKey?: string;
  /** 凭据的过期时间，Unix 秒。没有过期时间的凭据不带这一项。 */
  credentialExpiresAt?: number;
}

export function makeRequestContext(input: RequestContext): RequestContext {
  const {
    requestId,
    tenantId,
    subjectId,
    scopes,
    traceparent,
    runId,
    idempotencyKey,
    credentialExpiresAt,
  } = input;
  return {
    requestId,
    tenantId,
    subjectId,
    scopes,
    ...(traceparent === undefined ? {} : { traceparent }),
    ...(runId === undefined ? {} : { runId }),
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    ...(credentialExpiresAt === undefined ? {} : { credentialExpiresAt }),
  };
}
// #endregion context-types

// #region error-envelope
export type ErrorCode =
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

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    retryable: boolean;
    details?: Record<string, unknown>;
  };
}

export function makeError(
  code: ErrorCode,
  message: string,
  requestId: string,
  retryable = false,
  details?: Record<string, unknown>,
): ErrorEnvelope {
  return {
    error: { code, message, requestId, retryable, ...(details === undefined ? {} : { details }) },
  };
}
// #endregion error-envelope

// #region idempotency
export interface CreateRunRequest {
  tenantId: string;
  subjectId: string;
  idempotencyKey: string;
  requestHash: string;
}

export function createRunKey(input: CreateRunRequest): string {
  return JSON.stringify([input.tenantId, input.subjectId, input.idempotencyKey]);
}

export function checkReplay(
  savedRequestHash: string,
  input: CreateRunRequest,
): 'replay' | 'conflict' {
  return savedRequestHash === input.requestHash ? 'replay' : 'conflict';
}
// #endregion idempotency

// #region event-envelope
export interface EventInput<T> {
  eventId: string;
  eventType: string;
  seq: number;
  occurredAt: string;
  requestId: string;
  runId: string;
  tenantId: string;
  data: T;
}

export interface EventEnvelope<T> extends EventInput<T> {
  version: 1;
}

export function makeEvent<T>(input: EventInput<T>): EventEnvelope<T> {
  if (!Number.isSafeInteger(input.seq) || input.seq < 1) {
    throw new RangeError('事件序号必须是正安全整数');
  }
  const { eventId, eventType, seq, occurredAt, requestId, runId, tenantId, data } = input;
  return { version: 1, eventId, eventType, seq, occurredAt, requestId, runId, tenantId, data };
}
// #endregion event-envelope
