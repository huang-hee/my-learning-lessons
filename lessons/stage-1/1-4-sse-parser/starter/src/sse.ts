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
 *
 * 起始版本：方法都还是空的，按课文「动手写」一步步补上。
 */
export class SseParser {
  /** 断线重连时放进 Last-Event-ID 请求头的值，空字符串表示不带 */
  get lastEventId(): string {
    return '';
  }

  /** 服务端用 retry 字段要求的重连间隔（毫秒），没收到过时为 null */
  get retry(): number | null {
    return null;
  }

  push(chunk: string): SseEvent[] {
    void chunk;
    return [];
  }

  /** 这条流结束了：丢弃半行和半个事件。lastEventId 和 retry 留着，重连时要用 */
  end(): void {}
}

// region starter-read-events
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
// endregion starter-read-events
