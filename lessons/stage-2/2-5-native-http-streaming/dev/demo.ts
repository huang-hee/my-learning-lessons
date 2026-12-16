// pnpm lesson demo 2.5 的示例：分四幕看流式服务的行为。--mine 时运行学习者自己的代码。
import { request } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { ChatModel } from '../solution/src/model.ts';
import type * as ServerModule from '../solution/src/server.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const { createChatServer } = (await import(
  join(target, 'src', 'server.ts')
)) as typeof ServerModule;
const BODY = JSON.stringify({ messages: [{ role: 'user', content: '你好' }] });
console.error = () => {}; // 服务端的错误日志不混进示例输出

/** 每 interval 毫秒给出一片，记下给了几片、有没有被取消 */
function pacedModel(pieces: readonly string[], interval: number) {
  const log = { given: 0, cancelled: false, done: false };
  const model: ChatModel = async function* (_messages, signal) {
    try {
      for (const piece of pieces) {
        await sleep(interval, undefined, { signal });
        log.given += 1;
        yield piece;
      }
    } finally {
      log.cancelled = signal.aborted;
      log.done = true;
    }
  };
  return { model, log };
}

async function start(model: ChatModel, options: Partial<ServerModule.ChatServerOptions> = {}) {
  const chat = createChatServer({ model, ...options });
  await new Promise<void>((resolve) => chat.server.listen(0, '127.0.0.1', resolve));
  return { chat, port: (chat.server.address() as AddressInfo).port };
}

/** 发请求，把收到的每一段原文连同时间打印出来 */
function post(port: number, t0: number) {
  const req = request(
    { host: '127.0.0.1', port, path: '/api/chat', method: 'POST', agent: false },
    (res) => {
      console.log(
        `   第 ${Date.now() - t0} 毫秒：状态码 ${res.statusCode}，${res.headers['content-type']}`,
      );
      res.on('data', (chunk: Buffer) => {
        // 一条事件占一行显示：事件之间是空行，事件里的几行用两个空格隔开
        for (const block of chunk
          .toString()
          .split('\n\n')
          .filter((b) => b.trim() !== '')) {
          console.log(
            `   第 ${Date.now() - t0} 毫秒：${block.replaceAll('\n', '  ').slice(0, 70)}`,
          );
        }
      });
      res.on('error', () => {});
    },
  );
  req.on('error', () => {});
  req.end(BODY);
  return req;
}

console.log('第一幕：模型每 200 毫秒给出一片，客户端什么时候收到');
{
  const { model } = pacedModel(['你好，', '我是', '演示模型。'], 200);
  const { chat, port } = await start(model);
  const t0 = Date.now();
  const req = post(port, t0);
  await new Promise((resolve) => req.on('close', resolve));
  await chat.close(1000);
}

console.log('\n第二幕：模型每 100 毫秒给出一片，第 250 毫秒客户端断开，模型还在不在生成');
{
  const { model, log } = pacedModel(['一', '二', '三', '四', '五', '六', '七', '八'], 100);
  const { chat, port } = await start(model);
  const t0 = Date.now();
  const req = post(port, t0);
  await sleep(250);
  console.log(`   第 ${Date.now() - t0} 毫秒：客户端断开`);
  req.destroy();
  await sleep(1000);
  console.log(
    log.cancelled
      ? `   模型被取消了，一共只生成了 ${log.given} 片`
      : `   1 秒后模型已经生成了 ${log.given} 片（共 8 片），客户端早就不在了，还在花钱`,
  );
  await chat.close(100);
}

console.log('\n第三幕：客户端连上后一个字节都不读，服务端向模型要了多少');
{
  const piece = 'x'.repeat(32 * 1024);
  let pulled = 0;
  const model: ChatModel = async function* (_messages, signal) {
    while (pulled < 1024 && !signal.aborted) {
      await Promise.resolve();
      pulled += 1;
      yield piece;
    }
  };
  const { chat, port } = await start(model);
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => {});
  socket.write(
    `POST /api/chat HTTP/1.1\r\nHost: x\r\nContent-Length: ${Buffer.byteLength(BODY)}\r\n\r\n${BODY}`,
  );
  socket.pause();
  await sleep(1000);
  console.log(`   1 秒后：要了 ${pulled} 片（每片 32 KB，约 ${(pulled / 32).toFixed(1)} MB）`);
  console.log(
    `   ${pulled >= 1024 ? '模型被要空了：发不出去的数据全堆在服务端进程的内存里' : '套接字缓冲区满了以后，服务端停下来等客户端读，不再向模型要'}`,
  );
  socket.destroy();
  await chat.close(100);
}

console.log('\n第四幕：流进行到一半时调用 close()');
{
  const { model } = pacedModel(['一', '二', '三', '四', '五'], 200);
  const { chat, port } = await start(model);
  const t0 = Date.now();
  const req = post(port, t0);
  await sleep(300);
  console.log(`   第 ${Date.now() - t0} 毫秒：调用 close(3000)`);
  const closing = chat
    .close(3000)
    .then(() => console.log(`   第 ${Date.now() - t0} 毫秒：close() 返回`));
  const probe = connect(port, '127.0.0.1');
  probe.on('connect', () => {
    console.log('   新连接：连上了');
    probe.destroy();
  });
  probe.on('error', (error: NodeJS.ErrnoException) => console.log(`   新连接：${error.code}`));
  await Promise.all([closing, new Promise((resolve) => req.on('close', resolve))]);
}
