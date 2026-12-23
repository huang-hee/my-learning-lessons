export type StreamItem =
  | { kind: 'retry'; value: string }
  | { kind: 'comment'; text: string }
  | { kind: 'event'; id: string | undefined; event: string | undefined; data: string };

/** 在限定时间内没有读到下一项。由调用方补上「已经收到了什么」再报给学习者。 */
export class SseTimeoutError extends Error {}

/**
 * 测试用的 SSE 读取器：保留原始的 retry、注释、id 等信息，契约测试要检查这些细节。
 * 浏览器的 EventSource 会吞掉它们，也不能带 Authorization，所以自己用 fetch 解析。
 *
 * 按 WHATWG 规范解析：行结束符可以是 LF、CRLF 或单独的 CR，空行表示一条消息结束。
 * 其他语言的实现（如 Python 的 sse-starlette）可能输出 CRLF，不能只认 LF。
 */
export class SseReader {
  readonly response: Response;
  /**
   * 等待期间定期调用的检查：返回一段说明时立即结束等待并报告它，
   * 用于明显不会再有进展的情况（如任务一直是 queued），不必等满超时。
   */
  watchdog: (() => Promise<string | undefined>) | undefined;
  /** 隔多久检查一次 */
  watchdogMs = () => 1000;
  /** 连接出错断开（不是正常结束）时调用，查明原因后可以抛出说明。 */
  onBroken: (() => Promise<void>) | undefined;
  private readonly reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  private readonly controller: AbortController;
  private readonly decoder = new TextDecoder();
  /** 还没凑成完整一行的文字。 */
  private partialLine = '';
  /** 上一块以 CR 结尾：如果下一块以 LF 开头，两者合起来是一个 CRLF，不能算两个行结束符。 */
  private pendingCr = false;
  /** 当前这条消息已经读到的原始行，用于报错时展示无法解析的数据。 */
  private blockLines: string[] = [];
  private id: string | undefined;
  private event: string | undefined;
  private data: string[] = [];
  private readonly queue: StreamItem[] = [];
  private finished = false;
  /** 超时返回时底层的读取还在进行，留着下次继续用，否则那一块数据会丢。 */
  private pendingRead: ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']> | undefined;

  constructor(response: Response, controller: AbortController) {
    this.response = response;
    this.controller = controller;
    // 只有事件流才逐块读取；错误响应保留响应体，让调用方按 JSON 读取
    this.reader =
      response.status === 200
        ? (response.body as ReadableStream<Uint8Array> | null)?.getReader()
        : undefined;
  }

  /** 等待期间收没收到过数据（含心跳），决定超时的说明怎么写。 */
  private describeSilence(received: boolean, timeoutMs: number): string {
    const seconds = timeoutMs / 1000;
    return received
      ? `事件流的连接上有数据，但 ${seconds} 秒内没有等到一条完整的消息`
      : `事件流的连接还开着，但 ${seconds} 秒内没有收到任何数据，连心跳也没有`;
  }

  /** 读取下一项；连接结束（含被服务端关闭或出错）时返回 undefined；超时抛 SseTimeoutError。 */
  async next(timeoutMs: number): Promise<StreamItem | undefined> {
    const deadline = Date.now() + timeoutMs;
    let received = false;
    while (this.queue.length === 0) {
      if (this.finished || this.reader === undefined) return undefined;
      const remaining = deadline - Date.now();
      const silence = () => new SseTimeoutError(this.describeSilence(received, timeoutMs));
      if (remaining <= 0) throw silence();
      this.pendingRead ??= this.reader.read();
      const result = await withTimeout(this.pendingRead, remaining, silence).catch(
        async (error: unknown) => {
          if (error instanceof SseTimeoutError) throw error;
          if (!this.controller.signal.aborted) await this.onBroken?.();
          // 连接被断开时读取会出错，和正常结束一样处理
          return { done: true as const, value: undefined };
        },
      );
      this.pendingRead = undefined;
      received = true;
      if (result.done) {
        this.finished = true;
        this.feed(this.decoder.decode(), true);
      } else {
        this.feed(this.decoder.decode(result.value, { stream: true }), false);
      }
    }
    return this.queue.shift();
  }

  get closed(): boolean {
    return this.finished && this.queue.length === 0;
  }

  /** 已经收到、但还没构成一条完整消息的原始数据，报错时附上，方便看出格式哪里不对。 */
  get unparsedText(): string {
    return [...this.blockLines, this.partialLine].filter((line) => line !== '').join('\n');
  }

  close(): void {
    this.controller.abort();
    this.finished = true;
  }

  private feed(text: string, end: boolean): void {
    let rest = text;
    // 空块不能消耗掉待确认的 CR：要等到真正有字符的那一块才知道它后面是不是 LF
    if (this.pendingCr && rest !== '') {
      this.pendingCr = false;
      if (rest.startsWith('\n')) rest = rest.slice(1);
    }
    for (;;) {
      const match = /\r\n|\r|\n/.exec(rest);
      if (match === null) break;
      // 文本末尾的 CR 后面可能紧跟下一块开头的 LF，先当作行结束，记下来等下一块确认
      if (match[0] === '\r' && match.index === rest.length - 1) this.pendingCr = true;
      this.handleLine(this.partialLine + rest.slice(0, match.index));
      this.partialLine = '';
      rest = rest.slice(match.index + match[0].length);
    }
    this.partialLine += rest;
    // 规范规定流结束时丢弃没有以空行结束的消息；这里保留在 unparsedText 里供报错展示
    if (end && this.partialLine !== '') this.blockLines.push(this.partialLine);
    if (end) this.partialLine = '';
  }

  private handleLine(line: string): void {
    if (line === '') {
      this.dispatch();
      return;
    }
    this.blockLines.push(line);
    if (line.startsWith(':')) {
      this.queue.push({ kind: 'comment', text: line.slice(1).trim() });
      return;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'retry') this.queue.push({ kind: 'retry', value });
    else if (field === 'id') this.id = value;
    else if (field === 'event') this.event = value;
    else if (field === 'data') this.data.push(value);
  }

  private dispatch(): void {
    if (this.data.length > 0) {
      this.queue.push({
        kind: 'event',
        id: this.id,
        event: this.event,
        data: this.data.join('\n'),
      });
    }
    this.id = undefined;
    this.event = undefined;
    this.data = [];
    this.blockLines = [];
  }
}

export async function openSse(
  open: (init: RequestInit) => Promise<Response>,
  headers: Record<string, string>,
): Promise<SseReader> {
  const controller = new AbortController();
  const response = await open({ headers, signal: controller.signal });
  return new SseReader(response, controller);
}

function withTimeout<T>(promise: Promise<T>, ms: number, error: () => Error): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(error()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
