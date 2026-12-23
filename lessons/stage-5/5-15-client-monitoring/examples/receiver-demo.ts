// 同一个接收端，真的走 HTTP：故障、重发、重复、同批里有一条不合格，各会怎样。
//   node examples/receiver-demo.ts
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createReceiver } from '../dev/receiver.ts';
import type { Report } from '../solution/src/diagnostics/report.ts';

const receiver = createReceiver();
const server = createServer((request, response) => receiver(request, response, () => {}));
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const post = async (path: string, body: unknown) => {
  const response = await fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
  return `${response.status} ${await response.text()}`;
};
const report = (id: string, visitId: string, count: number, release = '2.4.0'): Report => ({
  id,
  at: Date.now(),
  kind: 'error',
  name: 'TypeError',
  count,
  rate: 1,
  release,
  route: '/runs/:runId',
  visitId,
  source: 'render',
  error: {
    type: 'TypeError',
    frames: ['/assets/index-B1xK9vQ2.js:1:20344'],
    fingerprint: '1f0c9a2e',
  },
});

const first = report('e1', 'visit-a', 1);
await post('/__monitor/status', true);
console.log('接收端故障：    ', await post('/__monitor/events', [first]));
await post('/__monitor/status', false);
console.log('恢复后重发：    ', await post('/__monitor/events', [first]));
console.log('同一批又来一次：', await post('/__monitor/events', [first]));
const extra = { ...report('e2', 'visit-a', 1), question: '张伟住两晚' };
const others = [report('e3', 'visit-a', 49), report('e4', 'visit-b', 1, '2.4.1')];
console.log('一条多带字段：  ', await post('/__monitor/events', [extra, ...others]));
const status = (await (await fetch(`${base}/__monitor/status`)).json()) as { issues: unknown[] };
console.log('按指纹合并后：', status.issues);
server.close();
