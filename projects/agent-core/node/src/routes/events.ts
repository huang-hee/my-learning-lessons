import type { ServerResponse } from 'node:http';
import { resolveCursor } from '../http/cursor.ts';
import { notFound } from '../http/errors.ts';
import type { RequestContext } from '../http/router.ts';
import { formatEvent, HEARTBEAT_LINE, RETRY_LINE } from '../http/sse.ts';
import { isTerminalEvent, listEventsAfter, type RunEvent } from '../store/events.ts';
import { findRun } from '../store/runs.ts';

// region 事件流
/**
 * 一条连接允许积压的字节数。客户端只连接、不读取时，没发出去的数据会一直堆在内存里；
 * 超过上限就断开，客户端凭 Last-Event-ID 重连续传，补发从数据库读，不占服务端内存。
 * 取模型单次回复上限（4 MiB）的两倍：模型一口气输出很长的回复时，正常读取的客户端不会被误断。
 */
const MAX_BACKLOG_BYTES = 8 * 1024 * 1024;
/** 补发时每次从数据库读多少条：一个任务可能有几千个事件，不能一次全读进内存。 */
const REPLAY_PAGE_SIZE = 200;
/** 补发期间最多攒多少个实时事件，超过时同样断开连接。 */
const MAX_BUFFERED_EVENTS = 1000;

/**
 * GET /v1/runs/:runId/events
 *
 * 先补发游标之后已落库的事件，再转发实时事件，按序号不重不漏：
 * 1. 先订阅总线，再查库。反过来的话，查库和订阅之间写入的事件两边都拿不到，就漏了。
 * 2. 补发期间收到的实时事件先攒着，补发完再处理。补发分页进行，页与页之间要等客户端读走数据，
 *    这段时间里任务仍在执行、仍会写入新事件。
 * 3. 只发送序号大于已发送序号的事件：同一个事件可能既在查库结果里又从总线收到，丢掉重复的。
 */
export async function streamEvents({
  app,
  request,
  response,
  url,
  params,
  owner,
}: RequestContext): Promise<void> {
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
  let closed = false;
  const buffered: RunEvent[] = [];

  const send = (event: RunEvent) => {
    if (closed || event.seq <= lastSent) return;
    if (response.writableLength > MAX_BACKLOG_BYTES) {
      disconnect();
      return;
    }
    response.write(formatEvent(event));
    lastSent = event.seq;
    // 终态事件之后不会再有事件，主动关闭连接
    if (isTerminalEvent(event.type)) close();
  };

  const unsubscribe = app.bus.subscribe(run.id, (event) => {
    if (!replaying) send(event);
    else if (buffered.length < MAX_BUFFERED_EVENTS) buffered.push(event);
    else disconnect();
  });
  const heartbeat = setInterval(() => {
    // 前面的数据还没被读走时，再发心跳没有意义，只会增加积压
    if (response.writableLength === 0) response.write(HEARTBEAT_LINE);
  }, app.config.heartbeatMs);

  function close() {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    unsubscribe();
    if (!response.writableEnded) response.end();
  }
  /** 积压过多时丢掉没发出去的数据，直接断开；response.end() 会等数据发完，停住的客户端永远等不到。 */
  function disconnect() {
    close();
    response.destroy();
  }
  // 客户端断开时清理订阅和定时器；任务本身继续执行
  response.on('close', close);

  for (;;) {
    const page = listEventsAfter(app.db, run.id, lastSent, REPLAY_PAGE_SIZE);
    for (const event of page) {
      send(event);
      // 等客户端读走再发下一条，补发时不会有积压
      if (!closed && response.writableLength >= response.writableHighWaterMark) {
        await flushed(response);
      }
    }
    if (closed || page.length < REPLAY_PAGE_SIZE) break;
  }
  replaying = false;
  for (const event of buffered) send(event);
}
// endregion 事件流

/**
 * 等已经写入的数据全部交给系统；连接断开时也结束等待。
 * 不用 'drain' 事件：响应对象和它下面的套接字各有一份缓冲，积压只在响应对象这一侧超限时，
 * 套接字不认为自己满过，'drain' 不会触发，会一直等下去。写入的回调没有这个问题。
 */
function flushed(response: ServerResponse): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      response.off('close', done);
      resolve();
    };
    response.on('close', done);
    response.write('', done);
  });
}
