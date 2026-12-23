// 按需加载的文件第一次下载失败，网络恢复后再 import() 一次，浏览器会不会重新请求。
//   node examples/chunk-retry.ts
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openBrowser } from '../../5-8-react-flow-basics/dev/browser.ts';

let requests = 0;
const server = createServer((request, response) => {
  if (request.url !== '/export.js') {
    response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html>');
    return;
  }
  requests += 1;
  if (requests === 1) response.writeHead(503).end();
  else response.writeHead(200, { 'content-type': 'text/javascript' }).end('export const ok = 1;');
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const browser = await openBrowser();
const tab = await browser.newPage({ width: 600, height: 400 });
await tab.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
// region retry
const results = await tab.run(async () => {
  const lines: string[] = [];
  const url = '/export.js';
  for (let turn = 1; turn <= 3; turn += 1) {
    lines.push(
      await import(url).then(
        () => `第 ${turn} 次 import()：成功`,
        (error: Error) => `第 ${turn} 次 import()：${error.name}: ${error.message.split(':')[0]}`,
      ),
    );
  }
  return lines;
});
// endregion retry
console.log(results.join('\n'));
console.log(`服务器收到 ${requests} 次请求`);
await browser.close();
server.close();
