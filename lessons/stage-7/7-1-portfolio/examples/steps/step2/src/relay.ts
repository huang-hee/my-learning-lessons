import { createServer, type Server, type ServerResponse } from 'node:http';
import type { EventLog, RunEvent } from './event-log.ts';

export function frame(event: RunEvent): string {
  return `id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`;
}

// #region pump
/**
 * 每条连接只记自己发到第几条，要发时去日志里取，不为它另外排队。
 * 写不动就停下，等 drain；停得太久、要的事件已经被清掉，就断开。
 * 先转成 Buffer 再写：有的 Node 版本里，直接写中文字符串可能等不到 drain。
 */
function sendEvents(response: ServerResponse, log: EventLog, after: number): void {
  let cursor = after;
  const pump = () => {
    const events = log.readAfter(cursor);
    if (events === undefined) {
      response.destroy();
      return;
    }
    if (response.writableNeedDrain) return;
    for (const event of events) {
      cursor = event.seq;
      if (!response.write(Buffer.from(frame(event)))) return;
    }
  };
  const unsubscribe = log.subscribe(pump);
  response.on('drain', pump);
  response.on('close', unsubscribe);
  pump();
}
// #endregion pump

/** GET /events?after=<序号>：先补上断线期间的事件，再接着推新的 */
export function createRelay(log: EventLog): Server {
  return createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://relay');
    if (url.pathname !== '/events') {
      response.writeHead(404).end();
      return;
    }
    const after = Number(url.searchParams.get('after') ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) {
      response.writeHead(400).end();
      return;
    }
    if (log.readAfter(after) === undefined) {
      response.writeHead(410, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: 'cursor_expired' }));
      return;
    }
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
    });
    // 还没有事件时也先把响应头发出去，客户端才知道已经连上
    response.flushHeaders();
    sendEvents(response, log, after);
  });
}
