import type {
  Stage12ErrorCode,
  Stage12RequestContext,
  Stage12TaskAttempt,
  Stage12TaskEvent,
  Stage12TaskExecution,
  Stage12TaskJobStatus,
  Stage12TaskPlan,
} from '@mll/contracts';
import { createHash } from 'node:crypto';
import { BffError } from './errors.ts';
import { isId, isRecord } from './request.ts';
import { taskUnavailable } from './task-protocol.ts';

interface JobRef {
  context: Stage12RequestContext;
  workspaceId: string;
  runId: string;
  traceId: string;
}

export interface RunnerJob {
  workspaceId: string;
  runId: string;
  traceId: string;
  jobId: string;
  status: Stage12TaskJobStatus;
  createdAt: string;
  updatedAt: string;
  executions: Stage12TaskExecution[];
  ticketId: string | null;
  message: string;
  events: Stage12TaskEvent[];
}

export interface RunnerApi {
  create(ref: JobRef, plan: Stage12TaskPlan): Promise<RunnerJob>;
  get(ref: JobRef): Promise<RunnerJob>;
  cancel(ref: JobRef): Promise<RunnerJob>;
  cancelDispatch(ref: JobRef): Promise<RunnerJob | null>;
  retry(ref: JobRef, executionId: string, key: string): Promise<RunnerJob>;
}

const jobStatuses = new Set<Stage12TaskJobStatus>([
  'queued',
  'running',
  'retry_wait',
  'succeeded',
  'cancelled',
  'dead_letter',
]);
const attemptStatuses = new Set<Stage12TaskAttempt['status']>([
  'running',
  'succeeded',
  'failed',
  'timed_out',
  'cancelled',
]);
const maxResponseBytes = 8 * 1024 * 1024;

function invalidResponse(): BffError {
  return new BffError(502, 'upstream_unavailable', '工单执行服务返回无效响应或连接中断', true);
}

function isDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function isAttemptNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isAttempt(value: unknown): value is Stage12TaskAttempt {
  return (
    isRecord(value) &&
    isAttemptNumber(value.attempt) &&
    attemptStatuses.has(value.status as Stage12TaskAttempt['status']) &&
    isDate(value.startedAt) &&
    (value.finishedAt === null || isDate(value.finishedAt)) &&
    typeof value.message === 'string'
  );
}

function isExecution(value: unknown): value is Stage12TaskExecution {
  return (
    isRecord(value) &&
    isId(value.executionId) &&
    jobStatuses.has(value.status as Stage12TaskJobStatus) &&
    isDate(value.createdAt) &&
    Array.isArray(value.attempts) &&
    value.attempts.every((attempt, index) => isAttempt(attempt) && attempt.attempt === index + 1)
  );
}

function isEvent(value: unknown, index: number, ref: JobRef, jobId: string): boolean {
  return (
    isRecord(value) &&
    value.seq === index + 1 &&
    value.runId === ref.runId &&
    value.jobId === jobId &&
    value.traceId === ref.traceId &&
    isId(value.executionId) &&
    (value.attempt === null || isAttemptNumber(value.attempt)) &&
    isDate(value.occurredAt) &&
    typeof value.message === 'string' &&
    jobStatuses.has(value.status as Stage12TaskJobStatus)
  );
}

function decodeJob(body: unknown, ref: JobRef): RunnerJob {
  if (!isRecord(body) || !isRecord(body.job)) throw invalidResponse();
  const job = body.job;
  const { jobId, executions, events } = job;
  if (
    job.workspaceId !== ref.workspaceId ||
    job.runId !== ref.runId ||
    job.traceId !== ref.traceId ||
    !isId(jobId) ||
    !jobStatuses.has(job.status as Stage12TaskJobStatus) ||
    !isDate(job.createdAt) ||
    !isDate(job.updatedAt) ||
    !Array.isArray(executions) ||
    executions.length === 0 ||
    !executions.every(isExecution) ||
    executions.at(-1)?.status !== job.status ||
    (job.ticketId !== null && !isId(job.ticketId)) ||
    typeof job.message !== 'string' ||
    !Array.isArray(events) ||
    events.length === 0 ||
    !events.every((event, index) => isEvent(event, index, ref, jobId))
  ) {
    throw invalidResponse();
  }
  return job as unknown as RunnerJob;
}

function runnerError(status: number, body: unknown): BffError {
  if (status === 503) return taskUnavailable();
  if (status === 504) return new BffError(504, 'timeout', '工单执行服务响应超时', true);
  const error = isRecord(body) && isRecord(body.error) ? body.error : {};
  const codes = new Map<number, Stage12ErrorCode>([
    [400, 'invalid_request'],
    [404, 'not_found'],
    [409, error.code === 'idempotency_conflict' ? 'idempotency_conflict' : 'invalid_request'],
    [429, 'rate_limited'],
  ]);
  const code = codes.get(status);
  if (!code || error.code !== code || typeof error.message !== 'string') return invalidResponse();
  return new BffError(status, code, error.message, status === 429 && error.retryable === true);
}

async function readJson(response: Response): Promise<unknown> {
  if (
    response.body === null ||
    !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw invalidResponse();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    const chunk = part as Uint8Array;
    size += chunk.byteLength;
    if (size > maxResponseBytes) throw invalidResponse();
    chunks.push(chunk);
  }
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
  ) as unknown;
}

export function createRunnerApi({
  url,
  internalToken,
  timeoutMs = 5000,
}: {
  url: string;
  internalToken: string;
  timeoutMs?: number;
}): RunnerApi {
  const base = new URL(url);
  if (
    base.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname) ||
    base.pathname !== '/' ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !internalToken.trim()
  ) {
    throw new Error('工单执行服务需要本机 HTTP 地址和内部凭据');
  }

  async function request<T>(
    ref: JobRef,
    path: string,
    decode: (data: unknown, ref: JobRef, status: number) => T,
    body?: Record<string, unknown>,
    key?: string,
  ): Promise<T> {
    const endpoint = new URL(path, base);
    const headers = new Headers({
      accept: 'application/json',
      'x-task-token': internalToken,
      'x-edge-context': Buffer.from(JSON.stringify({ ...ref.context, runId: ref.runId })).toString(
        'base64url',
      ),
    });
    if (body === undefined) {
      endpoint.searchParams.set('workspaceId', ref.workspaceId);
    } else {
      headers.set('content-type', 'application/json');
    }
    if (key !== undefined) headers.set('idempotency-key', key);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(endpoint, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body:
          body === undefined
            ? undefined
            : JSON.stringify({ ...body, workspaceId: ref.workspaceId }),
        redirect: 'error',
        signal: controller.signal,
      });
      if (response.status === 503 || response.status === 504) {
        throw runnerError(response.status, undefined);
      }
      if (response.status === 204 && path.endsWith('/cancel-dispatch')) {
        return decode(null, ref, response.status);
      }
      const data = await readJson(response);
      if (response.status !== 200 && !(path === '/v1/jobs' && response.status === 201)) {
        throw runnerError(response.status, data);
      }
      return decode(data, ref, response.status);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new BffError(504, 'timeout', '工单执行服务响应超时', true);
      }
      if (error instanceof BffError) throw error;
      throw invalidResponse();
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  const jobPath = (ref: JobRef) => `/v1/jobs/${encodeURIComponent(ref.runId)}`;
  return {
    create(ref, { title, description, scenario }) {
      // Go 按归属和 runId 去重，创建时不用另带幂等键。
      return request(ref, '/v1/jobs', decodeJob, {
        runId: ref.runId,
        traceId: ref.traceId,
        title,
        description,
        scenario,
      });
    },
    get(ref) {
      return request(ref, jobPath(ref), decodeJob);
    },
    cancel(ref) {
      return request(ref, `${jobPath(ref)}/cancel`, decodeJob, {});
    },
    cancelDispatch(ref) {
      return request(
        ref,
        `${jobPath(ref)}/cancel-dispatch`,
        (data, jobRef, status) => (status === 204 ? null : decodeJob(data, jobRef)),
        {},
      );
    },
    retry(ref, executionId, key) {
      // Go 接受的请求键更短。按一次重放的原始键派生固定长度的内部键。
      const internalKey = createHash('sha256').update(key).digest('hex');
      return request(ref, `${jobPath(ref)}/retry`, decodeJob, { executionId }, internalKey);
    },
  };
}
