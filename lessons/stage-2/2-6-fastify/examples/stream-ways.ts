// 在 Fastify 里写流式响应的三种方式，各自跳过了什么。
// 在课程目录下运行：node examples/stream-ways.ts
import { Readable } from 'node:stream';
import Fastify from 'fastify';

const app = Fastify();
const seen: string[] = [];
// 根上的 onSend 钩子给每个响应加一个头，onResponse 记下响应结束
app.addHook('onSend', async (request, reply, payload) => {
  reply.header('x-hook', 'onSend ran');
  return payload;
});
app.addHook('onResponse', (request, _reply, done) => {
  seen.push(request.url);
  done();
});

async function* events() {
  await Promise.resolve();
  yield 'data: 一\n\n';
  yield 'data: 二\n\n';
}

// region ways
// ① 把流交给 reply.send：Fastify 负责写出、背压，连接断开时销毁这个流
app.get('/send', (_request, reply) =>
  reply.header('content-type', 'text/event-stream').send(Readable.from(events())),
);

// ② hijack：告诉 Fastify「这个响应我自己来」，之后直接写 reply.raw
app.get('/hijack', async (_request, reply) => {
  reply.hijack();
  reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
  for await (const chunk of events()) reply.raw.write(chunk);
  reply.raw.end();
});

// ③ 流里途中抛错，交给 reply.send
app.get('/throw', (_request, reply) => {
  async function* broken() {
    yield* events();
    throw new Error('模型服务中途断了');
  }
  return reply.header('content-type', 'text/event-stream').send(Readable.from(broken()));
});
// endregion ways

await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as { port: number };
for (const path of ['/send', '/hijack', '/throw']) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`);
  const body = await response
    .text()
    .catch(
      (error: Error) =>
        `读取中断：${error.cause instanceof Error ? error.cause.message : error.message}`,
    );
  console.log(
    `${path}：x-hook = ${response.headers.get('x-hook') ?? '（没有）'}，正文 ${JSON.stringify(body)}`,
  );
}
console.log('onResponse 记下的：', seen.join('、'));
await app.close();
