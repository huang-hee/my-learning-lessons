import { resolveCursor } from '../http/cursor.ts';
import { notFound } from '../http/errors.ts';
import type { RequestContext } from '../http/router.ts';
import { formatEvent, HEARTBEAT_LINE, RETRY_LINE } from '../http/sse.ts';
import { isTerminalEvent, listEventsAfter, type RunEvent } from '../store/events.ts';
import { findRun } from '../store/runs.ts';

// region 事件流
/**
 * GET /v1/runs/:runId/events
 *
 * 先补发游标之后已落库的事件，再转发实时事件，按序号不重不漏：
 * 1. 先订阅总线，再查库。反过来的话，查库和订阅之间写入的事件两边都拿不到，就漏了。
 *    这个实现用的 node:sqlite 是同步 API，查库期间不会有别的代码插进来写事件，
 *    所以在这里顺序反过来也不会真的漏；换成异步数据库驱动或多线程语言，中间就有了空隙，必须按这个顺序。
 * 2. 查库期间收到的实时事件先攒着，补发完再处理。
 * 3. 只发送序号大于已发送序号的事件：同一个事件可能既在查库结果里又从总线收到，丢掉重复的。
 */
export function streamEvents({ app, request, response, url, params, owner }: RequestContext): void {
  const run = findRun(app.db, params.runId ?? '', owner);
  if (run === undefined) throw notFound('任务');

  const cursor = resolveCursor(request, url, run);
  if (cursor.kind === 'no-content') {
    response.writeHead(204);
    response.end();
    return;
  }

  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    // 让 Nginx 等反向代理不要缓冲，事件才能立即到达客户端
    'X-Accel-Buffering': 'no',
  });
  response.write(RETRY_LINE);

  let lastSent = cursor.after;
  let replaying = true;
  const buffered: RunEvent[] = [];

  const send = (event: RunEvent) => {
    if (response.writableEnded || event.seq <= lastSent) return;
    // 不处理背压：客户端读得慢时，没发出去的数据会一直堆在内存里。
    // 生产环境应当在积压超过上限（response.writableLength）时直接断开连接，
    // 让客户端凭 Last-Event-ID 重连续传，补发会从数据库读，不占服务端内存。
    response.write(formatEvent(event));
    lastSent = event.seq;
    // 终态事件之后不会再有事件，主动关闭连接
    if (isTerminalEvent(event.type)) close();
  };

  const unsubscribe = app.bus.subscribe(run.id, (event) => {
    if (replaying) buffered.push(event);
    else send(event);
  });
  const heartbeat = setInterval(() => response.write(HEARTBEAT_LINE), app.config.heartbeatMs);

  function close() {
    clearInterval(heartbeat);
    unsubscribe();
    if (!response.writableEnded) response.end();
  }
  // 客户端断开时清理订阅和定时器；任务本身继续执行
  response.on('close', close);

  for (const event of listEventsAfter(app.db, run.id, cursor.after)) send(event);
  replaying = false;
  for (const event of buffered) send(event);
}
// endregion 事件流
