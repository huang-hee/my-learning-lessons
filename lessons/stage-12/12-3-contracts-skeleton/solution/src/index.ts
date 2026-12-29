import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/** 用 Schema 检查一份数据：合格返回 null，不合格返回哪里不对。判题和示例传入 dev/validate.ts */
export type Validate = (schema: object, data: unknown) => string | null;

const id = { type: 'string', minLength: 1, maxLength: 128 };

// region context-type
/** Edge 验过身份后，随请求交给 BFF 的上下文 */
export interface RequestContext {
  requestId: string;
  tenantId: string;
  subjectId: string;
  scopes: string[];
  /** 凭据的过期时间，Unix 秒。没有过期时间的凭据不带这一项 */
  credentialExpiresAt?: number;
}
// endregion context-type

// region context-schema
export const contextSchema = {
  type: 'object',
  required: ['requestId', 'tenantId', 'subjectId', 'scopes'],
  properties: {
    requestId: id,
    tenantId: id,
    subjectId: id,
    scopes: { type: 'array', items: { type: 'string', minLength: 1 } },
    credentialExpiresAt: { type: 'integer', minimum: 0 },
  },
  additionalProperties: false,
};
// endregion context-schema

// region error-type
export interface ErrorResponse {
  error: {
    code: 'invalid_request' | 'unauthorized' | 'not_found' | 'idempotency_conflict';
    message: string;
    requestId: string;
    retryable: boolean;
    details?: Record<string, unknown>;
  };
}

export type ContextResult =
  { ok: true; context: RequestContext } | { ok: false; body: ErrorResponse };
// endregion error-type

// region read-context
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function readContext(text: string, requestId: string, validate: Validate): ContextResult {
  const data = parseJson(text);
  if (data !== undefined && validate(contextSchema, data) === null) {
    return { ok: true, context: data as RequestContext };
  }
  return {
    ok: false,
    body: {
      error: { code: 'unauthorized', message: '缺少有效的请求上下文', requestId, retryable: false },
    },
  };
}
// endregion read-context

// region request-hash
export interface RunRequest {
  sessionId: string;
  input: string;
  projectId?: string | null;
}

export function requestHash({ sessionId, input, projectId }: RunRequest): string {
  const content = [sessionId, input.trim(), projectId ?? null];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}
// endregion request-hash

// region submission
export interface Submission {
  /** 这两项来自验过的请求上下文，不从请求体里读 */
  tenantId: string;
  subjectId: string;
  /** 做什么，比如 runs.create、tasks.create */
  operation: string;
  /** 客户端生成的幂等键 */
  key: string;
  requestHash: string;
}

export type Outcome =
  | { status: 201; runId: string }
  | { status: 200; runId: string }
  | { status: 409; code: 'idempotency_conflict' };
// endregion submission

// region table
export const createTable = `
  CREATE TABLE idempotency (
    tenant_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    run_id TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (tenant_id, subject_id, operation, key)
  )
`;
// endregion table

// region submit-once
export function submitOnce(db: DatabaseSync, submission: Submission, newRunId: string): Outcome {
  const { tenantId, subjectId, operation, key, requestHash } = submission;
  const { changes } = db
    .prepare(
      `INSERT INTO idempotency (tenant_id, subject_id, operation, key, request_hash, run_id)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    )
    .run(tenantId, subjectId, operation, key, requestHash, newRunId);
  if (changes === 1) return { status: 201, runId: newRunId };

  const saved = db
    .prepare(
      `SELECT request_hash, run_id FROM idempotency
       WHERE tenant_id = ? AND subject_id = ? AND operation = ? AND key = ?`,
    )
    .get(tenantId, subjectId, operation, key)!;
  return saved.request_hash === requestHash
    ? { status: 200, runId: String(saved.run_id) }
    : { status: 409, code: 'idempotency_conflict' };
}
// endregion submit-once

// region event-types
/** Agent Core 发出的事件，第 2～4 阶段一直在用的外形 */
export interface CoreEvent {
  seq: number;
  run_id: string;
  type: string;
  at: string;
  data: Record<string, unknown>;
}

/** BFF 自己记着的：这次运行是谁、由哪个请求创建的 */
export interface RunOwner {
  runId: string;
  requestId: string;
  tenantId: string;
}

/** 工作台对外的事件信封 */
export interface EventEnvelope {
  version: 1;
  eventId: string;
  eventType: string;
  seq: number;
  occurredAt: string;
  requestId: string;
  runId: string;
  tenantId: string;
  data: Record<string, unknown>;
}
// endregion event-types

// region to-envelope
export function toEnvelope(event: CoreEvent, run: RunOwner): EventEnvelope {
  const { requestId, runId, tenantId } = run;
  if (event.run_id !== runId) throw new Error(`事件属于 ${event.run_id}，不是 ${runId}`);
  if (!Number.isSafeInteger(event.seq) || event.seq < 1) {
    throw new RangeError(`事件序号无效：${event.seq}`);
  }
  return {
    version: 1,
    eventId: `${runId}:${event.seq}`,
    eventType: event.type,
    seq: event.seq,
    // 时间解析不了时，toISOString 会抛 RangeError
    occurredAt: new Date(event.at).toISOString(),
    requestId,
    runId,
    tenantId,
    data: event.data,
  };
}
// endregion to-envelope

// region event-schema
export const eventSchema = {
  type: 'object',
  required: [
    'version',
    'eventId',
    'eventType',
    'seq',
    'occurredAt',
    'requestId',
    'runId',
    'tenantId',
    'data',
  ],
  properties: {
    version: { const: 1 },
    eventId: id,
    eventType: id,
    seq: { type: 'integer', minimum: 1 },
    occurredAt: { type: 'string', format: 'date-time' },
    requestId: id,
    runId: id,
    tenantId: id,
    data: { type: 'object' },
  },
  // 没写 additionalProperties：多出来的字段不影响这一版的含义，收下就好
};
// endregion event-schema

// region read-event
export type EventResult =
  | { kind: 'event'; event: EventEnvelope }
  | { kind: 'unsupported'; version: number }
  | { kind: 'invalid'; problem: string };

function versionOf(data: unknown): unknown {
  return typeof data === 'object' && data !== null && 'version' in data ? data.version : undefined;
}

export function readEvent(data: unknown, validate: Validate): EventResult {
  // 先看版本：另一个版本的字段含义不同，不能拿这一版的 Schema 去判它的对错
  const version = versionOf(data);
  if (typeof version === 'number' && Number.isSafeInteger(version) && version > 1) {
    return { kind: 'unsupported', version };
  }
  const problem = validate(eventSchema, data);
  if (problem !== null) return { kind: 'invalid', problem };
  return { kind: 'event', event: data as EventEnvelope };
}
// endregion read-event
