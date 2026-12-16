// 判题用：在单独的进程里启动学习者的服务，开一条流后调用 close()，
// 报告 close 有没有返回、模型有没有结束，然后不主动退出，看进程能不能自己结束。
// 第二个参数选场景：
//   stuck：流永远不结束，调用 close(200)，到时间要强制断开
//   ends：调用 close(60000) 后流自己结束，close() 返回后进程要马上能退出
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type * as ServerModule from '../../solution/src/server.ts';

const target = process.argv[2] ?? '';
const mode = process.argv[3] === 'ends' ? 'ends' : 'stuck';
const { createChatServer } = (await import(
  join(target, 'src', 'server.ts')
)) as typeof ServerModule;

const state = { closed: false, finished: false };
let closeCalled: () => void = () => {};
const closeCalledPromise = new Promise<void>((resolve) => (closeCalled = resolve));
const chat = createChatServer({
  async *model(_messages, signal) {
    try {
      yield '开始';
      if (mode === 'ends') {
        await closeCalledPromise;
        yield '结束';
        return;
      }
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    } finally {
      state.finished = true;
    }
  },
});
let reported = false;
function report() {
  if (reported) return;
  reported = true;
  console.log(JSON.stringify(state));
}
process.on('exit', report);
console.error = () => {};

chat.server.listen(0, '127.0.0.1', () => {
  const { port } = chat.server.address() as AddressInfo;
  const req = request(
    { host: '127.0.0.1', port, path: '/api/chat', method: 'POST', agent: false },
    (res) => {
      res.on('error', () => {});
      res.resume();
      res.once('data', () => {
        const giveUp = setTimeout(() => process.exit(3), 3000);
        void chat.close(mode === 'ends' ? 60_000 : 200).then(() => {
          state.closed = true;
          clearTimeout(giveUp);
          // 留一点时间让模型收尾；unref 不让这个定时器拖住进程
          setTimeout(report, 50).unref();
        });
        closeCalled();
      });
    },
  );
  req.on('error', () => {});
  req.end(JSON.stringify({ messages: [{ role: 'user', content: '你好' }] }));
});
