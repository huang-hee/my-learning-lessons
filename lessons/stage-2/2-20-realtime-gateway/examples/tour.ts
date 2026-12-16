// node examples/tour.ts：按规格和网关走一遍：握手、订阅、共用上游、续传。
// 默认连参考实现；设 LESSON_TARGET=<目录> 可以换成自己的代码。
import WebSocket from 'ws';
import { connect, setup, show, sleep, ticket } from './support.ts';

const gw = await setup();

// region handshake
console.log('第一幕：握手。票据放在地址里，只能用一次；来源不在白名单里的直接拒绝');
async function tryHandshake(query: string, origin?: string): Promise<string> {
  const ws = new WebSocket(`${gw.wsUrl}${query}`, origin === undefined ? {} : { origin });
  return new Promise((resolve) => {
    ws.on('open', () => {
      ws.close();
      resolve('101 升级成功');
    });
    ws.on('unexpected-response', (_req, res) => {
      let body = '';
      res.on('data', (chunk: Buffer) => (body += chunk.toString()));
      res.on('end', () => resolve(`${res.statusCode} ${body}`));
    });
  });
}
const first = await ticket(gw);
console.log(
  `   来源 http://evil.example：${await tryHandshake(`?ticket=${first}`, 'http://evil.example')}`,
);
console.log(`   不带 Origin：${await tryHandshake(`?ticket=${first}`)}`);
console.log(`   同一张票据再用一次：${await tryHandshake(`?ticket=${first}`)}`);
// endregion handshake

// region subscribe
console.log('第二幕：订阅一个任务，事件原样转发，任务结束时订阅也结束');
const run = gw.agent.createRun('你好');
const ws = await connect(gw, (message) => show('', message));
ws.send(JSON.stringify({ type: 'subscribe', id: 'a', topic: `run:${run.id}` }));
ws.send(JSON.stringify({ type: 'subscribe', id: 'b', topic: 'run:run_nobody' }));
await sleep(200);
run.start();
run.delta('你好');
run.complete('你好');
await sleep(200);
// endregion subscribe

// region shared
console.log('第三幕：两条连接、三个订阅同一个任务，网关只连一次上游');
const shared = gw.agent.createRun('一起看');
const counts = new Map<string, number>();
const count = (message: Record<string, unknown>) => {
  if (message['type'] === 'event')
    counts.set(String(message['id']), (counts.get(String(message['id'])) ?? 0) + 1);
};
const left = await connect(gw, count);
const right = await connect(gw, count);
left.send(JSON.stringify({ type: 'subscribe', id: 'l1', topic: `run:${shared.id}` }));
left.send(JSON.stringify({ type: 'subscribe', id: 'l2', topic: `run:${shared.id}` }));
right.send(JSON.stringify({ type: 'subscribe', id: 'r1', topic: `run:${shared.id}` }));
await sleep(200);
shared.start();
for (let index = 0; index < 5; index += 1) shared.delta('字');
await sleep(200);
const requests = gw.agent.requests.filter(
  (item) => item.path === `/v1/runs/${shared.id}/events`,
).length;
console.log(`   每个订阅收到的事件数：${JSON.stringify(Object.fromEntries(counts))}`);
console.log(`   上游的事件流被请求了 ${requests} 次`);
// endregion shared

// region resume
console.log('第四幕：断线重连后带 last_seq 订阅，只补发后面的');
left.close();
const again = await connect(gw, (message) => show('', message));
again.send(JSON.stringify({ type: 'subscribe', id: 'l1', topic: `run:${shared.id}`, last_seq: 4 }));
await sleep(200);
// endregion resume

for (const socket of [ws, right, again]) socket.close();
await gw.close();
