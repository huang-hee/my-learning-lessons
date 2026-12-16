// 最小的 SSE 读取：把响应体读成一条条 { id, event, data }。
// 只够这个示例用，完整的解析器（注释、retry、BOM、半个事件）在 1.4 从零实现。

export interface SseMessage {
  id: string | undefined;
  event: string;
  data: string;
}

export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  let buffer = '';
  let message: SseMessage = { id: undefined, event: 'message', data: '' };
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      if (line === '') {
        if (message.data !== '') yield message;
        message = { id: undefined, event: 'message', data: '' };
      } else if (line.startsWith('id: ')) {
        message.id = line.slice(4);
      } else if (line.startsWith('event: ')) {
        message.event = line.slice(7);
      } else if (line.startsWith('data: ')) {
        message.data += line.slice(6);
      }
      // 以冒号开头的心跳、retry 字段这里用不到，直接跳过
    }
  }
}
