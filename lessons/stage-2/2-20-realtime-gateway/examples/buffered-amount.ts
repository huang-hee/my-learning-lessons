// node examples/buffered-amount.ts：客户端不读时，服务端写出去的数据先进操作系统的缓冲区，满了才堆在进程里。
// bufferedAmount 只数进程里的那部分；send 的回调在数据交给操作系统之后才调用。
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { sleep } from './support.ts';

const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
await once(server, 'listening');
const { port } = server.address() as { port: number };
const client = new WebSocket(`ws://127.0.0.1:${port}`);
const [socket] = (await once(server, 'connection')) as [WebSocket];
await once(client, 'open');

// region paused
console.log('第一幕：客户端停止读取，服务端每次发 64 KB，共 4 MB');
client.pause();
const chunk = 'x'.repeat(64 * 1024);
let sent = 0;
let flushed = 0;
for (let index = 1; index <= 64; index += 1) {
  socket.send(chunk, () => (flushed += 1));
  sent += 1;
  if (index % 16 === 0) {
    await sleep(100);
    const total = (index * chunk.length) / 1024 / 1024;
    const buffered = socket.bufferedAmount / 1024 / 1024;
    console.log(
      `   已发 ${total.toFixed(1)} MB：bufferedAmount ${buffered.toFixed(2)} MB，` +
        `操作系统收下 ${(total - buffered).toFixed(2)} MB；send 回调 ${flushed}/${sent} 条`,
    );
  }
}
// endregion paused

// region resume
console.log('第二幕：客户端恢复读取');
client.resume();
await sleep(300);
console.log(`   bufferedAmount ${socket.bufferedAmount}，send 回调 ${flushed}/${sent} 条`);
// endregion resume

client.close();
server.close();
