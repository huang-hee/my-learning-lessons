import { expect } from 'vitest';
import { openSse, type SseReader } from './sse.ts';
import { assertMatches, schemas } from './spec.ts';
import { expectStatus } from './status.ts';
import { KEY_A } from './target.ts';

export interface Run {
  id: string;
  session_id: string;
  status: 'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';
  input: string;
  output: string | null;
  error: { code: string; message: string; details?: Record<string, unknown> } | null;
  last_seq: number;
  steps: number;
  created_at: string;
  updated_at: string;
  ended_at: string | null;
}

export interface RunEvent {
  seq: number;
  run_id: string;
  type: string;
  at: string;
  data: Record<string, unknown> & {
    call_id?: string;
    message_id?: string;
    delta?: string;
    content?: string;
    name?: string;
    decision?: string;
    arguments?: Record<string, unknown> | null;
    raw_arguments?: string;
    result?: Record<string, unknown>;
    output?: string;
    error?: { code: string; message: string; details?: Record<string, unknown> };
  };
}

export interface Message {
  id: string;
  run_id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  tool_name?: string;
  created_at: string;
}

export interface ApiResponse {
  status: number;
  headers: Headers;
  body: unknown;
}

export interface ErrorBody {
  error: { code: string; message: string; details?: { fields?: string[] } };
}

export const TERMINAL_EVENTS = ['run.completed', 'run.failed', 'run.cancelled'];
/** 规格：任务创建后必须在这个时间内离开 queued。 */
export const QUEUED_LIMIT_MS = 5000;
/**
 * 已经有任务超过时限仍是 queued 的被测实例。之后的任务只要创建 1 秒后还是 queued 就直接判失败，
 * 不必每条用例都再等 5 秒；一旦看到这个实例上有任务离开了 queued，就把它移出去。
 */
const stuckInstances = new Set<string>();
const STUCK_RECHECK_MS = 1000;

/** 契约测试创建的任务，按被测实例记录，用例结束后取消还没结束的，不让它们占着执行资源。 */
const createdRuns = new Map<string, { id: string; key: string | null }[]>();

/** 取消某个实例上本次用例创建、还没结束的任务；取消失败（如实现还不支持取消）时忽略。 */
export async function cancelCreatedRuns(baseUrl: string): Promise<void> {
  const runs = createdRuns.get(baseUrl) ?? [];
  createdRuns.delete(baseUrl);
  await Promise.all(
    runs.map(({ id, key }) =>
      fetch(`${baseUrl}/v1/runs/${id}/cancel`, {
        method: 'POST',
        headers: key === null ? {} : { Authorization: `Bearer ${key}` },
      })
        .then((response) => response.body?.cancel())
        .catch(() => undefined),
    ),
  );
}
const TERMINAL_STATUSES = ['completed', 'failed', 'cancelled'];

/** 调用被测服务的客户端：每个响应都按规格的 Schema 校验，不符合时直接让用例失败。 */
export class Api {
  readonly baseUrl: string;
  /** null 表示不带 Authorization 请求头。 */
  readonly key: string | null;

  constructor(baseUrl: string, key: string | null = KEY_A) {
    this.baseUrl = baseUrl;
    this.key = key;
  }

  as(key: string | null): Api {
    return new Api(this.baseUrl, key);
  }

  async request(
    method: string,
    path: string,
    options: { body?: unknown; rawBody?: string; headers?: Record<string, string> } = {},
  ): Promise<ApiResponse> {
    const headers: Record<string, string> = { ...this.authHeader(), ...options.headers };
    let body: string | undefined = options.rawBody;
    if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(`${this.baseUrl}${path}`, { method, headers, body });
    const text = await response.text();
    let parsed: unknown = undefined;
    if (text !== '') {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    if (response.status >= 400)
      assertMatches(schemas.errorResponse, parsed, `${method} ${path} 的错误响应`);
    if (method === 'POST' && path === '/v1/runs' && response.status === 201) {
      const id = (parsed as { run?: { id?: unknown } } | undefined)?.run?.id;
      if (typeof id === 'string') {
        const list = createdRuns.get(this.baseUrl) ?? [];
        list.push({ id, key: this.key });
        createdRuns.set(this.baseUrl, list);
      }
    }
    return { status: response.status, headers: response.headers, body: parsed };
  }

  /** 期望得到某个错误码，返回错误体供进一步检查。 */
  async expectError(
    status: number,
    code: string,
    method: string,
    path: string,
    options: Parameters<Api['request']>[2] = {},
  ): Promise<ErrorBody> {
    const response = await this.request(method, path, options);
    expectStatus(response, status);
    expect(
      response.body,
      `错误码应为 ${code}：${(response.body as Partial<ErrorBody> | undefined)?.error?.message ?? ''}`,
    ).toMatchObject({ error: { code } });
    return response.body as ErrorBody;
  }

  async createRun(
    input: string,
    options: { sessionId?: string; idempotencyKey?: string; expectStatus?: number } = {},
  ): Promise<Run> {
    const response = await this.request('POST', '/v1/runs', {
      body: options.sessionId === undefined ? { input } : { input, session_id: options.sessionId },
      headers:
        options.idempotencyKey === undefined ? {} : { 'Idempotency-Key': options.idempotencyKey },
    });
    expectStatus(response, options.expectStatus ?? 201);
    return this.runFrom(response);
  }

  async getRun(runId: string): Promise<Run> {
    const response = await this.request('GET', `/v1/runs/${runId}`);
    expectStatus(response, 200);
    return this.runFrom(response);
  }

  async cancel(runId: string): Promise<Run> {
    const response = await this.request('POST', `/v1/runs/${runId}/cancel`);
    expectStatus(response, 200);
    return this.runFrom(response);
  }

  async decide(runId: string, callId: string, body: unknown): Promise<ApiResponse> {
    return this.request('POST', `/v1/runs/${runId}/approvals/${callId}`, { body });
  }

  async approve(runId: string, callId: string, args?: Record<string, unknown>): Promise<Run> {
    const response = await this.decide(
      runId,
      callId,
      args === undefined ? { decision: 'approve' } : { decision: 'approve', arguments: args },
    );
    expectStatus(response, 200);
    return this.runFrom(response);
  }

  async reject(runId: string, callId: string): Promise<Run> {
    const response = await this.decide(runId, callId, { decision: 'reject' });
    expectStatus(response, 200);
    return this.runFrom(response);
  }

  async messages(sessionId: string): Promise<Message[]> {
    const response = await this.request('GET', `/v1/sessions/${sessionId}/messages`);
    expectStatus(response, 200);
    expectOnlyKey(response.body, 'messages', `GET /v1/sessions/${sessionId}/messages 的响应`);
    const { messages } = response.body as { messages: unknown[] };
    expect(Array.isArray(messages)).toBe(true);
    for (const message of messages) assertMatches(schemas.message, message, '会话消息');
    return messages as Message[];
  }

  /** 打开事件流；query 为 after 参数，lastEventId 为请求头。 */
  async openEvents(
    runId: string,
    options: { after?: string; lastEventId?: string } = {},
  ): Promise<SseReader> {
    const query = options.after === undefined ? '' : `?after=${encodeURIComponent(options.after)}`;
    const stream = await openSse(`${this.baseUrl}/v1/runs/${runId}/events${query}`, {
      ...this.authHeader(),
      ...(options.lastEventId === undefined ? {} : { 'Last-Event-ID': options.lastEventId }),
    });
    stream.watchdog = this.queuedWatchdog(runId);
    if (stream.response.status >= 400) {
      // 克隆后校验，原响应体留给用例继续读取
      const body: unknown = await stream.response.clone().json();
      assertMatches(schemas.errorResponse, body, `GET /v1/runs/${runId}/events 的错误响应`);
    }
    return stream;
  }

  /** 轮询任务直到满足条件，超时让用例失败并给出最后的状态。 */
  async waitForRun(
    runId: string,
    predicate: (run: Run) => boolean,
    // 规格允许创建后最多 5 秒才开始执行，等待上限要把这段排队时间留出来
    timeoutMs = 10_000 + QUEUED_LIMIT_MS,
  ): Promise<Run> {
    const deadline = Date.now() + timeoutMs;
    const stuck = this.queuedWatchdog(runId);
    let run = await this.getRun(runId);
    while (!predicate(run)) {
      // 终态之后不会再有状态变化或新事件，等满超时反而会掩盖任务失败的原因。
      if (TERMINAL_STATUSES.includes(run.status)) {
        throw new Error(`等待的条件尚未满足，任务已经结束：${JSON.stringify(run)}`);
      }
      const reason = run.status === 'queued' ? await stuck() : undefined;
      if (reason !== undefined) throw new Error(`${reason}：${JSON.stringify(run)}`);
      if (Date.now() > deadline) {
        throw new Error(
          `等待任务状态超时（${timeoutMs} 毫秒），最后的状态：${JSON.stringify(run)}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      run = await this.getRun(runId);
    }
    return run;
  }

  async waitForEnd(runId: string, timeoutMs = 10_000 + QUEUED_LIMIT_MS): Promise<Run> {
    return this.waitForRun(runId, (run) => TERMINAL_STATUSES.includes(run.status), timeoutMs);
  }

  /**
   * 任务创建后应当立即开始执行；超过几秒还是 queued，说明执行器根本没有启动，
   * 后面等多久都不会有进展，直接报告原因，不让每条用例都等满超时。
   */
  private queuedWatchdog(runId: string): () => Promise<string | undefined> {
    const startedAt = Date.now();
    return async () => {
      const age = Date.now() - startedAt;
      const known = stuckInstances.has(this.baseUrl);
      if (age < (known ? STUCK_RECHECK_MS : QUEUED_LIMIT_MS)) return undefined;
      const response = await this.request('GET', `/v1/runs/${runId}`);
      const status = (response.body as { run?: { status?: string } } | undefined)?.run?.status;
      if (status !== 'queued') {
        stuckInstances.delete(this.baseUrl);
        return undefined;
      }
      if (known && age < QUEUED_LIMIT_MS) {
        return (
          `任务创建 ${Math.round(age / 1000)} 秒后仍是 queued，而这个实例上之前已有任务超过 ` +
          `${QUEUED_LIMIT_MS / 1000} 秒没有离开 queued：执行器很可能没有开始执行任务`
        );
      }
      stuckInstances.add(this.baseUrl);
      return `任务创建后超过 ${QUEUED_LIMIT_MS / 1000} 秒仍是 queued：规格要求在这个时间内开始执行`;
    };
  }

  private runFrom(response: ApiResponse): Run {
    expectOnlyKey(response.body, 'run', '任务响应');
    const { run } = response.body as { run: unknown };
    assertMatches(schemas.run, run, '任务对象');
    return run as Run;
  }

  private authHeader(): Record<string, string> {
    return this.key === null ? {} : { Authorization: `Bearer ${this.key}` };
  }
}

export { TERMINAL_STATUSES };

/** 响应体外层只能有这一个字段，多出来的字段说明实现和规格不一致。 */
function expectOnlyKey(body: unknown, key: string, what: string): void {
  const keys = typeof body === 'object' && body !== null ? Object.keys(body) : [];
  if (keys.length !== 1 || keys[0] !== key) {
    throw new Error(`${what}应为 { "${key}": … }，实际字段为：${JSON.stringify(keys)}`);
  }
}
