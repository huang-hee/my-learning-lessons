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
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).replace(/^ /, ''));
        }
        // 其他字段（event、id、retry）和注释行在这里用不到，直接忽略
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
