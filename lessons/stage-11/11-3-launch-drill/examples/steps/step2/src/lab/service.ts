// 被发布的服务。每个版本是一个单独的进程，由 lab.ts 启动。
// 控制消息走父子进程之间的通道，不开放成 HTTP 接口：谁都能注入故障的服务不能上线。
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Fault } from '../types.ts';

const version = process.env['VERSION'] ?? 'v1';
const warmupMs = Number(process.env['WARMUP_MS'] ?? 300);
const words = ['住宿', '标准', '每晚', '650 元'];

let ready = false;
let draining = false;
let fault: Fault | null = null;

// region routes
const server = createServer((req, res) => {
  res.setHeader('x-version', version);
  res.on('close', () => {
    if (draining) server.closeIdleConnections();
  });
  if (req.url === '/healthz') return json(res, 200, { status: 'ok' });
  if (req.url === '/readyz') {
    const open = ready && !draining;
    return json(res, open ? 200 : 503, { status: open ? 'ready' : 'not_ready' });
  }
  if (req.url === '/v1/replies' && req.method === 'POST') return void reply(res);
  json(res, 404, { error: 'not_found' });
});
// endregion routes

// region reply
async function reply(res: ServerResponse): Promise<void> {
  if (!ready) return json(res, 503, { error: 'warming_up' });
  if (fault === 'errors') return json(res, 503, { error: 'model_unavailable' });
  if (fault === 'slow') await sleep(1200);
  await sleep(20);
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
  for (const [index, text] of words.entries()) {
    if (fault === 'cut' && index === 2) return void res.destroy();
    res.write(`data: ${JSON.stringify({ text })}\n\n`);
    await sleep(20);
  }
  res.end('event: done\ndata: {}\n\n');
}
// endregion reply

function json(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

// region control
export type Control = { type: 'fault'; fault: Fault } | { type: 'drain' };

/** 先让就绪检查失败、不收新连接，手上的回复做完，进程自己结束 */
function drain(): void {
  if (draining) return;
  draining = true;
  server.close(() => process.disconnect?.());
}

process.on('message', (message: Control) => {
  if (message.type === 'drain') return drain();
  if (message.fault === 'exit') process.exit(1);
  fault = message.fault;
});
process.on('SIGTERM', drain);
// 启动它的进程没了，它也不留下
process.on('disconnect', () => process.exit());
// endregion control

setTimeout(() => {
  ready = true;
}, warmupMs);
server.listen(0, '127.0.0.1', () => {
  process.send?.({ type: 'listening', port: (server.address() as AddressInfo).port });
});
