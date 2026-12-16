// 用 Promise.race 做超时，和把 AbortSignal.timeout 交给 fetch，服务端看到的有什么不同。
// /hang 这个地址一直不响应。在课程目录 lessons/stage-1/1-2-async-concurrency-cancel 下运行：
// node examples/race-timeout.ts
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer, type ServerEvent } from '../dev/server.ts';

let sceneStart = performance.now();
const log = (text: string) =>
  console.log(`[${((performance.now() - sceneStart) / 1000).toFixed(2)}s] ${text}`);
let quiet = false; // 两幕之间清场时不打印
const onEvent = (event: ServerEvent) =>
  quiet ||
  log(
    `服务端：${event.kind === 'start' ? '收到' : event.kind === 'disconnect' ? '连接断开' : '响应'} ${event.path}，进行中 ${event.active} 个`,
  );
const server = await startServer({ onEvent });

// region race
console.log('① Promise.race：300 毫秒后不再等');
sceneStart = performance.now();
const timeout = new Promise<never>((_, reject) => {
  setTimeout(() => reject(new Error('超时')), 300);
});
try {
  await Promise.race([fetch(server.url('/hang?race')), timeout]);
} catch (error) {
  log(`调用方：${(error as Error).message}，继续往下走`);
}
await sleep(700);
log(`服务端：还在进行的请求 ${server.active()} 个`);
// endregion race

quiet = true;
await server.close(); // 断开上一幕留下的连接，下一幕重新开始
await sleep(50);
quiet = false;
const second = await startServer({ onEvent });

// region signal
console.log('② 把 AbortSignal.timeout(300) 交给 fetch');
sceneStart = performance.now();
try {
  await fetch(second.url('/hang?signal'), { signal: AbortSignal.timeout(300) });
} catch (error) {
  log(`调用方：${(error as Error).name}`);
}
await sleep(700);
log(`服务端：还在进行的请求 ${second.active()} 个`);
// endregion signal

// region body
console.log('③ 响应头已经到了，读响应体时超时');
sceneStart = performance.now();
const response = await fetch(second.url('/stall'), { signal: AbortSignal.timeout(300) });
log(`调用方：fetch 已经返回，状态码 ${response.status}`);
try {
  await response.text();
} catch (error) {
  log(`调用方：读响应体时抛出 ${(error as Error).name}`);
}
await sleep(100);
log(`服务端：还在进行的请求 ${second.active()} 个`);
// endregion body
await second.close();
