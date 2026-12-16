// 用实验判断 8 种操作各由谁执行：
// 同步返回的在主线程上执行；异步的，先单独做一次，再在 4 个长哈希占满线程池时做一次，
// 被明显拖慢的在线程池里排队，不受影响的由操作系统通知。
// 在课程目录 lessons/stage-2/2-1-node-runtime 下运行：node examples/who-runs.ts

import { createHash, pbkdf2 } from 'node:crypto';
import { lookup } from 'node:dns';
import { readFile, readFileSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { gzip } from 'node:zlib';

if (process.env['UV_THREADPOOL_SIZE'] !== undefined) {
  console.log('这个实验按默认的 4 个线程设计，请去掉 UV_THREADPOOL_SIZE 再运行');
  process.exit(1);
}

// region setup
// 一条已经建立好的本机 TCP 连接：服务端每收到一个字节就回一个字节
const server = createServer((socket) => socket.on('data', (data) => socket.write(data)));
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = (server.address() as { port: number }).port;
const client: Socket = createConnection(port, '127.0.0.1');
await new Promise((resolve) => client.once('connect', resolve));

const file = import.meta.filename;
const json = JSON.stringify(Array.from({ length: 200_000 }, (_, id) => ({ id, text: '你好' })));
const avatar = Buffer.alloc(50 * 1024 * 1024, 1); // 50 MB 的「头像」

const asyncOps: Record<string, (done: () => void) => void> = {
  readFile: (done) => readFile(file, done),
  pbkdf2: (done) => pbkdf2('密码', '盐', 1000, 32, 'sha256', done),
  dnsLookup: (done) => lookup('localhost', done),
  socketData: (done) => {
    client.once('data', () => done());
    client.write('x');
  },
  gzip: (done) => gzip(Buffer.from('你好'), done),
};
const syncOps: Record<string, () => unknown> = {
  readFileSync: () => readFileSync(file),
  createHash: () => createHash('sha256').update(avatar).digest('hex'),
  jsonParse: () => JSON.parse(json) as unknown,
};
// endregion setup

// region measure
/** 做一次异步操作，返回从发起到回调用了多少毫秒 */
function timeAsync(op: (done: () => void) => void): Promise<number> {
  const start = performance.now();
  return new Promise((resolve) => op(() => resolve(performance.now() - start)));
}

/** 4 个长哈希，正好占满默认的 4 个线程 */
function fillThreadPool(): Promise<unknown> {
  const slow = () => new Promise((resolve) => pbkdf2('长', '盐', 4_000_000, 32, 'sha256', resolve));
  return Promise.all([slow(), slow(), slow(), slow()]);
}

const ms = (value: number) => `${value.toFixed(1).padStart(6)} 毫秒`;
console.log('操作           单独做        线程池占满时    判断');
for (const [name, op] of Object.entries(asyncOps)) {
  await timeAsync(op); // 热身
  const alone = await timeAsync(op);
  const filling = fillThreadPool();
  const busy = await timeAsync(op);
  await filling;
  const runner = busy > alone + 50 ? 'threadpool' : 'os';
  console.log(`${name.padEnd(14)} ${ms(alone)}   ${ms(busy)}     ${runner}`);
}
for (const [name, op] of Object.entries(syncOps)) {
  const start = performance.now();
  op(); // 同步执行：这段时间里主线程什么别的都做不了
  console.log(`${name.padEnd(14)} 同步返回，主线程被占了 ${ms(performance.now() - start)}   main`);
}
// endregion measure

client.destroy();
server.close();
