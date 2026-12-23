// 关掉标签页的那一刻发送，三种办法各送到多少，有没有带上 Cookie。
//   node examples/hide-page.ts
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openBrowser } from '../../5-8-react-flow-basics/dev/browser.ts';

const TURNS = 20;
const arrived = new Map<string, { count: number; cookie: boolean }>();
const server = createServer((request, response) => {
  if (request.method === 'POST') {
    const way = request.url!.slice(1);
    let size = 0;
    request.on('data', (chunk: Buffer) => (size += chunk.length));
    request.on('end', () => {
      const seen = arrived.get(way) ?? { count: 0, cookie: false };
      if (size === 20_000) seen.count += 1;
      seen.cookie ||= Boolean(request.headers.cookie);
      arrived.set(way, seen);
      response.writeHead(204).end();
    });
    return;
  }
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'set-cookie': 'login=demo; Path=/',
  });
  response.end('<!doctype html><title>x</title>');
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
const browser = await openBrowser();
for (const way of ['fetch', 'keepalive', 'beacon']) {
  for (let turn = 0; turn < TURNS; turn += 1) {
    const page = await browser.newPage({ width: 600, height: 400 });
    await page.goto(`${base}?${way}${turn}`);
    // region ways
    await page.run((way: string) => {
      const body = 'x'.repeat(20_000);
      const options: RequestInit = { method: 'POST', body, credentials: 'omit' };
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'hidden') return;
        if (way === 'fetch') void fetch('/fetch', options);
        if (way === 'keepalive') void fetch('/keepalive', { ...options, keepalive: true });
        if (way === 'beacon') navigator.sendBeacon('/beacon', body);
      });
    }, way);
    // endregion ways
    await page.close();
  }
}
await new Promise((done) => setTimeout(done, 1500));
for (const way of ['fetch', 'keepalive', 'beacon']) {
  const { count, cookie } = arrived.get(way) ?? { count: 0, cookie: false };
  console.log(`${way.padEnd(10)} 送到 ${count}/${TURNS}，${cookie ? '带着' : '没有带'} Cookie`);
}
await browser.close();
server.close();
server.closeAllConnections();
