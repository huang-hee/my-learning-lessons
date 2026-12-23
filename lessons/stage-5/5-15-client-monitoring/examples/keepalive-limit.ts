// keepalive 请求的 64 KB 是整个页面共用的：10 KB 还没发完，再发 59 KB，会怎样。
//   node examples/keepalive-limit.ts
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openBrowser } from '../../5-8-react-flow-basics/dev/browser.ts';

const server = createServer((request, response) => {
  if (request.method !== 'POST') {
    response.writeHead(200, { 'content-type': 'text/html' });
    return response.end('<!doctype html><title>x</title>');
  }
  request.resume();
  // 慢慢回应，让几个请求同时没发完
  request.on('end', () => setTimeout(() => response.writeHead(204).end(), 1000));
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const browser = await openBrowser();
const page = await browser.newPage({ width: 400, height: 300 });
await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
const results = await page.run(async () => {
  const send = (kilobytes: number) =>
    fetch('/', { method: 'POST', keepalive: true, body: 'x'.repeat(kilobytes * 1000) }).then(
      () => `${kilobytes} KB  送到`,
      (error: unknown) => `${kilobytes} KB  ${String(error)}`,
    );
  // 第一个已经在路上，后三个是页面隐藏时补发的
  return Promise.all([10, 20, 20, 19].map(send));
});
console.log(results.join('\n'));
await browser.close();
server.close();
server.closeAllConnections();
