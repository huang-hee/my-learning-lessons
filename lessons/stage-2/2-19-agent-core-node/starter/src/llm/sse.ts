/** 单个事件的上限：流没有总长度，不设上限的话，一条不换行的数据就能占满内存。 */
const MAX_EVENT_BYTES = 1024 * 1024;

export class EventTooLargeError extends Error {}

// region 读取 SSE
/**
 * 把响应体切成一条条 SSE 消息，逐条产出 data 字段的内容。
 * 网络分片可以切在任意位置（一行的中间、一个汉字的中间），所以先攒成完整的行再解析，
 * 解码时用 stream 模式让 TextDecoder 保留被切断的多字节字符。
 */
export async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = '';
  let dataLines: string[] = [];
  /** dataLines 的总字节数。 */
  let dataBytes = 0;
  let finished = false;

  try {
    while (!finished) {
      const { value, done } = await reader.read();
      finished = done;
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const { lines, rest } = splitLines(buffer, done);
      buffer = rest;

      for (const line of lines) {
        // 空行表示一条消息结束
        if (line === '') {
          if (dataLines.length > 0) yield dataLines.join('\n');
          dataLines = [];
          dataBytes = 0;
        } else if (line.startsWith('data:')) {
          dataBytes += Buffer.byteLength(line);
          // 在交给调用方之前检查，单行刚好在这次读完的也拦得住
          if (dataBytes > MAX_EVENT_BYTES) throw new EventTooLargeError('模型的单个事件过大');
          dataLines.push(line.slice(5).replace(/^ /, ''));
        }
        // 其他字段（event、id、retry）和注释行在这里用不到，直接忽略
      }
      // 还没读到行尾的部分也算：不检查的话，一直不换行的数据会无限累积
      if (dataBytes + Buffer.byteLength(buffer) > MAX_EVENT_BYTES) {
        throw new EventTooLargeError('模型的单个事件过大');
      }
    }
  } finally {
    // 调用方读到 [DONE] 提前结束、或者出错时，主动放弃剩下的响应体，释放连接
    // 流已经出错时 cancel 也会失败，这时忽略它，让原来的错误传出去
    if (!finished) await reader.cancel().catch(() => undefined);
  }
}

/**
 * 取出缓冲区里的完整行。行结束符可以是 \n、\r\n 或单独的 \r（WHATWG 规范允许的三种）。
 * 缓冲区以 \r 结尾时，下一块可能以 \n 开头，两者合起来才是一个 \r\n，所以先留着等下一块；
 * 流已经结束时，就把它当作行结束符。
 */
function splitLines(buffer: string, streamEnded: boolean): { lines: string[]; rest: string } {
  const lines: string[] = [];
  let rest = buffer;
  for (;;) {
    const end = rest.search(/[\r\n]/);
    if (end === -1) break;
    if (rest[end] === '\r' && end === rest.length - 1 && !streamEnded) break;
    lines.push(rest.slice(0, end));
    rest = rest.slice(end + (rest.startsWith('\r\n', end) ? 2 : 1));
  }
  return { lines, rest };
}
// endregion 读取 SSE
