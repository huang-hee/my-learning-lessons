// 取自 2.5 的 src/sse.ts
// region sse
/**
 * 一条 SSE 事件。data 用 JSON：JSON.stringify 会把换行写成 \n 两个字符，
 * 不管回复里有多少换行、空行，data 都只占一行，空行只出现在事件末尾。
 */
export function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** 冒号开头的行是注释，客户端忽略它；定期发一条，让中间的代理知道连接还活着 */
export const HEARTBEAT = ': ping\n\n';
// endregion sse
