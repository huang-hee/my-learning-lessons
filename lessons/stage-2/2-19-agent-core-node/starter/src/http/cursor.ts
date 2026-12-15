/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { IncomingMessage } from 'node:http';
import type { Run } from '../store/runs.ts';

export type CursorDecision = { kind: 'stream'; after: number } | { kind: 'no-content' };

/*
 * 第 7 步 续传：决定从哪个序号之后开始推送
 *
 * 游标取请求头 Last-Event-ID，没有时取查询参数 after，都没有时为 0；有请求头时忽略 after。
 * 不是纯数字或大于 run.lastSeq → 400 invalid_cursor（http/errors.ts 的 ApiError）。
 * 任务已结束且游标等于 run.lastSeq → { kind: 'no-content' }，路由会返回 204。
 */
export function resolveCursor(request: IncomingMessage, url: URL, run: Run): CursorDecision {
  // 第 7 步之前总是从头推送
  return { kind: 'stream', after: 0 };
}
