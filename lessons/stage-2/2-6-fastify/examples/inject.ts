// inject() 不开端口就能测，它测流式响应能测到哪一步。
// 在课程目录下运行：node examples/inject.ts
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import Fastify from 'fastify';

const t0 = Date.now();
const log = (text: string) =>
  console.log(`   ${String(Date.now() - t0).padStart(4)} 毫秒  ${text}`);
let cancelled = false;

const app = Fastify();
app.get('/stream', (_request, reply) => {
  const controller = new AbortController();
  reply.raw.on('close', () => {
    if (!reply.raw.writableFinished) {
      cancelled = true;
      controller.abort();
    }
  });
  async function* events() {
    for (let i = 1; i <= 5; i += 1) {
      await sleep(200, undefined, { signal: controller.signal });
      yield `data: 第 ${i} 片\n\n`;
    }
  }
  return reply.header('content-type', 'text/event-stream').send(Readable.from(events()));
});

// region inject
console.log('① 普通的 inject：等整个响应结束才返回');
const whole = await app.inject('/stream');
log(`返回了，body = ${JSON.stringify(whole.body)}`);

console.log('② payloadAsStream：拿到响应头就返回，正文逐片读；signal 取消相当于客户端断开');
const controller = new AbortController();
const response = await app.inject({
  url: '/stream',
  payloadAsStream: true,
  signal: controller.signal,
});
log(`返回了，状态码 ${response.statusCode}`);
const body = response.stream();
body.on('data', (chunk: Buffer) => log(`收到 ${JSON.stringify(chunk.toString())}`));
body.on('error', () => {});
await sleep(250);
log('取消 signal');
controller.abort();
await sleep(50);
log(`服务端看到客户端断开了吗：${cancelled}`);
// endregion inject
