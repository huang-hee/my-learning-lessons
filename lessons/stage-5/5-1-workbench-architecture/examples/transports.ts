/** 同一次运行（40 个事件，每 50 毫秒一个），用轮询和 SSE 各读一遍；再看连接数用完会怎样 */
import { Agent, createServer, get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

// region server
const TOTAL = 40;
let startedAt = 0;
let requests = 0;
/** 第 n 个事件在开始后 n × 50 毫秒产生 */
const produced = () => Math.min(TOTAL, Math.floor((performance.now() - startedAt) / 50));

const server = createServer((request, response) => {
  requests++;
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === '/health') return void response.end('ok');
  if (url.pathname === '/poll') return void response.end(String(produced()));
  // SSE：响应一直不结束，产生一个写一个
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  let sent = 0;
  const timer = setInterval(() => {
    while (sent < produced()) response.write(`id: ${++sent}\ndata: {}\n\n`);
    if (sent === TOTAL) response.end();
  }, 5);
  response.on('close', () => clearInterval(timer));
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
// endregion server

// region read
/** 每看到一个新事件，记下它比产生时间晚了多少 */
const delays: number[] = [];
function seen(upTo: number): void {
  const now = performance.now() - startedAt;
  while (delays.length < upTo) delays.push(now - (delays.length + 1) * 50);
}

async function poll(everyMs: number): Promise<void> {
  while (delays.length < TOTAL) {
    seen(Number(await (await fetch(`${base}/poll`)).text()));
    if (delays.length < TOTAL) await sleep(everyMs);
  }
}

async function stream(): Promise<void> {
  const { body } = await fetch(`${base}/events`);
  for await (const chunk of body!.pipeThrough(new TextDecoderStream())) {
    seen(Number(/id: (\d+)(?![\s\S]*id: )/.exec(chunk)?.[1] ?? 0));
  }
}
// endregion read

// region compare
async function measure(name: string, read: () => Promise<void>): Promise<void> {
  delays.length = 0;
  requests = 0;
  startedAt = performance.now();
  await read();
  const average = delays.reduce((sum, delay) => sum + delay, 0) / TOTAL;
  console.log(`${name}：${requests} 个请求，事件平均晚到 ${Math.round(average)} 毫秒`);
}
await measure('每 1000 毫秒轮询', () => poll(1000));
await measure('每 100 毫秒轮询', () => poll(100));
await measure('SSE', stream);
// endregion compare

// region limit
/** 用 maxSockets 模仿浏览器 HTTP/1.1 的规矩：同一个地址最多 6 条连接 */
startedAt = performance.now();
const browser = new Agent({ keepAlive: true, maxSockets: 6 });
const pages = Array.from({ length: 6 }, () =>
  get(`${base}/events`, { agent: browser }, (response) => response.resume()),
);
await sleep(100);
const asked = performance.now();
const waiting = new Promise<void>((resolve) => {
  get(`${base}/health`, { agent: browser }, (response) => {
    response.resume().on('end', resolve);
  });
});
console.log(
  `6 个标签页各开一条事件流，正在排队的普通请求：${Object.values(browser.requests).flat().length} 个`,
);
await sleep(300);
pages[0]!.destroy(); // 关掉一个标签页
await waiting;
console.log(
  `关掉一个标签页后才返回，等了 ${Math.round((performance.now() - asked) / 100) * 100} 毫秒`,
);
// endregion limit
for (const page of pages) page.destroy();
browser.destroy();
server.close();
