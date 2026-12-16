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

/**
 * SSE 解析器，按 WHATWG HTML 标准「Interpreting an event stream」一节实现。
 * 纯同步、不碰网络：push 喂进解码好的文本，返回这段文本里结束的事件。
 */
export class SseParser {
  // region state
  /** 还没遇到换行的半行，等下一段文本接上 */
  #line = '';
  /** 规范里的缓冲：data 和 event type */
  #data = '';
  #eventType = '';
  // endregion state

  /** 断线重连时放进 Last-Event-ID 请求头的值，空字符串表示不带 */
  get lastEventId(): string {
    return '';
  }

  /** 服务端用 retry 字段要求的重连间隔（毫秒），没收到过时为 null */
  get retry(): number | null {
    return null;
  }

  // region push
  push(chunk: string): SseEvent[] {
    const lines = (this.#line + chunk).split(/\r\n|\r|\n/);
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

  /** 这条流结束了：丢弃半行和半个事件。lastEventId 和 retry 留着，重连时要用 */
  end(): void {}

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
    // 字段名逐字比较，不忽略大小写；id、retry 第 2 步再处理，其余字段忽略
    switch (field) {
      case 'event':
        this.#eventType = value;
        break;
      case 'data':
        this.#data += `${value}\n`;
        break;
    }
  }
  // endregion process-field

  // region dispatch
  #dispatch(): SseEvent | undefined {
    if (this.#data === '') {
      this.#eventType = '';
      return undefined;
    }
    const event: SseEvent = {
      event: this.#eventType === '' ? 'message' : this.#eventType,
      // 每行 data 后面都追加过一个 \n，去掉最后一个
      data: this.#data.endsWith('\n') ? this.#data.slice(0, -1) : this.#data,
    };
    this.#data = '';
    this.#eventType = '';
    return event;
  }
  // endregion dispatch
}

/**
 * 把响应体读成一条条 SSE 事件。
 * 起始版本：每一片字节单独解码再交给解析器，第 3 步改正。
 */
export async function* readEvents(
  body: ReadableStream<Uint8Array>,
  parser: SseParser = new SseParser(),
): AsyncGenerator<SseEvent> {
  for await (const chunk of body) {
    yield* parser.push(new TextDecoder().decode(chunk));
  }
  parser.end();
}
