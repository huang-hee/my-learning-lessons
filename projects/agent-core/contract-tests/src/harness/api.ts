import { expect } from 'vitest';
import { openSse, type SseReader } from './sse.ts';
import { assertMatches, schemas } from './spec.ts';
import { expectStatus } from './status.ts';
import { QUEUED_LIMIT_MS, STUCK_MESSAGE, StuckQueue } from './stuck.ts';
import type { Target } from './target.ts';

export { QUEUED_LIMIT_MS };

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
    truncated?: boolean;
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

export interface Note {
  id: string;
  run_id: string;
  title: string;
  content: string;
  created_at: string;
}

export interface NotePage {
  notes: Note[];
  next_after: string | null;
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
/** 每个被测实例上任务有没有在执行，按地址记录 */
const queues = new Map<string, StuckQueue>();

function queueOf(baseUrl: string): StuckQueue {
  const queue = queues.get(baseUrl) ?? new StuckQueue();
  queues.set(baseUrl, queue);
  return queue;
}

/** 契约测试创建的任务，按被测实例记录，用例结束后取消还没结束的，不让它们占着执行资源。 */
const createdRuns = new Map<string, { id: string; key: string | null }[]>();

/** 取消某个实例上本次用例创建、还没结束的任务；取消失败（如实现还不支持取消）时忽略。 */
export async function cancelCreatedRuns(baseUrl: string): Promise<void> {
  const runs = createdRuns.get(baseUrl) ?? [];
  createdRuns.delete(baseUrl);
  const { firstId } = queueOf(baseUrl);
  await Promise.all(
    runs
      .filter(({ id }) => id !== firstId)
      .map(({ id, key }) =>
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

  private readonly crash: Target['crash'];
  private readonly queue: StuckQueue;

  constructor(baseUrl: string, key: string | null, crash: Target['crash']) {
    this.baseUrl = baseUrl;
    this.key = key;
    this.crash = crash;
    this.queue = queueOf(baseUrl);
  }

  as(key: string | null): Api {
    return new Api(this.baseUrl, key, this.crash);
  }

  /** 直接发一个请求，不检查响应、不带密钥；服务已经退出时说明原因。 */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}${path}`, init);
    } catch (error) {
      return this.explainFailure(error, init.method ?? 'GET', path);
    }
  }

  /** 请求没有得到响应：服务退出了，或者还在运行、但断开了连接。 */
  private async explainFailure(error: unknown, method: string, path: string): Promise<never> {
    await this.crash.throwIfExited();
    const { code } = ((error as Error).cause ?? {}) as { code?: string };
    if (!(error instanceof TypeError)) throw error;
    throw new Error(
      `${method} ${path} 没有得到完整的响应：连接断开了，服务还在运行\n` +
        `期望：返回完整的响应\n实际：${code ?? error.message}`,
      { cause: error },
    );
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
    const response = await this.fetch(path, { method, headers, body });
    const text = await response
      .text()
      .catch((error: unknown) => this.explainFailure(error, method, path));
    let parsed: unknown = undefined;
    if (text !== '') {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    this.noteProgress((parsed as { run?: Partial<Run> } | undefined)?.run);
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
    expectOnlyKeys(response.body, ['messages'], `GET /v1/sessions/${sessionId}/messages 的响应`);
    const { messages } = response.body as { messages: unknown[] };
    expect(Array.isArray(messages)).toBe(true);
    for (const message of messages) assertMatches(schemas.message, message, '会话消息');
    return messages as Message[];
  }

  async note(noteId: string): Promise<Note> {
    const response = await this.request('GET', `/v1/notes/${noteId}`);
    expectStatus(response, 200);
    expectOnlyKeys(response.body, ['note'], `GET /v1/notes/${noteId} 的响应`);
    const { note } = response.body as { note: unknown };
    assertMatches(schemas.note, note, '笔记');
    return note as Note;
  }

  /** 读取一页笔记；query 是查询字符串，如 `limit=2&after=note_x`。 */
  async notePage(query = ''): Promise<NotePage> {
    const path = query === '' ? '/v1/notes' : `/v1/notes?${query}`;
    const response = await this.request('GET', path);
    expectStatus(response, 200);
    expectOnlyKeys(response.body, ['next_after', 'notes'], `GET ${path} 的响应`);
    const page = response.body as NotePage;
    expect(Array.isArray(page.notes)).toBe(true);
    for (const note of page.notes) assertMatches(schemas.note, note, '笔记');
    // 游标的规则对每一页都成立：有下一页时等于本页最后一条的 id
    if (page.next_after !== null) expect(page.next_after).toBe(page.notes.at(-1)?.id);
    return page;
  }

  /** 翻完所有页，返回这个密钥的全部笔记。 */
  async allNotes(): Promise<Note[]> {
    const all: Note[] = [];
    let after: string | null = null;
    do {
      const query: string = after === null ? 'limit=100' : `limit=100&after=${after}`;
      const page: NotePage = await this.notePage(query);
      all.push(...page.notes);
      after = page.next_after;
    } while (after !== null);
    return all;
  }

  /** 打开事件流；query 为 after 参数，lastEventId 为请求头。 */
  async openEvents(
    runId: string,
    options: { after?: string; lastEventId?: string } = {},
  ): Promise<SseReader> {
    const query = options.after === undefined ? '' : `?after=${encodeURIComponent(options.after)}`;
    const path = `/v1/runs/${runId}/events${query}`;
    const stream = await openSse((init) => this.fetch(path, init), {
      ...this.authHeader(),
      ...(options.lastEventId === undefined ? {} : { 'Last-Event-ID': options.lastEventId }),
    });
    stream.watchdog = this.queuedWatchdog(runId);
    stream.watchdogMs = () => Math.min(this.queue.limitMs, 1000);
    // 服务退出时连接会出错断开。等得比请求失败时短：服务端也可以主动断开积压过多的连接
    stream.onBroken = () => this.crash.throwIfExited(300);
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
      if (reason !== undefined) throw new Error(reason);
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
   * 任务创建后应当立即开始执行；等满 StuckQueue 给的时限还是 queued，说明执行器根本没有启动，
   * 后面等多久都不会有进展，直接报告原因，不让每条用例都等满超时。
   */
  private queuedWatchdog(runId: string): () => Promise<string | undefined> {
    const startedAt = Date.now();
    return async () => {
      if (Date.now() - startedAt < this.queue.limitMs) return undefined;
      const { firstId } = this.queue;
      if (!(await this.isQueued(runId))) return undefined;
      if (firstId !== undefined && !(await this.isQueued(firstId))) {
        this.queue.moved();
        return undefined;
      }
      this.queue.record(runId);
      return STUCK_MESSAGE;
    };
  }

  private async isQueued(runId: string): Promise<boolean> {
    const response = await this.request('GET', `/v1/runs/${runId}`);
    return (response.body as { run?: Partial<Run> } | undefined)?.run?.status === 'queued';
  }

  /** 任务开始执行过才算离开 queued；取消、重启时补记的失败不算。 */
  private noteProgress(run: Partial<Run> | undefined): void {
    if (run?.status === undefined || run.status === 'queued' || run.status === 'cancelled') return;
    if (run.error?.code !== 'server_restarted') this.queue.moved();
  }

  private runFrom(response: ApiResponse): Run {
    expectOnlyKeys(response.body, ['run'], '任务响应');
    const { run } = response.body as { run: unknown };
    assertMatches(schemas.run, run, '任务对象');
    return run as Run;
  }

  private authHeader(): Record<string, string> {
    return this.key === null ? {} : { Authorization: `Bearer ${this.key}` };
  }
}

export { TERMINAL_STATUSES };

/** 响应体外层只能有这些字段，多出来或缺少字段说明实现和规格不一致。expected 按字母顺序写。 */
function expectOnlyKeys(body: unknown, expected: string[], what: string): void {
  const keys = typeof body === 'object' && body !== null ? Object.keys(body).sort() : [];
  if (keys.join() !== expected.join()) {
    const shape = expected.map((key) => `"${key}": …`).join(', ');
    throw new Error(`${what}应为 { ${shape} }，实际字段为：${JSON.stringify(keys)}`);
  }
}
