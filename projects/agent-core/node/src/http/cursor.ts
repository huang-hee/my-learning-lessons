import type { IncomingMessage } from 'node:http';
import { isTerminal, type Run } from '../store/runs.ts';
import { ApiError } from './errors.ts';

export type CursorDecision = { kind: 'stream'; after: number } | { kind: 'no-content' };

// region 续传游标
/**
 * 决定从哪个序号之后开始推送。
 * 请求头 Last-Event-ID 优先：浏览器和大多数 SSE 客户端重连时自动带它，
 * 而 after 是首次连接时写在地址里的，重连时地址不变，不能反映最新进度。
 */
export function resolveCursor(request: IncomingMessage, url: URL, run: Run): CursorDecision {
  const header = request.headers['last-event-id'];
  const headerValue = Array.isArray(header) ? header.join(',') : header;
  const raw = headerValue ?? url.searchParams.get('after') ?? '0';

  if (!/^[0-9]+$/.test(raw) || Number(raw) > run.lastSeq) {
    throw new ApiError(400, 'invalid_cursor', `游标不合法：${raw}（当前最后序号 ${run.lastSeq}）`);
  }
  const after = Number(raw);

  // 已经结束、也没有更多事件：返回 204，按 SSE 规范客户端收到后不再重连
  if (isTerminal(run.status) && after === run.lastSeq) return { kind: 'no-content' };
  return { kind: 'stream', after };
}
// endregion 续传游标
