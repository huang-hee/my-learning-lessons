// 怎么知道客户端走了：req 的 close、res 的 close 和 finish 各在什么时候触发。
// 在课程目录下运行：node examples/disconnect.ts
//
// 第一幕：客户端发完请求体，收到一片后断开。第二幕：响应正常结束。
import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

let t0 = Date.now();
const log = (text: string) =>
  console.log(`   ${String(Date.now() - t0).padStart(4)} 毫秒  ${text}`);

// region server
const server = createServer((req, res) => {
  req.on('close', () => log('req 的 close'));
  res.on('finish', () => log('res 的 finish'));
  res.on('close', () => log(`res 的 close，writableFinished = ${res.writableFinished}`));
  req.resume(); // 读完请求体（这里不关心内容）
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: 第一片\n\n');
  if (req.url === '/normal') setTimeout(() => res.end('data: 完\n\n'), 200);
});
// endregion server

server.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address() as AddressInfo;

for (const [title, path] of [
  ['第一幕：客户端在第 300 毫秒断开', '/abort'],
  ['第二幕：服务端在第 200 毫秒正常结束响应', '/normal'],
] as const) {
  console.log(title);
  t0 = Date.now();
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => {});
  socket.write(
    `POST ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi`,
  );
  await sleep(300);
  if (path === '/abort') log('客户端断开');
  socket.destroy();
  await sleep(100);
}
server.close();
