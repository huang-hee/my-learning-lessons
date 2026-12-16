import { vi } from 'vitest';

/**
 * 可控的假服务：替换全局 fetch，拦下页面发往 /api/chat 的每个请求。
 * 什么时候回响应、发哪几片、怎么结束，全由测试一步步决定，不靠等待真实时间。
 */

export interface SentMessage {
  role: string;
  content: string;
}

// region request
/** 一次被拦下的请求。下面的方法对应服务端能做的事：回响应、发一片、正常结束、断开、报错。 */
export class FakeChatRequest {
  /** 页面发来的对话历史 */
  readonly messages: SentMessage[];
  private readonly signal: AbortSignal | undefined;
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

  /** 页面有没有中断这个请求（调用了 AbortController 的 abort） */
  get aborted(): boolean {
    return this.signal?.aborted ?? false;
  }

  /** 回 200 和一个空的 SSE 流，之后用 text / done / cut 往流里写 */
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

  /** 发一片文字，格式和模型的流式接口一样 */
  text(content: string): void {
    this.raw(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`);
  }

  /** 正常结束：发结束标记 [DONE]，再关闭流 */
  done(): void {
    this.raw('data: [DONE]\n\n');
    this.controller?.close();
  }

  /** 中途断开：没发结束标记就关闭流 */
  cut(): void {
    this.controller?.close();
  }

  /** 网络出错：连接被意外重置，页面读流时会收到一个错误 */
  breakConnection(): void {
    this.controller?.error(new TypeError('network error'));
  }

  /** 直接写一段原始文本，用来造格式不对的数据 */
  raw(text: string): void {
    this.controller?.enqueue(this.encoder.encode(text));
  }

  /** 回一个错误状态码和 JSON 错误体，格式和模型服务的错误一样 */
  fail(status: number): void {
    this.resolveResponse(
      new Response(JSON.stringify({ error: { message: 'mock error', type: 'server_error' } }), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }
}
// endregion request

function parseMessages(body: BodyInit | null | undefined): SentMessage[] {
  if (typeof body !== 'string') return [];
  try {
    const parsed = JSON.parse(body) as { messages?: SentMessage[] };
    return parsed.messages ?? [];
  } catch {
    return [];
  }
}

// region install
/** 用假的 fetch 替换全局 fetch。测试结束后由 Vitest 换回真的（配置里开了 unstubGlobals）。 */
export function installFakeChatServer() {
  const requests: FakeChatRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const request = new FakeChatRequest(init);
      requests.push(request);
      return request.response;
    }),
  );
  return {
    /** 收到过的全部请求，按先后排列 */
    requests,
    /** 最近一次请求；还没有请求时抛错，说明测试里还没让页面发送 */
    latest(): FakeChatRequest {
      const last = requests.at(-1);
      if (last === undefined) throw new Error('假服务还没收到请求：先让页面发送一个问题');
      return last;
    },
  };
}
// endregion install

// region stream-of
/** 把几段字节拼成一个流，每段是一次网络分片。单元测试用它直接喂给 readEvents。 */
export function streamOf(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}
// endregion stream-of
