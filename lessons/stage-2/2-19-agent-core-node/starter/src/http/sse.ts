import type { RunEvent } from '../store/events.ts';
import { toEventJson } from './serialize.ts';

// region SSE 格式
/** 一条 SSE 消息：id 是序号，供客户端断线后用 Last-Event-ID 续传；以空行结束。 */
export function formatEvent(event: RunEvent): string {
  return `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(toEventJson(event))}\n\n`;
}

/** 告诉客户端断线后等 1 秒再重连。 */
export const RETRY_LINE = 'retry: 1000\n\n';

/** 冒号开头的行是注释，客户端会忽略；定期发送，防止中间的代理因连接空闲而断开它。 */
export const HEARTBEAT_LINE = ': ping\n\n';
// endregion SSE 格式
