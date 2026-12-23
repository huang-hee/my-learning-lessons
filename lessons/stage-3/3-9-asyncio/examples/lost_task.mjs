// 没人保存的 async 函数，在 Node 里会不会中途消失。
// 在课程目录 lessons/stage-3/3-9-asyncio 下运行，--expose-gc 让代码能手动触发垃圾回收：
//   node --expose-gc examples/lost_task.mjs
import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const recycled = new FinalizationRegistry((name) => console.log(`${name}：被回收了，没有执行完`));

async function readNotice(port) {
  const socket = net.connect(port, '127.0.0.1');
  const [data] = await once(socket, 'data');
  console.log(`等网络数据：收到 ${data}`);
}

async function waitForever() {
  const local = {};
  recycled.register(local, '等一个没人兑现的 Promise');
  await new Promise(() => {});
  console.log('不会执行到这里', local);
}

const server = net.createServer((socket) => setTimeout(() => socket.end('配置已更新'), 200));
server.listen(0, '127.0.0.1');
await once(server, 'listening');

readNotice(server.address().port); // 都没有保存返回值
waitForever();
await sleep(100);
globalThis.gc();
await sleep(300);
server.close();
