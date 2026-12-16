// 示例服务：/healthz 健康检查，/api/export 导出一份很大的 JSON（同步计算，会占住主线程），
// /metrics 返回事件循环的统计。

import { createServer as createHttpServer, type Server } from 'node:http';
// region imports
import { createLoopMonitor } from './loop-monitor.ts';
// endregion imports

export interface ServerOptions {
  /** 主线程被占住超过多少毫秒就记一条警告，默认 100 */
  thresholdMs?: number;
  /** 警告写到哪里，默认 console.warn */
  warn?: (message: string) => void;
}

/** 造一份有 rows 条消息的导出数据，再整个序列化：数据越大，主线程被占得越久 */
function exportMessages(rows: number): string {
  const messages = Array.from({ length: rows }, (_, index) => ({
    id: `msg-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    content: `第 ${index} 条消息的内容`,
  }));
  return JSON.stringify({ messages });
}

export function createServer({
  thresholdMs = 100,
  warn = console.warn,
}: ServerOptions = {}): Server {
  // region monitor
  const monitor = createLoopMonitor({
    thresholdMs,
    onBlocked: ({ durationMs }) => warn(`事件循环被阻塞了约 ${durationMs.toFixed(0)} 毫秒`),
  });
  // endregion monitor

  const server = createHttpServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const reply = (status: number, body: string, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    };
    if (url.pathname === '/healthz') {
      reply(200, 'ok', 'text/plain; charset=utf-8');
    } else if (url.pathname === '/api/export') {
      reply(200, exportMessages(Number(url.searchParams.get('rows') ?? '1000')));
      // region metrics
    } else if (url.pathname === '/metrics') {
      reply(200, JSON.stringify(monitor.snapshot()));
      // endregion metrics
    } else {
      reply(404, JSON.stringify({ error: '没有这个接口' }));
    }
  });
  // region close
  server.on('close', () => monitor.stop()); // 服务关闭时一起停掉监控
  // endregion close
  return server;
}
