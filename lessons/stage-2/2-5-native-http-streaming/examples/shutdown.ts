// server.close() 到底等什么：一条空闲的 keep-alive 连接，加一条正在流式输出的连接。
// 在课程目录下运行：node examples/shutdown.ts         只调用 server.close()
//                 node examples/shutdown.ts --idle  流结束时再调用 closeIdleConnections()
import { createServer, request, Agent, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const closeIdle = process.argv.includes('--idle');
const t0 = Date.now();
const log = (text: string) => console.log(`${String(Date.now() - t0).padStart(5)} 毫秒  ${text}`);

let stream: ServerResponse | undefined;
const server = createServer((req, res) => {
  if (req.url === '/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(': 开始\n\n');
    stream = res;
    if (closeIdle) res.on('close', () => server.closeIdleConnections());
    return;
  }
  res.end('ok');
});
server.on('connection', (socket) => socket.on('close', () => log('服务端：一条连接关闭')));
server.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address() as AddressInfo;

// 两个客户端都开着 keep-alive：响应结束后连接留着，等下一个请求复用
const get = (path: string, agent = new Agent({ keepAlive: true })) =>
  new Promise<void>((resolve) => {
    request({ host: '127.0.0.1', port, path, agent }, (res) => {
      res.resume();
      res.once('data', () => resolve());
    }).end();
  });
await get('/healthz');
log('一条连接请求完 /healthz，空闲着');
await get('/stream');
log('另一条连接正在接收 /stream');

// region close
log('调用 server.close()');
server.close(() => log('server.close() 的回调：所有连接都关掉了'));
await sleep(500);
log('结束 /stream 这个响应');
stream?.end();
// endregion close
