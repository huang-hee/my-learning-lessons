// 导出用到的消息格式和两个小工具，起始代码里已经写好，不用改
export interface ChatMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

/** 把一行 JSON 解析成消息；不是合法 JSON、或者字段不对时抛错 */
export function parseMessage(line: string): ChatMessage {
  const value: unknown = JSON.parse(line);
  if (typeof value !== 'object' || value === null) throw new Error('不是一个对象');
  const message = value as Record<string, unknown>;
  for (const key of ['id', 'sessionId', 'content', 'createdAt']) {
    if (typeof message[key] !== 'string') throw new Error(`${key} 不是字符串`);
  }
  if (message['role'] !== 'user' && message['role'] !== 'assistant') {
    throw new Error('role 只能是 user 或 assistant');
  }
  return value as ChatMessage;
}

/** 消息写成一行 NDJSON，带换行 */
export function toLine(message: ChatMessage): string {
  return `${JSON.stringify(message)}\n`;
}
