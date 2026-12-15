/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { RequestContext } from '../http/router.ts';
import { todo } from '../todo.ts';

/*
 * 第 3 步 事件流：GET /v1/runs/:runId/events
 *
 * 1. 查任务（不存在或不属于 owner 时 404）；用 http/cursor.ts 的 resolveCursor 决定从哪里开始
 *    （第 7 步才实现，现在总是从 0 开始）；结果是 no-content 时返回 204。
 * 2. 返回 200 和 text/event-stream 响应头，先写 http/sse.ts 的 RETRY_LINE。
 * 3. 先订阅总线，再查库补发游标之后的事件；补发期间收到的实时事件先攒着，补发完再发。
 *    只发送序号大于已发送序号的事件，避免重复。
 * 4. 每 app.config.heartbeatMs 毫秒写一次 HEARTBEAT_LINE。
 * 5. 发出终态事件后结束响应；连接关闭时清理订阅和定时器。
 */
export function streamEvents(context: RequestContext): void {
  todo(3, '实现 routes/events.ts 的 streamEvents');
}
