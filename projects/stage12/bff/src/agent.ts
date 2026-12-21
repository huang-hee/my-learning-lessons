import { createHash } from 'node:crypto';
import type {
  Stage12AgentSnapshot,
  Stage12ErrorCode,
  Stage12EventEnvelope,
  Stage12RequestContext,
  Stage12RunStatus,
} from '@mll/contracts';
import { readSseData } from '../../../agent-core/node/src/llm/sse.ts';

export interface AgentRun {
  id: string;
  upstreamSessionId: string;
  status: Stage12RunStatus;
  createdAt: string;
  lastSeq: number;
}

export interface CreateAgentRun {
  input: string;
  upstreamSessionId?: string;
  agentSnapshot?: Stage12AgentSnapshot;
  idempotencyKey: string;
  context: Stage12RequestContext;
}

export interface AgentClient {
  createRun(input: CreateAgentRun): Promise<AgentRun & { created: boolean }>;
  getRun(runId: string): Promise<AgentRun>;
  cancelRun(runId: string): Promise<AgentRun>;
  decideApproval(runId: string, callId: string, decision: 'approve' | 'reject'): Promise<AgentRun>;
  readEvents(
    runId: string,
    after: number,
    context: Stage12RequestContext,
  ): Promise<Stage12EventEnvelope[]>;
}

export const MAX_EVENT_BATCH_SIZE = 200;

export class AgentError extends Error {
  readonly status: number;
  readonly code: Stage12ErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    status: number,
    code: Stage12ErrorCode,
    message: string,
    retryable: boolean,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
}

const RUN_STATUSES = [
  'queued',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly Stage12RunStatus[];

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRunStatus(value: unknown): value is Stage12RunStatus {
  return RUN_STATUSES.some((status) => value === status);
}

function invalidResponse(message: string): AgentError {
  return new AgentError(502, 'upstream_unavailable', message, true);
}

function toIsoDate(value: unknown): string {
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(timestamp)) throw invalidResponse('任务服务返回了无效的时间');
  return new Date(timestamp).toISOString();
}

function decodeRun(body: unknown): AgentRun {
  if (!isObject(body) || !isObject(body.run)) {
    throw invalidResponse('任务服务返回了无效的运行记录');
  }
  const { id, session_id, status, created_at, last_seq } = body.run;
  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    typeof session_id !== 'string' ||
    session_id.length === 0 ||
    !isRunStatus(status) ||
    typeof last_seq !== 'number' ||
    !Number.isSafeInteger(last_seq) ||
    last_seq < 0
  ) {
    throw invalidResponse('任务服务返回了无效的运行记录');
  }
  return {
    id,
    upstreamSessionId: session_id,
    status,
    createdAt: toIsoDate(created_at),
    lastSeq: last_seq,
  };
}

function confirmsSnapshot(body: unknown, expected: Stage12AgentSnapshot): boolean {
  if (!isObject(body) || !isObject(body.run) || !isObject(body.run.agent_snapshot)) return false;
  const { projectId, projectName, version, instructions, tools } = body.run.agent_snapshot;
  return (
    projectId === expected.projectId &&
    projectName === expected.projectName &&
    version === expected.version &&
    instructions === expected.instructions &&
    Array.isArray(tools) &&
    tools.length === expected.tools.length &&
    tools.every((tool, index) => tool === expected.tools[index])
  );
}

async function readRun(response: Response, runId: string): Promise<AgentRun> {
  const run = decodeRun(await response.json());
  if (run.id !== runId) throw invalidResponse('任务服务返回了其他运行的记录');
  return run;
}

async function readUpstreamError(
  response: Response,
  expectsProjectRun: boolean,
): Promise<AgentError> {
  const { status } = response;
  if (status === 504) {
    return new AgentError(504, 'timeout', '任务服务响应超时', true);
  }
  if (status === 429) {
    return new AgentError(429, 'rate_limited', '任务服务请求过多', true);
  }
  if (![400, 404, 409, 413, 422].includes(status)) {
    return invalidResponse('任务服务暂时不可用');
  }

  const body: unknown = await response.json();
  const error = isObject(body) && isObject(body.error) ? body.error : {};
  if (typeof error.code !== 'string' || typeof error.message !== 'string') {
    return invalidResponse('任务服务返回了无效的错误响应');
  }
  const upstreamDetails = isObject(error.details) ? error.details : {};
  const fields = upstreamDetails.fields;
  if (
    expectsProjectRun &&
    status === 400 &&
    error.code === 'invalid_request' &&
    Array.isArray(fields) &&
    fields.length === 1 &&
    fields[0] === 'input'
  ) {
    return invalidResponse('任务服务暂不支持 Agent 版本');
  }
  const details = { ...upstreamDetails, upstreamCode: error.code };
  if (status === 404) return new AgentError(404, 'not_found', error.message, false, details);
  if (status === 409 && error.code === 'idempotency_conflict') {
    return new AgentError(409, 'idempotency_conflict', error.message, false, details);
  }
  return new AgentError(status, 'invalid_request', error.message, false, details);
}

function decodeEvent(
  data: string,
  runId: string,
  context: Stage12RequestContext,
): Stage12EventEnvelope {
  const event: unknown = JSON.parse(data);
  if (
    !isObject(event) ||
    event.run_id !== runId ||
    typeof event.type !== 'string' ||
    event.type.length === 0 ||
    typeof event.seq !== 'number' ||
    !Number.isSafeInteger(event.seq) ||
    event.seq <= 0 ||
    !isObject(event.data)
  ) {
    throw invalidResponse('任务服务返回了无效的运行事件');
  }
  return {
    version: 1,
    eventId: `${runId}:${event.seq}`,
    eventType: event.type,
    seq: event.seq,
    occurredAt: toIsoDate(event.at),
    requestId: context.requestId,
    tenantId: context.tenantId,
    runId,
    data: event.data,
  };
}

interface AgentClientOptions {
  agentUrl: string;
  realtimeUrl: string;
  apiKey: string;
  timeoutMs?: number;
}

export function createAgentClient({
  agentUrl,
  realtimeUrl,
  apiKey,
  timeoutMs = 5000,
}: AgentClientOptions): AgentClient {
  async function request<T>(
    url: string,
    init: RequestInit,
    consume: (response: Response) => Promise<T>,
    expectsProjectRun = false,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${apiKey}`);

    try {
      // 上游地址由部署配置指定，拒绝跳转，避免将调用交给别的服务。
      const response = await fetch(url, {
        ...init,
        headers,
        signal: controller.signal,
        redirect: 'error',
      });
      if (!response.ok) throw await readUpstreamError(response, expectsProjectRun);
      return await consume(response);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new AgentError(504, 'timeout', '任务服务响应超时', true);
      }
      if (error instanceof AgentError) throw error;
      throw invalidResponse('任务服务连接中断或响应格式有误');
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  const runsUrl = `${agentUrl.replace(/\/+$/, '')}/v1/runs`;
  const createRunUrl = `${realtimeUrl.replace(/\/+$/, '')}/v1/runs`;
  function runUrl(runId: string): string {
    return `${runsUrl}/${encodeURIComponent(runId)}`;
  }

  async function getRun(runId: string): Promise<AgentRun> {
    return request(runUrl(runId), {}, (response) => readRun(response, runId));
  }

  return {
    getRun,

    async createRun({ input, upstreamSessionId, agentSnapshot, idempotencyKey, context }) {
      // Core 只有一个内部服务账号，幂等键须包含外部租户与主体的边界。
      const scopedKey = createHash('sha256')
        .update(JSON.stringify([context.tenantId, context.subjectId, idempotencyKey]))
        .digest('hex');
      // 旧 Core 会在缺少顶层 input 时拒绝创建，避免用默认配置执行版本化运行。
      const submission =
        agentSnapshot === undefined
          ? { input }
          : { project_run: { input, agent_snapshot: agentSnapshot } };
      const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': scopedKey },
        body: JSON.stringify({ ...submission, session_id: upstreamSessionId }),
      };
      // 经 Realtime 创建运行，让其向会话订阅者发布 run.created。
      return request(
        createRunUrl,
        init,
        async (response) => {
          if (response.status !== 200 && response.status !== 201) {
            throw invalidResponse('任务服务返回了无效的创建状态');
          }
          const body: unknown = await response.json();
          const run = decodeRun(body);
          if (upstreamSessionId !== undefined && run.upstreamSessionId !== upstreamSessionId) {
            throw invalidResponse('任务服务返回了其他会话的运行');
          }
          if (agentSnapshot !== undefined && !confirmsSnapshot(body, agentSnapshot)) {
            throw invalidResponse('任务服务未确认运行使用的 Agent 版本');
          }
          return { ...run, created: response.status === 201 };
        },
        agentSnapshot !== undefined,
      );
    },

    cancelRun(runId) {
      return request(
        `${runUrl(runId)}/cancel`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
        (response) => readRun(response, runId),
      );
    },

    decideApproval(runId, callId, decision) {
      return request(
        `${runUrl(runId)}/approvals/${encodeURIComponent(callId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ decision }),
        },
        (response) => readRun(response, runId),
      );
    },

    async readEvents(runId, after, context) {
      if (!Number.isSafeInteger(after) || after < 0) {
        throw new AgentError(400, 'invalid_request', '事件游标不合法', false);
      }
      // 读取快照内已经落库的事件。运行中的上游 SSE 可能一直开着。
      const { lastSeq } = await getRun(runId);
      if (after >= lastSeq) return [];
      const until = Math.min(lastSeq, after + MAX_EVENT_BATCH_SIZE);

      return request(
        `${runUrl(runId)}/events`,
        { headers: { accept: 'text/event-stream', 'last-event-id': String(after) } },
        async (response) => {
          if (
            response.status !== 200 ||
            response.body === null ||
            !/^text\/event-stream(?:;|$)/i.test(response.headers.get('content-type') ?? '')
          ) {
            throw invalidResponse('任务服务没有返回事件流');
          }

          const events: Stage12EventEnvelope[] = [];
          let cursor = after;
          for await (const data of readSseData(response.body)) {
            const event = decodeEvent(data, runId, context);
            if (event.seq <= cursor) continue;
            if (event.seq !== cursor + 1) throw invalidResponse('任务服务返回的事件序号不连续');
            events.push(event);
            cursor = event.seq;
            if (cursor === until) return events;
          }
          throw invalidResponse('任务服务的事件流提前结束');
        },
      );
    },
  };
}
