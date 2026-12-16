// http.Server 的三个超时：默认值是多少，到点了各发生什么。
// 在课程目录下运行：node examples/timeouts.ts
import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

// region defaults
const defaults = createServer();
console.log('第一幕：默认值（毫秒）');
console.log('   keepAliveTimeout =', defaults.keepAliveTimeout);
console.log('   headersTimeout   =', defaults.headersTimeout);
console.log('   requestTimeout   =', defaults.requestTimeout);
// endregion defaults

// region shortened
// 演示用：都改短。检查请求头、请求是否超时的定时器默认 30 秒才看一次，也改短
const server = createServer(
  {
    keepAliveTimeout: 500,
    headersTimeout: 1000,
    requestTimeout: 2000,
    connectionsCheckingInterval: 100,
  },
  (req, res) => {
    req.resume();
    req.on('end', () => res.end('ok'));
  },
);
// endregion shortened
server.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address() as AddressInfo;

/** 开一条连接，记下收到的第一行和连接什么时候被关掉 */
async function watch(title: string, send: (write: (text: string) => void) => Promise<void> | void) {
  console.log(title);
  const t0 = Date.now();
  const socket = connect(port, '127.0.0.1');
  socket.on('data', (chunk: Buffer) =>
    console.log(
      `   ${Date.now() - t0} 毫秒：收到 ${JSON.stringify(chunk.toString().split('\r\n')[0])}`,
    ),
  );
  const closed = new Promise((resolve) => socket.on('close', resolve));
  await new Promise((resolve) => socket.once('connect', resolve));
  await send((text) => socket.write(text));
  await closed;
  console.log(`   ${Date.now() - t0} 毫秒：服务端关掉了连接`);
}

await watch('第二幕：一个请求结束后连接空着（keepAliveTimeout 500）', (write) => {
  write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
});
await watch('第三幕：请求头只发一半就不发了（headersTimeout 1000）', (write) => {
  write('GET / HTTP/1.1\r\nHost: local');
});
await watch(
  '第四幕：请求头发完了，请求体每 500 毫秒才来一个字节（requestTimeout 2000）',
  async (write) => {
    write('POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 100\r\n\r\n');
    for (let i = 0; i < 3; i += 1) {
      await sleep(500);
      write('x');
    }
  },
);
server.close();
