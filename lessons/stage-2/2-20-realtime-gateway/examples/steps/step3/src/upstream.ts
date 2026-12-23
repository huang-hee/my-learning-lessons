// 上游（Agent 服务）的客户端：事件流、会话消息、发起任务。接口见 projects/agent-core/spec。
// SSE 的解析 1.4 写过一遍，这里只取网关用得到的部分：每个事件的 data 是一行 JSON。

// region 类型
/** 上游事件信封（agent-core 规格 6.1） */
export interface UpstreamEvent {
  seq: number;
  run_id: string;
  type: string;
  at: string;
  data: Record<string, unknown>;
}

export interface UpstreamMessage {
  id: string;
  run_id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  created_at: string;
}

/** 打开事件流的结果。status 为 200 时才有 events；其余状态码原样给出，由调用方决定怎么报错 */
export type EventStreamResult =
  { status: 200; events: AsyncIterable<UpstreamEvent> } | { status: number; code: string | null };

/** 连不上、超时、响应格式不对：和「上游明确返回了某个状态码」分开，调用方按 upstream_unavailable 处理 */
export class UpstreamError extends Error {}

export interface Upstream {
  /** 打开一个任务的事件流，带 Last-Event-ID: cursor。signal 中止时连接断开、events 的迭代抛出 AbortError */
  openEvents(
    apiKey: string,
    runId: string,
    cursor: number,
    signal: AbortSignal,
  ): Promise<EventStreamResult>;
  /** 读一个会话的全部消息。404 返回 null */
  fetchMessages(apiKey: string, sessionId: string): Promise<UpstreamMessage[] | null>;
  /** 原样转发 POST /v1/runs，返回上游的状态码、Content-Type 和响应体 */
  createRun(
    headers: Record<string, string>,
    body: Buffer,
  ): Promise<{ status: number; contentType: string | null; body: Buffer }>;
  /** 此刻打开着的事件流个数（已收到 200、还没结束的） */
  openStreams(): number;
}
// endregion 类型

/** 能提前取消的超时：事件流收到 200 之后可以开很久，不能再受它限制 */
function cancellableTimeout(ms: number, outer?: AbortSignal) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new UpstreamError(`上游 ${ms} 毫秒没有响应`)),
    ms,
  );
  // 外面的 signal 一直连着：收到响应头之后中止它，也要能断开正在读的响应体
  outer?.addEventListener('abort', () => controller.abort(outer.reason), { once: true });
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

async function errorCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: { code?: unknown } };
    return typeof body.error?.code === 'string' ? body.error.code : null;
  } catch {
    return null;
  }
}

// region SSE
/** 把响应体拆成一个个事件。行结束符可以是 LF、CRLF 或单独的 CR；注释行（心跳）忽略 */
async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<UpstreamEvent> {
  let buffer = '';
  let data: string[] = [];
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let match: RegExpExecArray | null;
    // 末尾单独的 \r 可能是 \r\n 的前半，等下一片再判断
    while ((match = /\r\n|\n|\r(?=[^\n])/.exec(buffer)) !== null) {
      const line = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      if (line === '') {
        if (data.length > 0) yield JSON.parse(data.join('\n')) as UpstreamEvent;
        data = [];
      } else if (line.startsWith('data:')) {
        data.push(line.slice(line[5] === ' ' ? 6 : 5));
      }
    }
  }
}
// endregion SSE

export function createUpstream(baseUrl: string, timeoutMs: number): Upstream {
  let streams = 0;

  /** 发请求并用 read 读响应，两步合计不超过 timeoutMs：只管到响应头的话，响应体发到一半停住会一直等下去 */
  async function request<T>(
    path: string,
    init: RequestInit,
    read: (response: Response) => T | Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const timeout = cancellableTimeout(timeoutMs, signal);
    try {
      return await read(await fetch(`${baseUrl}${path}`, { ...init, signal: timeout.signal }));
    } catch (error) {
      if (signal?.aborted === true || error instanceof UpstreamError) throw error;
      const reason =
        timeout.signal.reason instanceof UpstreamError
          ? timeout.signal.reason.message
          : (error as Error).message;
      throw new UpstreamError(`请求上游失败：${reason}`, { cause: error });
    } finally {
      timeout.done();
    }
  }

  return {
    async openEvents(apiKey, runId, cursor, signal) {
      const opened = await request(
        `/v1/runs/${encodeURIComponent(runId)}/events`,
        { headers: { authorization: `Bearer ${apiKey}`, 'last-event-id': String(cursor) } },
        async (response) => {
          // 200 的响应体是事件流，不在这里读
          if (response.status === 200 && response.body !== null) return response.body;
          const code = response.status === 204 ? null : await errorCode(response);
          return { status: response.status, code };
        },
        signal,
      );
      if (!(opened instanceof ReadableStream)) return opened;
      const body = opened;
      // 开始读才算一条打开的事件流；没读就放弃的，由调用方中止 signal 断开连接
      async function* events(): AsyncGenerator<UpstreamEvent> {
        streams += 1;
        try {
          yield* readSse(body);
        } finally {
          streams -= 1;
          // 迭代提前结束（调用方 break 或出错）时断开连接，不留半开的请求
          await body.cancel().catch(() => {});
        }
      }
      return { status: 200, events: events() };
    },

    async fetchMessages(apiKey, sessionId) {
      const text = await request(
        `/v1/sessions/${encodeURIComponent(sessionId)}/messages`,
        { headers: { authorization: `Bearer ${apiKey}` } },
        async (response) => {
          if (response.status === 200) return response.text();
          await response.body?.cancel();
          if (response.status === 404) return null;
          throw new UpstreamError(`读取会话消息时上游返回 ${response.status}`);
        },
      );
      if (text === null) return null;
      try {
        return (JSON.parse(text) as { messages: UpstreamMessage[] }).messages;
      } catch (error) {
        throw new UpstreamError('上游的会话消息不是合法的 JSON', { cause: error });
      }
    },

    async createRun(headers, body) {
      return request('/v1/runs', { method: 'POST', headers, body }, async (response) => ({
        status: response.status,
        contentType: response.headers.get('content-type'),
        body: Buffer.from(await response.arrayBuffer()),
      }));
    },

    openStreams: () => streams,
  };
}
