// 原样取自 1.4 的参考答案 lessons/stage-1/1-4-sse-parser/solution/src/sse.ts，判题用它读服务端发出的流
// region types
/** 一条 SSE 事件。 */
export interface SseEvent {
  /** event 字段，没写时为 message */
  event: string;
  /** 多行 data 用换行拼起来 */
  data: string;
  /** 派发这条事件时的 last event ID；为空时不带这个属性 */
  id?: string;
}
// endregion types

// region bom
/** 字节顺序标记（BOM），流的开头可能有一个 */
const BOM = '\uFEFF';
// endregion bom

/**
 * SSE 解析器，按 WHATWG HTML 标准「Interpreting an event stream」一节实现。
 * 纯同步、不碰网络：push 喂进解码好的文本，返回这段文本里结束的事件。
 */
export class SseParser {
  // region state
  /** 还没遇到换行的半行，等下一段文本接上 */
  #line = '';
  /** 规范里的三个缓冲：data、event type、last event ID */
  #data = '';
  #eventType = '';
  #idBuffer = '';
  /** 已经生效的 last event ID：派发事件时才从缓冲里取过来 */
  #lastEventId = '';
  #retry: number | null = null;
  /** 还没收到过文字：流开头的一个 BOM 要去掉 */
  #atStart = true;
  /** 上一段文本以 \r 结尾：这段开头的 \n 和它是同一个换行，要跳过 */
  #afterCr = false;

  /** 断线重连时放进 Last-Event-ID 请求头的值，空字符串表示不带 */
  get lastEventId(): string {
    return this.#lastEventId;
  }

  /** 服务端用 retry 字段要求的重连间隔（毫秒），没收到过时为 null */
  get retry(): number | null {
    return this.#retry;
  }
  // endregion state

  // region push
  push(chunk: string): SseEvent[] {
    let text = chunk;
    if (text === '') return [];
    if (this.#atStart) {
      this.#atStart = false;
      if (text.startsWith(BOM)) text = text.slice(1);
    }
    // \r\n 被切在两段之间：上一段已经把 \r 当作换行处理过了
    if (this.#afterCr && text.startsWith('\n')) text = text.slice(1);
    this.#afterCr = text.endsWith('\r');

    const lines = (this.#line + text).split(/\r\n|\r|\n/);
    // 最后一段后面没有换行，是还没收完的半行
    this.#line = lines.pop() ?? '';

    const events: SseEvent[] = [];
    for (const line of lines) {
      const event = this.#processLine(line);
      if (event !== undefined) events.push(event);
    }
    return events;
  }
  // endregion push

  // region end
  /** 这条流结束了：丢弃半行和半个事件。lastEventId 和 retry 留着，重连时要用 */
  end(): void {
    this.#line = '';
    this.#data = '';
    this.#eventType = '';
    // 半个事件里的 id 没等到派发，不生效
    this.#idBuffer = this.#lastEventId;
    this.#atStart = true;
    this.#afterCr = false;
  }
  // endregion end

  // region process-line
  #processLine(line: string): SseEvent | undefined {
    if (line === '') return this.#dispatch();
    if (line.startsWith(':')) return undefined; // 注释，常用作心跳

    const colon = line.indexOf(':');
    if (colon === -1) {
      // 没有冒号：整行是字段名，值为空字符串
      this.#processField(line, '');
      return undefined;
    }
    let value = line.slice(colon + 1);
    // 只去掉冒号后的一个空格
    if (value.startsWith(' ')) value = value.slice(1);
    this.#processField(line.slice(0, colon), value);
    return undefined;
  }
  // endregion process-line

  // region process-field
  #processField(field: string, value: string): void {
    // 字段名逐字比较，不忽略大小写；这四个以外的字段忽略
    switch (field) {
      case 'event':
        this.#eventType = value;
        break;
      case 'data':
        this.#data += `${value}\n`;
        break;
      case 'id':
        if (!value.includes('\0')) this.#idBuffer = value;
        break;
      case 'retry':
        if (/^[0-9]+$/.test(value)) this.#retry = Number(value);
        break;
    }
  }
  // endregion process-field

  // region dispatch
  #dispatch(): SseEvent | undefined {
    // 不管有没有 data，last event ID 都在这时生效
    this.#lastEventId = this.#idBuffer;
    if (this.#data === '') {
      this.#eventType = '';
      return undefined;
    }
    const event: SseEvent = {
      event: this.#eventType === '' ? 'message' : this.#eventType,
      // 每行 data 后面都追加过一个 \n，去掉最后一个
      data: this.#data.endsWith('\n') ? this.#data.slice(0, -1) : this.#data,
    };
    if (this.#lastEventId !== '') event.id = this.#lastEventId;
    this.#data = '';
    this.#eventType = '';
    return event;
  }
  // endregion dispatch
}

// region read-events
/**
 * 把响应体读成一条条 SSE 事件。网络分片可能切在一行、一个 \r\n、甚至一个汉字的中间，
 * 所以先用流式解码器把字节变成文字，再交给解析器按行处理。
 * 要在重连之间保留 lastEventId 和 retry 时，传入同一个 parser。
 */
export async function* readEvents(
  body: ReadableStream<Uint8Array>,
  parser: SseParser = new SseParser(),
): AsyncGenerator<SseEvent> {
  // TextDecoderStream 会记住被切开的半个字，等下一片到了再拼起来。
  // BOM 只能去一次：解析器已经去了，解码器就设 ignoreBOM 把它原样交出来
  const decoder = new TextDecoderStream('utf-8', { ignoreBOM: true });
  // TypeScript 的浏览器类型定义里，ReadableStream<Uint8Array> 不能直接接上解码器（它的输入写成
  // ArrayBuffer 或它的视图），先把 body 的类型放宽；运行时没有任何区别
  const reader = (body as ReadableStream<ArrayBufferView | ArrayBuffer>)
    .pipeThrough(decoder)
    .getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      yield* parser.push(value);
    }
  } finally {
    // 流读完、出错或调用方提前 break，这条流都结束了：丢弃半个事件，并取消读取释放连接
    parser.end();
    await reader.cancel().catch(() => {});
  }
}
// endregion read-events
