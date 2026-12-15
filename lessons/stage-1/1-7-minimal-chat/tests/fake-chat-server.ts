import { vi } from 'vitest';

export interface SentMessage {
  role: string;
  content: string;
}

/**
 * 一次被拦截的 /api/chat 请求。由测试决定什么时候回响应、发哪些分片、怎么结束，
 * 这样「收到一片后页面上是什么样」「停止时请求是否真的中断」都能精确检查。
 */
export class FakeChatRequest {
  readonly messages: SentMessage[];
  readonly signal: AbortSignal | undefined;

  private resolveResponse!: (response: Response) => void;
  private rejectResponse!: (reason: unknown) => void;
  private controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  private readonly encoder = new TextEncoder();
  readonly response: Promise<Response>;

  constructor(init: RequestInit | undefined) {
    this.signal = init?.signal ?? undefined;
    this.messages = parseMessages(init?.body);
    this.response = new Promise<Response>((resolve, reject) => {
      this.resolveResponse = resolve;
      this.rejectResponse = reject;
    });

    // 和真实的 fetch 一样：中断后，还没到的响应以 AbortError 失败，正在读的流也以 AbortError 出错
    this.signal?.addEventListener('abort', () => {
      const error = new DOMException('The operation was aborted.', 'AbortError');
      this.rejectResponse(error);
      try {
        this.controller?.error(error);
      } catch {
        // 流已经结束
      }
    });
  }

  get aborted(): boolean {
    return this.signal?.aborted ?? false;
  }

  /** 回 200 和一个 SSE 流，之后用 text / done / cut 控制流的内容。 */
  open(): void {
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.controller = controller;
      },
    });
    this.resolveResponse(
      new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    );
  }

  /** 发一片文字增量，格式与模型流式接口一致。 */
  text(content: string): void {
    this.raw(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`);
  }

  /** 正常结束：发结束标记再关闭流。 */
  done(): void {
    this.raw('data: [DONE]\n\n');
    this.controller?.close();
  }

  /** 中途断开：不发结束标记就关闭流。 */
  cut(): void {
    this.controller?.close();
  }

  /** 网络错误：连接被意外重置，读取方会收到一个错误。 */
  breakConnection(): void {
    this.controller?.error(new TypeError('network error'));
  }

  raw(text: string): void {
    this.controller?.enqueue(this.encoder.encode(text));
  }

  /** 回一个错误状态码和 JSON 错误体，与模型服务的错误格式一致。 */
  fail(status: number): void {
    this.resolveResponse(
      new Response(JSON.stringify({ error: { message: 'mock error', type: 'server_error' } }), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }
}

function parseMessages(body: BodyInit | null | undefined): SentMessage[] {
  if (typeof body !== 'string') return [];
  try {
    const parsed = JSON.parse(body) as { messages?: SentMessage[] };
    return parsed.messages ?? [];
  } catch {
    return [];
  }
}

/** 用假的 fetch 替换全局 fetch，记录每一次请求。 */
export function installFakeChatServer() {
  const requests: FakeChatRequest[] = [];
  const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    const request = new FakeChatRequest(init);
    requests.push(request);
    return request.response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return { requests };
}
