// 示例：pnpm lesson demo 1.5 运行参考答案，加 --mine 运行自己的代码。
// 在本机起一个 ws 服务，分四幕制造断线，看客户端怎么反应。时间取决于机器和随机数。
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocketServer, type RawData, type WebSocket as ServerSocket } from 'ws';
import { ReconnectingSocket, type ReconnectOptions } from './socket.ts';

// region server
/** ws 收到的消息是 Buffer（也可能是 ArrayBuffer 或几段 Buffer），换成文字 */
const asText = (data: RawData) =>
  (Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Uint8Array)).toString('utf8');
/** 服务端的开关：拒绝新连接；不再回应（模拟对端掉线但连接没关，即半开） */
const mode = { refuse: false, silent: false };
const received: string[] = [];
const server = new WebSocketServer({
  port: 0,
  host: '127.0.0.1',
  verifyClient: (_info, done) => done(!mode.refuse, 503),
});
await new Promise((resolve) => server.once('listening', resolve));
const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
server.on('connection', (socket: ServerSocket) => {
  socket.on('message', (data) => {
    if (mode.silent) return;
    const text = asText(data);
    if (text === 'ping') socket.send('pong');
    else received.push(text);
  });
});
// endregion server

const started = Date.now();
const log = (text: string) =>
  console.log(`   [${String(Date.now() - started).padStart(5)} ms] ${text}`);
/** 第二幕用：客户端一进入 reconnecting 就执行一次 */
let onReconnecting: (() => void) | null = null;
const connect = (name: string, options: ReconnectOptions = {}) =>
  new ReconnectingSocket(url, {
    baseDelayMs: 200,
    maxDelayMs: 2000,
    createSocket: (target) => {
      log(`${name}：发起连接`);
      return new WebSocket(target);
    },
    onStateChange: (state) => {
      log(`${name}：状态 → ${state}`);
      if (state !== 'reconnecting' || onReconnecting === null) return;
      const callback = onReconnecting;
      onReconnecting = null;
      callback();
    },
    ...options,
  });

console.log('第一幕：服务端拒绝连接 3 秒，看重连间隔怎么增长');
mode.refuse = true;
const client = connect('客户端');
await sleep(3000);
mode.refuse = false;
await sleep(2500);

console.log('\n第二幕：服务端踢掉连接；断开那一刻发出的消息和断线期间发出的消息');
// 一察觉断线（进入 reconnecting）就发一条：这时新连接还没建立，只能排队
onReconnecting = () => log(`察觉断线后 send('断线期间发的')：返回 ${client.send('断线期间发的')}`);
for (const socket of server.clients) socket.terminate();
log(`断开后立刻 send('断开时发的')：返回 ${client.send('断开时发的')}`);
await sleep(1500);
log(`服务端收到：${JSON.stringify(received)}`);
client.close();

console.log('\n第三幕：服务端不再回应、也不关连接（半开），有心跳和没心跳的区别');
const withBeat = connect('有心跳', { heartbeatIntervalMs: 300, heartbeatTimeoutMs: 1000 });
const noBeat = connect('没心跳', { heartbeatIntervalMs: 300, heartbeatTimeoutMs: 600_000 });
await sleep(500);
// 对端像是掉线了：不回任何消息，也不接受新连接，但已有的连接没有关闭
mode.silent = true;
mode.refuse = true;
log('服务端开始沉默');
await sleep(1500);
log(`有心跳的客户端：${withBeat.state}；没心跳的客户端：${noBeat.state}`);
mode.silent = false;
mode.refuse = false;
withBeat.close();
noBeat.close();

console.log('\n第四幕：主动关闭之后');
const last = connect('客户端');
await sleep(300);
last.close();
await sleep(1000);
log(`关闭 1 秒后状态：${last.state}，服务端当前连接数：${server.clients.size}`);

for (const socket of server.clients) socket.terminate();
server.close();
