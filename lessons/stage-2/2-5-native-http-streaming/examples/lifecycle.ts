// 一个请求从连接到结束，服务端依次看到什么。
// 在课程目录 lessons/stage-2/2-5-native-http-streaming 下运行：node examples/lifecycle.ts
//
// 客户端用原始的 TCP 连接手写 HTTP：先发请求头，隔 300 毫秒发一半请求体，再隔 300 毫秒发另一半；
// 收到回复后在同一条连接上再发一个请求，最后断开。
import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const t0 = Date.now();
const log = (text: string) => console.log(`${String(Date.now() - t0).padStart(4)} 毫秒  ${text}`);

// region server
const server = createServer((req, res) => {
  log(`服务端：request 事件，请求头到了：${req.method} ${req.url}`);
  req.on('data', (chunk: Buffer) =>
    log(`服务端：请求体的一片 ${JSON.stringify(chunk.toString())}`),
  );
  req.on('end', () => {
    log('服务端：请求体读完（end）');
    res.end('ok');
  });
  res.on('finish', () => log('服务端：响应交给了操作系统（finish）'));
});
server.on('connection', (socket) => {
  log('服务端：新的 TCP 连接（connection）');
  socket.on('close', () => log('服务端：TCP 连接关闭'));
});
// endregion server

server.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address() as AddressInfo;

// region client
const socket = connect(port, '127.0.0.1');
socket.on('data', (chunk: Buffer) =>
  log(`客户端：收到 ${JSON.stringify(chunk.toString().split('\r\n')[0])}`),
);
await new Promise((resolve) => socket.once('connect', resolve));
socket.write('POST /a HTTP/1.1\r\nHost: localhost\r\nContent-Length: 10\r\n\r\n');
await sleep(300);
socket.write('hello');
await sleep(300);
socket.write('world');
await sleep(100);
socket.write('GET /b HTTP/1.1\r\nHost: localhost\r\n\r\n'); // 同一条连接上的第二个请求
await sleep(100);
socket.end();
// endregion client
await sleep(100);
server.close();
