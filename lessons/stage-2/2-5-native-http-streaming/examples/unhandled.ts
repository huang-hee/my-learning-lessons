// 没人接住的 Promise 出错：浏览器里只在控制台打一行，Node 里整个进程退出。
// 在课程目录下运行：node examples/unhandled.ts          处理函数没有 catch
//                 node examples/unhandled.ts --catch  处理函数的错误被接住
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const withCatch = process.argv.includes('--catch');

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await Promise.resolve(); // 真实的处理函数总要等点什么：读请求体、查数据库、调模型
  if (req.url === '/bad') throw new Error('处理 /bad 时出错');
  res.end('ok');
}

// region server
const server = createServer((req, res) => {
  if (withCatch) {
    handle(req, res).catch(() => {
      res.statusCode = 500;
      res.end('出错了');
    });
  } else {
    void handle(req, res); // 返回的 Promise 没人管
  }
});
// endregion server

process.on('exit', (code) => console.log(`进程退出，退出码 ${code}`));
server.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
for (const path of ['/ok', '/bad', '/ok']) {
  const response = await fetch(base + path).catch((error: Error) => error);
  console.log(
    path,
    '→',
    response instanceof Error ? `请求失败：${response.message}` : response.status,
  );
}
server.close();
