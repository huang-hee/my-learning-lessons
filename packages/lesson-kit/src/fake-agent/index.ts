import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { assertSpec, schemas, toolArgumentProblems } from './spec.ts';

/**
 * 进程内的假 Agent 服务，给前端课程（1.9～1.14）的判题用。
 * 接口、状态码和事件格式严格按 projects/agent-core/spec；任务怎么执行不由它决定，
 * 而是由测试脚本逐个放出事件，并能制造断线、重复投递、延迟和指定的错误响应。
 * 发出的任务、事件、消息和错误响应都用规格的 JSON Schema 校验。
 */

export type RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

export type EventType =
  | 'run.started'
  | 'message.delta'
  | 'message.completed'
  | 'tool.requested'
  | 'tool.approval_required'
  | 'tool.approval_resolved'
  | 'tool.completed'
  | 'tool.failed'
  | 'run.completed'
  | 'run.failed'
  | 'run.cancelled';

export type ErrorCode =
  | 'invalid_request'
  | 'invalid_cursor'
  | 'unauthorized'
  | 'not_found'
  | 'idempotency_conflict'
  | 'session_busy'
  | 'approval_conflict'
  | 'run_not_waiting_approval'
  | 'invalid_tool_arguments'
  | 'internal_error';

export interface ErrorObject {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface Run {
  id: string;
  session_id: string;
  status: RunStatus;
  input: string;
  output: string | null;
  error: ErrorObject | null;
  last_seq: number;
  steps: number;
  created_at: string;
  updated_at: string;
  ended_at: string | null;
}

export interface AgentEvent {
  seq: number;
  run_id: string;
  type: EventType;
  at: string;
  data: Record<string, unknown>;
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

export interface RecordedRequest {
  method: string;
  /** 路径加查询参数，如 /v1/runs/run_x/events?after=3 */
  path: string;
  /** 请求头，名字是小写 */
  headers: Record<string, string>;
  /** 按 JSON 解析的请求体；不是 JSON 时是原文，没有请求体时是 undefined */
  body: unknown;
}

export interface Decision {
  callId: string;
  decision: 'approve' | 'reject';
  arguments: Record<string, unknown>;
}

/** 可以用 respondNext 改写响应的接口 */
export type RouteName = 'createRun' | 'getRun' | 'events' | 'approve' | 'cancel' | 'messages';

export interface ScriptedReply {
  /** 先等这么久再处理 */
  delayMs?: number;
  /** 直接返回这个状态码，不做正常处理：4xx、5xx 带错误响应体，其余（如 204）不带响应体 */
  status?: number;
  /** 错误码，必须是规格里的；没给时按接口和状态码推断（如发起任务的 409 是 session_busy） */
  code?: ErrorCode;
  message?: string;
  details?: Record<string, unknown>;
  /** 连续生效几次，默认 1 */
  times?: number;
}

export interface FakeAgentOptions {
  /** 合法的密钥，默认 test-key */
  apiKey?: string;
  /** 事件流空闲时的心跳间隔；不设时不发心跳，判题结果更确定 */
  heartbeatMs?: number;
  /** 创建任务后立即写入 run.started，默认 false：由测试脚本自己放出 */
  autoStart?: boolean;
}

export interface FakeAgent {
  /** 服务地址，如 http://127.0.0.1:52345，不带 /v1 */
  readonly url: string;
  readonly apiKey: string;
  /** 收到过的全部请求，按到达顺序 */
  readonly requests: readonly RecordedRequest[];
  /** 全部任务，按创建顺序 */
  readonly runs: readonly FakeRun[];
  /** 当前打开的事件流连接数 */
  openConnections(): number;
  /** 等下一个通过 POST /v1/runs 创建的任务（每个任务只交出一次） */
  nextRun(timeoutMs?: number): Promise<FakeRun>;
  /** 不经过 HTTP，直接造一个任务（如测试「打开已有任务」） */
  createRun(input: string, sessionId?: string): FakeRun;
  /**
   * 给这个接口排一个脚本：之后的请求按调用顺序逐个消费（每个脚本生效 times 次），延迟或返回指定的响应。
   * 同一个接口多次调用会排队，不会互相覆盖。
   */
  respondNext(route: RouteName, reply: ScriptedReply): void;
  /** 某个会话的消息 */
  messages(sessionId: string): readonly Message[];
  close(): Promise<void>;
}

export interface FakeRun {
  readonly id: string;
  readonly sessionId: string;
  readonly input: string;
  readonly status: RunStatus;
  /** 已放出的事件 */
  readonly events: readonly AgentEvent[];
  /** 收到的确认决定 */
  readonly decisions: readonly Decision[];
  /** 任务对象（与 GET /v1/runs/{id} 返回的相同） */
  snapshot(): Run;

  /** 放出一个事件：校验后持久化，推给所有打开的连接，并按事件更新任务状态 */
  emit(type: EventType, data?: Record<string, unknown>): AgentEvent;
  start(): AgentEvent;
  /** 一段文字：同一条回复的多段共用一个 message_id，直到 endMessage */
  delta(text: string): AgentEvent;
  /** 结束当前这条回复，写入 message.completed 和一条 assistant 消息 */
  endMessage(): AgentEvent;
  /** 发起工具调用，返回 call_id */
  requestTool(name: string, args: Record<string, unknown> | null): string;
  /** 发起需要确认的工具调用（tool.requested + tool.approval_required），返回 call_id */
  requireApproval(name: string, args: Record<string, unknown>): string;
  toolCompleted(callId: string, result: Record<string, unknown>): AgentEvent;
  toolFailed(callId: string, code: string, message?: string): AgentEvent;
  /** 结束任务；output 默认是最后一条回复的文字 */
  complete(output?: string): AgentEvent;
  fail(code: string, message?: string, details?: Record<string, unknown>): AgentEvent;
  cancel(): AgentEvent;

  /** 发出序号为 seq 的事件之后，断开当时打开的连接（只断一次） */
  cutAfter(seq: number): void;
  /** 立即断开这个任务的全部事件流连接 */
  disconnect(): void;
  /** 把已经发出的某个事件再发一遍给当前的连接（重复投递，序号不变） */
  redeliver(seq: number): void;
  /**
   * 放出序号为 seq 的事件时，不推给当时打开的连接（只跳过一次，事件照常持久化），用来制造序号缺口。
   * 不能跳过终态事件（放出时抛错）：终态事件发出后才关闭连接，跳过它连接就永远不关
   */
  skipDelivery(seq: number): void;
}

const TERMINAL: ReadonlySet<RunStatus> = new Set(['completed', 'failed', 'cancelled']);
const TERMINAL_EVENTS: ReadonlySet<EventType> = new Set([
  'run.completed',
  'run.failed',
  'run.cancelled',
]);
/** respondNext 没给错误码时，按接口和状态码推断规格里对应的那一个 */
function defaultCode(route: RouteName, status: number): ErrorCode {
  if (status === 400) return route === 'events' ? 'invalid_cursor' : 'invalid_request';
  if (status === 401) return 'unauthorized';
  if (status === 404) return 'not_found';
  if (status === 409) {
    if (route === 'createRun') return 'session_busy';
    if (route === 'approve') return 'run_not_waiting_approval';
  }
  if (status === 422) return 'invalid_tool_arguments';
  return 'internal_error';
}

function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString('base64url')}`;
}

function now(): string {
  return new Date().toISOString();
}

function safeDecode(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;
  constructor(status: number, code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function invalidRequest(fields: string[]): HttpError {
  return new HttpError(400, 'invalid_request', `请求不合法：${fields.join('、')}`, { fields });
}

export async function startFakeAgent(options: FakeAgentOptions = {}): Promise<FakeAgent> {
  const apiKey = options.apiKey ?? 'test-key';
  const requests: RecordedRequest[] = [];
  const runs: RunState[] = [];
  const sessions = new Map<string, Message[]>();
  const idempotency = new Map<string, { input: string; sessionId: string | null; run: RunState }>();
  const scripts = new Map<RouteName, (ScriptedReply & { left: number })[]>();
  /** 正在断开的连接：已经移出任务的连接列表，最后一个事件写出去后断开，之后什么都不再写 */
  const cutting = new WeakSet<ServerResponse>();
  const heartbeats = new Map<ServerResponse, NodeJS.Timeout>();
  const handedOut = new Set<RunState>();
  const waiters: ((run: RunState) => void)[] = [];
  const connections = new Set<ServerResponse>();

  /** 一个任务的全部状态，FakeRun 是给测试脚本的视图 */
  class RunState implements FakeRun {
    readonly id = newId('run');
    readonly sessionId: string;
    readonly input: string;
    status: RunStatus = 'queued';
    readonly events: AgentEvent[] = [];
    readonly decisions: Decision[] = [];
    output: string | null = null;
    error: ErrorObject | null = null;
    readonly createdAt = now();
    updatedAt = this.createdAt;
    endedAt: string | null = null;
    readonly streams = new Set<ServerResponse>();
    readonly cuts = new Set<number>();
    readonly skips = new Set<number>();
    readonly toolNames = new Map<string, string>();
    readonly pendingApprovals = new Map<string, Record<string, unknown>>();
    /** 由 createRun 直接造的，不经过 nextRun 交出 */
    createdDirectly = false;
    messageId: string | null = null;
    messageText = '';
    lastMessage: string | null = null;

    constructor(input: string, sessionId: string) {
      this.input = input;
      this.sessionId = sessionId;
    }

    snapshot(): Run {
      const run: Run = {
        id: this.id,
        session_id: this.sessionId,
        status: this.status,
        input: this.input,
        output: this.output,
        error: this.error,
        last_seq: this.events.length,
        // 一条回复算一步（至少 1 步，最多 8 步）：假服务不真的请求模型，只求和规格的约束一致
        steps: !this.events.some((event) => event.type === 'run.started')
          ? 0
          : Math.min(
              8,
              Math.max(1, this.events.filter((event) => event.type === 'message.completed').length),
            ),
        created_at: this.createdAt,
        updated_at: this.updatedAt,
        ended_at: this.endedAt,
      };
      assertSpec(schemas.run, run, '任务');
      return run;
    }

    emit(type: EventType, data: Record<string, unknown> = {}): AgentEvent {
      if (TERMINAL.has(this.status)) {
        throw new Error(`假 Agent 服务：任务已经是 ${this.status}，不能再放出 ${type}`);
      }
      const event: AgentEvent = {
        seq: this.events.length + 1,
        run_id: this.id,
        type,
        at: now(),
        data,
      };
      assertSpec(schemas.event, event, `事件 ${type}`);
      if (this.skips.has(event.seq) && TERMINAL_EVENTS.has(type)) {
        this.skips.delete(event.seq);
        // 终态事件发出后服务端才会关闭连接；跳过它，连接就永远不关，学习者只能等到判题超时
        throw new Error(
          `假 Agent 服务：skipDelivery 不能跳过终态事件（序号 ${event.seq} 是 ${type}）。要制造序号缺口，请跳过它前面的事件`,
        );
      }
      this.events.push(event);
      this.updatedAt = event.at;
      this.applyStatus(event);
      if (!this.skips.delete(event.seq)) deliver(this, event, [...this.streams]);
      return event;
    }

    private applyStatus(event: AgentEvent): void {
      const { data } = event;
      switch (event.type) {
        case 'run.started':
          this.status = 'running';
          break;
        case 'tool.requested':
          this.toolNames.set(String(data['call_id']), String(data['name']));
          break;
        case 'tool.approval_required':
          this.status = 'waiting_approval';
          this.pendingApprovals.set(
            String(data['call_id']),
            data['arguments'] as Record<string, unknown>,
          );
          break;
        case 'tool.approval_resolved':
          this.status = 'running';
          this.pendingApprovals.delete(String(data['call_id']));
          break;
        case 'message.completed':
          this.addMessage({
            id: String(data['message_id']),
            role: 'assistant',
            content: String(data['content']),
          });
          break;
        case 'tool.completed':
        case 'tool.failed': {
          const callId = String(data['call_id']);
          const content = JSON.stringify(
            event.type === 'tool.completed' ? data['result'] : { error: data['error'] },
          );
          this.addMessage({
            id: newId('msg'),
            role: 'tool',
            content,
            tool_call_id: callId,
            tool_name: this.toolNames.get(callId) ?? 'unknown',
          });
          break;
        }
        case 'run.completed':
          this.status = 'completed';
          this.output = String(data['output']);
          break;
        case 'run.failed':
          this.status = 'failed';
          this.error = data['error'] as ErrorObject;
          break;
        case 'run.cancelled':
          this.status = 'cancelled';
          break;
        default:
          break;
      }
      if (TERMINAL_EVENTS.has(event.type)) this.endedAt = event.at;
    }

    addMessage(message: Omit<Message, 'run_id' | 'created_at'>): void {
      const full: Message = { ...message, run_id: this.id, created_at: now() };
      assertSpec(schemas.message, full, '消息');
      sessions.get(this.sessionId)?.push(full);
    }

    start(): AgentEvent {
      return this.emit('run.started');
    }

    delta(text: string): AgentEvent {
      this.messageId ??= newId('msg');
      this.messageText += text;
      return this.emit('message.delta', { message_id: this.messageId, delta: text });
    }

    endMessage(): AgentEvent {
      if (this.messageId === null)
        throw new Error('假 Agent 服务：还没有放出 message.delta，没有要结束的回复');
      const event = this.emit('message.completed', {
        message_id: this.messageId,
        content: this.messageText,
      });
      this.lastMessage = this.messageText;
      this.messageId = null;
      this.messageText = '';
      return event;
    }

    requestTool(name: string, args: Record<string, unknown> | null): string {
      const callId = newId('call');
      this.emit('tool.requested', {
        call_id: callId,
        name,
        arguments: args,
        ...(args === null ? { raw_arguments: '{' } : {}),
      });
      return callId;
    }

    requireApproval(name: string, args: Record<string, unknown>): string {
      const callId = this.requestTool(name, args);
      this.emit('tool.approval_required', { call_id: callId, name, arguments: args });
      return callId;
    }

    toolCompleted(callId: string, result: Record<string, unknown>): AgentEvent {
      return this.emit('tool.completed', { call_id: callId, result });
    }

    toolFailed(callId: string, code: string, message = code): AgentEvent {
      return this.emit('tool.failed', { call_id: callId, error: { code, message } });
    }

    complete(output?: string): AgentEvent {
      const text = output ?? this.lastMessage;
      if (text === null)
        throw new Error('假 Agent 服务：complete() 需要 output，或者先放出一条完整的回复');
      return this.emit('run.completed', { output: text });
    }

    fail(code: string, message = code, details?: Record<string, unknown>): AgentEvent {
      return this.emit('run.failed', { error: { code, message, ...(details ? { details } : {}) } });
    }

    cancel(): AgentEvent {
      return this.emit('run.cancelled');
    }

    cutAfter(seq: number): void {
      this.cuts.add(seq);
    }

    disconnect(): void {
      for (const stream of [...this.streams]) stream.destroy();
    }

    redeliver(seq: number): void {
      const event = this.events[seq - 1];
      if (event === undefined) throw new Error(`假 Agent 服务：还没有序号为 ${seq} 的事件`);
      for (const stream of [...this.streams]) send(stream, event);
    }

    skipDelivery(seq: number): void {
      if (seq <= this.events.length) {
        throw new Error(`假 Agent 服务：序号为 ${seq} 的事件已经放出，不能再跳过`);
      }
      this.skips.add(seq);
    }
  }

  /** 这条连接还能不能写：已断开、已结束、正在断开的都不再写 */
  function writable(stream: ServerResponse): boolean {
    return !stream.destroyed && !stream.writableEnded && !cutting.has(stream);
  }

  /** 发一个事件；是终态事件时，发完关闭连接 */
  function send(stream: ServerResponse, event: AgentEvent): void {
    if (!writable(stream)) return;
    stream.write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    if (TERMINAL_EVENTS.has(event.type)) finish(stream, () => stream.end());
  }

  /**
   * 发给一组连接；它是 cutAfter 指定的那一个时，发完断开这些连接（只断一次）。
   * 决定断开的那一刻就把连接移出任务、标记为正在断开：同步紧接着放出的事件、补发循环里后面的事件都不会再写进去；
   * 真正断开要等这个事件写出去，客户端收到的恰好到这个事件为止。
   */
  function deliver(run: RunState, event: AgentEvent, streams: readonly ServerResponse[]): void {
    const cut = run.cuts.delete(event.seq);
    for (const stream of streams) {
      if (!cut) {
        send(stream, event);
        continue;
      }
      if (!writable(stream)) continue;
      run.streams.delete(stream);
      finish(stream, () => cutting.add(stream));
      stream.write(
        `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
        () => stream.destroy(),
      );
    }
  }

  /** 连接不再发事件：停掉心跳，再关闭或断开 */
  function finish(stream: ServerResponse, close: () => void): void {
    clearInterval(heartbeats.get(stream));
    heartbeats.delete(stream);
    close();
  }

  function createRun(input: string, sessionId?: string): RunState {
    const session = sessionId ?? newId('ses');
    if (!sessions.has(session)) sessions.set(session, []);
    const run = new RunState(input, session);
    runs.push(run);
    run.addMessage({ id: newId('msg'), role: 'user', content: input });
    return run;
  }

  function findRun(id: string | undefined): RunState {
    const run = runs.find((candidate) => candidate.id === id);
    if (run === undefined) throw new HttpError(404, 'not_found', '任务不存在');
    return run;
  }

  // ---- 各接口 ----

  function handleCreateRun(req: IncomingMessage, body: unknown): [number, unknown] {
    const fields: string[] = [];
    const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
    const payload = (isObject ? body : {}) as Record<string, unknown>;
    const input = payload['input'];
    const sessionId = payload['session_id'];
    const rawKey = req.headers['idempotency-key'];
    const key = Array.isArray(rawKey) ? rawKey.join(',') : rawKey;
    // 与 Node 参考实现的顺序一致：请求体整体不对 → 幂等键 → 各字段，命中一类就只报这一类
    if (!isObject) throw invalidRequest(['body']);
    if (key !== undefined && ([...key].length < 1 || [...key].length > 255)) {
      throw invalidRequest(['Idempotency-Key']);
    }
    if (typeof input !== 'string' || [...input].length < 1 || [...input].length > 8000)
      fields.push('input');
    if (sessionId !== undefined && sessionId !== null && typeof sessionId !== 'string')
      fields.push('session_id');
    if (fields.length > 0) throw invalidRequest(fields);

    const text = input as string;
    const session = (sessionId as string | null | undefined) ?? null;
    if (key !== undefined) {
      const previous = idempotency.get(key);
      if (previous !== undefined) {
        if (previous.input === text && previous.sessionId === session)
          return [200, { run: previous.run.snapshot() }];
        throw new HttpError(409, 'idempotency_conflict', '同一幂等键对应了不同的请求内容');
      }
    }
    if (session !== null && !sessions.has(session))
      throw new HttpError(404, 'not_found', '会话不存在');
    if (
      session !== null &&
      runs.some((run) => run.sessionId === session && !TERMINAL.has(run.status))
    ) {
      throw new HttpError(409, 'session_busy', '会话里已有未结束的任务');
    }
    const run = createRun(text, session ?? undefined);
    if (key !== undefined) idempotency.set(key, { input: text, sessionId: session, run });
    const snapshot = run.snapshot();
    if (options.autoStart === true) queueMicrotask(() => run.start());
    const waiter = waiters.shift();
    if (waiter !== undefined) {
      handedOut.add(run);
      waiter(run);
    }
    return [201, { run: snapshot }];
  }

  function handleApprove(run: RunState, callId: string, body: unknown): [number, unknown] {
    if (!run.toolNames.has(callId)) throw new HttpError(404, 'not_found', '任务里没有这个工具调用');
    const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
    const payload = (isObject ? body : {}) as Record<string, unknown>;
    const decision = payload['decision'];
    const args = payload['arguments'];
    // 与 Node 参考实现一致：按出错的字段分别报
    if (!isObject) throw invalidRequest(['body']);
    if (decision !== 'approve' && decision !== 'reject') throw invalidRequest(['decision']);
    if (args !== undefined && decision === 'reject') throw invalidRequest(['arguments']);
    if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) {
      throw invalidRequest(['arguments']);
    }
    const previous = run.decisions.find((item) => item.callId === callId);
    if (previous !== undefined) {
      if (previous.decision === decision) return [200, { run: run.snapshot() }];
      throw new HttpError(409, 'approval_conflict', '这个调用已经有不同的决定');
    }
    const original = run.pendingApprovals.get(callId);
    if (run.status !== 'waiting_approval' || original === undefined) {
      throw new HttpError(409, 'run_not_waiting_approval', '任务不在等待这个调用的确认');
    }
    const replacement = args as Record<string, unknown> | undefined;
    if (replacement !== undefined) {
      // 按规格的工具参数 Schema 校验；不认识的工具名不校验
      const problems = toolArgumentProblems(run.toolNames.get(callId) ?? '', replacement);
      if (problems !== undefined && problems.length > 0) {
        throw new HttpError(422, 'invalid_tool_arguments', `参数不合法：${problems.join('、')}`, {
          fields: problems,
        });
      }
    }
    const finalArgs = replacement ?? original;
    run.decisions.push({ callId, decision, arguments: finalArgs });
    run.emit('tool.approval_resolved', { call_id: callId, decision, arguments: finalArgs });
    return [200, { run: run.snapshot() }];
  }

  function handleEvents(
    req: IncomingMessage,
    res: ServerResponse,
    run: RunState,
    query: URLSearchParams,
  ): void {
    const header = req.headers['last-event-id'];
    const raw = typeof header === 'string' ? header : (query.get('after') ?? '0');
    const lastSeq = run.events.length;
    if (!/^\d+$/.test(raw) || raw.replace(/^0+(?=\d)/, '').length > 15 || Number(raw) > lastSeq) {
      throw new HttpError(400, 'invalid_cursor', '游标不合法或超过 last_seq');
    }
    const cursor = Number(raw);
    if (TERMINAL.has(run.status) && cursor === lastSeq) {
      res.writeHead(204).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('retry: 1000\n\n');
    connections.add(res);
    run.streams.add(res);
    if (options.heartbeatMs !== undefined) {
      heartbeats.set(
        res,
        setInterval(() => {
          if (writable(res)) res.write(': ping\n\n');
        }, options.heartbeatMs),
      );
    }
    // 客户端断开后还在写的那一下会报错，这里接住，不让它变成未捕获的异常
    res.on('error', () => {});
    res.on('close', () => {
      clearInterval(heartbeats.get(res));
      heartbeats.delete(res);
      connections.delete(res);
      run.streams.delete(res);
    });
    for (const event of run.events.slice(cursor)) {
      deliver(run, event, [res]);
      if (!writable(res)) return;
    }
  }

  async function route(req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    // 与 Node 参考实现一致：预检不需要鉴权；这个假服务不配置跨域白名单，所以不带 Access-Control-* 头
    if (method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (method === 'GET' && url.pathname === '/healthz') return reply(res, 200, { status: 'ok' });
    if (!url.pathname.startsWith('/v1/')) throw new HttpError(404, 'not_found', '接口不存在');

    // 按路径段匹配：末尾斜杠、连续的斜杠不影响，路径参数按 URL 编码解开（与 Node 参考实现一致）
    const raw = url.pathname.split('/').filter((part) => part !== '');
    const parts = raw.map(safeDecode);
    const shape = `${method} ${raw.map((part, index) => (index >= 2 && index % 2 === 0 ? ':' : part)).join('/')}`;
    const routes: Record<string, RouteName> = {
      'POST v1/runs': 'createRun',
      'GET v1/runs/:': 'getRun',
      'GET v1/runs/:/events': 'events',
      'POST v1/runs/:/cancel': 'cancel',
      'POST v1/runs/:/approvals/:': 'approve',
      'GET v1/sessions/:/messages': 'messages',
    };
    const name = parts.includes(undefined) ? undefined : routes[shape];
    let run: RunState | undefined;

    // 方案名不区分大小写，和密钥之间至少一个空格（只认空格）
    const match = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '');
    if (match?.[1] !== apiKey) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      throw new HttpError(401, 'unauthorized', '缺少或错误的密钥');
    }
    if (name === undefined) throw new HttpError(404, 'not_found', '接口不存在');

    const queue = scripts.get(name);
    const script = queue?.[0];
    if (script !== undefined) {
      script.left -= 1;
      if (script.left <= 0) queue!.shift();
      if (script.delayMs !== undefined)
        await new Promise((resolve) => setTimeout(resolve, script.delayMs));
      if (script.status !== undefined) {
        if (script.status < 400) {
          res.writeHead(script.status).end();
          return;
        }
        const code = script.code ?? defaultCode(name, script.status);
        throw new HttpError(script.status, code, script.message ?? code, script.details);
      }
    }

    switch (name) {
      case 'createRun': {
        const [status, payload] = handleCreateRun(req, body);
        return reply(res, status, payload);
      }
      case 'getRun':
        return reply(res, 200, { run: findRun(parts[2]).snapshot() });
      case 'events':
        return handleEvents(req, res, findRun(parts[2]), url.searchParams);
      case 'cancel':
        run = findRun(parts[2]);
        if (!TERMINAL.has(run.status)) run.cancel();
        return reply(res, 200, { run: run.snapshot() });
      case 'approve': {
        run = findRun(parts[2]);
        const [status, payload] = handleApprove(run, parts[4] ?? '', body);
        return reply(res, status, payload);
      }
      case 'messages': {
        const messages = sessions.get(parts[2] ?? '');
        if (messages === undefined) throw new HttpError(404, 'not_found', '会话不存在');
        return reply(res, 200, { messages });
      }
    }
  }

  function reply(res: ServerResponse, status: number, payload: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
  }

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: unknown = text === '' ? undefined : text;
      try {
        if (text !== '') body = JSON.parse(text);
      } catch {
        // 不是 JSON 时保留原文，由各接口按「请求体不合法」处理
      }
      requests.push({
        method: req.method ?? 'GET',
        path: req.url ?? '/',
        headers: Object.fromEntries(
          Object.entries(req.headers).map(([name, value]) => [
            name,
            Array.isArray(value) ? value.join(', ') : (value ?? ''),
          ]),
        ),
        body,
      });
      route(req, res, body).catch((error: unknown) => {
        if (!(error instanceof HttpError)) {
          // 测试脚本或规格校验出的错：照实返回 500，同时让测试看到原因
          console.error(error);
          error = new HttpError(
            500,
            'internal_error',
            error instanceof Error ? error.message : String(error),
          );
        }
        const httpError = error as HttpError;
        const payload = {
          error: {
            code: httpError.code,
            message: httpError.message,
            ...(httpError.details ? { details: httpError.details } : {}),
          },
        };
        assertSpec(schemas.errorResponse, payload, '错误响应');
        if (!res.headersSent) reply(res, httpError.status, payload);
      });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    apiKey,
    requests,
    runs,
    openConnections: () => connections.size,
    nextRun(timeoutMs = 5000) {
      const ready = runs.find((run) => !handedOut.has(run) && !run.createdDirectly);
      if (ready !== undefined) {
        handedOut.add(ready);
        return Promise.resolve(ready);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(onRun), 1);
          reject(
            new Error(`假 Agent 服务：${timeoutMs} 毫秒内没有收到发起任务的请求（POST /v1/runs）`),
          );
        }, timeoutMs);
        const onRun = (run: RunState) => {
          clearTimeout(timer);
          resolve(run);
        };
        waiters.push(onRun);
      });
    },
    createRun(input, sessionId) {
      const run = createRun(input, sessionId);
      run.createdDirectly = true;
      return run;
    },
    respondNext(name, scripted) {
      scripts.set(name, [...(scripts.get(name) ?? []), { ...scripted, left: scripted.times ?? 1 }]);
    },
    messages(sessionId) {
      return sessions.get(sessionId) ?? [];
    },
    async close() {
      for (const connection of connections) connection.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
