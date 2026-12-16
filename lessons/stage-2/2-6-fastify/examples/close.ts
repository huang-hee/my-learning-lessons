// app.close() 遇到正在进行的流：默认会怎样，加上 preClose 钩子又怎样。
// 在课程目录下运行：node examples/close.ts          不加钩子
//                 node examples/close.ts --hook   加上 preClose 钩子
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import Fastify from 'fastify';

const t0 = Date.now();
const log = (text: string) => console.log(`${String(Date.now() - t0).padStart(5)} 毫秒  ${text}`);
const app = Fastify();
const active = new Map<AbortController, Promise<void>>();

app.get('/stream', (_request, reply) => {
  const controller = new AbortController();
  active.set(controller, new Promise((resolve) => reply.raw.on('close', () => resolve())));
  async function* events() {
    try {
      while (true) {
        await sleep(100, undefined, { signal: controller.signal });
        yield 'data: 还在生成\n\n';
      }
    } catch {
      yield 'event: error\ndata: {"error":{"code":"service_unavailable"}}\n\n';
    }
  }
  return reply.header('content-type', 'text/event-stream').send(Readable.from(events()));
});

// region pre-close
if (process.argv.includes('--hook')) {
  app.addHook('preClose', async () => {
    log(`preClose：结束 ${active.size} 条流，等它们的连接关掉`);
    const closing = [...active.values()];
    for (const controller of active.keys()) controller.abort();
    await Promise.all(closing);
  });
}
// endregion pre-close

await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
request({ host: '127.0.0.1', port, path: '/stream' }, (res) => {
  let last = '';
  res.on('data', (chunk: Buffer) => (last = chunk.toString()));
  res.on('end', () => log(`客户端：流结束，最后一段 ${JSON.stringify(last)}`));
}).end();
await sleep(250);
log('调用 app.close()');
const giveUp = setTimeout(() => {
  log('3 秒了，app.close() 还没返回');
  process.exit(0);
}, 3000);
await app.close();
clearTimeout(giveUp);
log('app.close() 返回');
