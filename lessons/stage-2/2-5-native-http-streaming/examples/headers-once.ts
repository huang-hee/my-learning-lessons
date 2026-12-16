// 响应头只能发一次：开始写响应体之后，再改状态码或加响应头会怎样。
// 在课程目录下运行：node examples/headers-once.ts
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

// region server
const server = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: 第一片\n\n'); // 状态行和响应头随第一片一起发出去了
  console.log('headersSent =', res.headersSent);
  try {
    res.statusCode = 500; // 已经没用了：状态行早就发出去
    res.setHeader('X-Error', 'yes');
  } catch (error) {
    console.log('改响应头：', (error as NodeJS.ErrnoException).code, (error as Error).message);
  }
  res.end('data: 第二片\n\n');
});
// endregion server

server.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address() as AddressInfo;
const response = await fetch(`http://127.0.0.1:${port}/`);
console.log(
  '客户端收到的状态码：',
  response.status,
  '，X-Error：',
  response.headers.get('x-error'),
);
await response.text();
server.close();
