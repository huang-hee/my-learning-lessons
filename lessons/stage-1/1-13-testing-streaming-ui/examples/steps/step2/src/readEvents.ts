// 1.7 的参考答案。这节课不改它，只给它写测试；判题会换上判题自带的这一份
/** 一条 SSE 事件。 */
export interface SseEvent {
  /** event 字段，没写时为 message */
  event: string;
  /** 多行 data 用换行拼起来 */
  data: string;
  id?: string;
}

// region read-events
/**
 * 把响应体读成一条条 SSE 事件（课程 1.4 的解析器）。
 * 网络分包可能把一行、甚至一个汉字切成两半，所以边解码边按行切，事件以空行结束。
 * 调用方提前结束遍历（break / return）时会取消读取，释放底层连接。
 */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  // stream: true 让解码器记住被切开的半个汉字，等下一片到了再拼起来
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  let event = '';
  let id: string | undefined;

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });

      // 结尾的 \r 可能是 \r\n 的前半，\n 还在下一个分片里，这一行先不切；
      // 流已经结束时不会再有 \n，它就是一个完整的行结束符
      const pendingCr = !done && buffer.endsWith('\r');
      const lines = (pendingCr ? buffer.slice(0, -1) : buffer).split(/\r\n|\r|\n/);
      // 最后一段是还没收完的半行，留到下一个分片
      buffer = (lines.pop() ?? '') + (pendingCr ? '\r' : '');

      for (const line of lines) {
        if (line === '') {
          if (data.length > 0) yield { event: event || 'message', data: data.join('\n'), id };
          data = [];
          event = '';
          continue;
        }
        if (line.startsWith(':')) continue; // 注释行，常用作心跳

        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        const raw = colon === -1 ? '' : line.slice(colon + 1);
        const fieldValue = raw.startsWith(' ') ? raw.slice(1) : raw;
        if (field === 'data') data.push(fieldValue);
        else if (field === 'event') event = fieldValue;
        else if (field === 'id' && !fieldValue.includes('\0')) id = fieldValue;
      }
      // 流结束时还没遇到空行的半个事件按规范丢弃
      if (done) return;
    }
  } finally {
    // 正常读完时取消是空操作；提前结束或出错时取消读取，让浏览器关掉连接
    await reader.cancel().catch(() => {});
  }
}
// endregion read-events
