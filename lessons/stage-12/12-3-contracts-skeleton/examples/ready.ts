// 进程起来了，不等于能接请求。node examples/ready.ts
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

// 先借一个空闲端口，再让出来，留给下面的服务用
const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const { port } = probe.address() as AddressInfo;
probe.close();
await once(probe, 'close');

// region service
// 一个启动较慢的服务：300 毫秒后开始监听，再过 300 毫秒才加载完数据
let loaded = false;
const service = createServer((_request, response) => {
  response.writeHead(loaded ? 200 : 503).end(JSON.stringify({ ok: loaded }));
});
setTimeout(() => service.listen(port, '127.0.0.1'), 300);
setTimeout(() => (loaded = true), 600);
// endregion service

// region wait
let last = '';
for (let ready = false; !ready; await delay(50)) {
  const state = await fetch(`http://127.0.0.1:${port}/healthz`).then(
    async (response) => `${response.status} ${await response.text()}`,
    () => '连不上',
  );
  if (state !== last) console.log(state);
  last = state;
  ready = state.startsWith('200');
}
console.log('就绪，可以启动依赖它的服务了');
// endregion wait
service.close();
