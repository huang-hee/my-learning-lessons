import { createServer, type Server, type ServerResponse } from 'node:http';
import type { EventLog, RunEvent } from './event-log.ts';

export function frame(event: RunEvent): string {
  return `id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`;
}

function sendEvents(response: ServerResponse, log: EventLog, past: RunEvent[]): void {
  const send = (event: RunEvent) => {
    response.write(frame(event));
  };
  for (const event of past) send(event);
  const unsubscribe = log.subscribe(send);
  response.on('close', unsubscribe);
}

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
    const past = log.readAfter(after);
    if (past === undefined) {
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
    sendEvents(response, log, past);
  });
}
