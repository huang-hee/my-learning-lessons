import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createReceiver } from '../dev/receiver.ts';
import { COLLECT, STATUS, type ReceiverStatus } from '../solution/src/events.ts';

const receiver = createReceiver();
const server = createServer((req, res) => receiver(req, res, () => res.writeHead(404).end()));
await new Promise<void>((resolve, reject) => {
  server.once('error', reject).listen(0, '127.0.0.1', resolve);
});
const address = server.address();
if (!address || typeof address === 'string') throw new Error('没有回环地址');
const base = `http://127.0.0.1:${address.port}`;

// #region demo-http
const post = (path: string, data: unknown) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });

try {
  const report = { id: randomUUID(), kind: 'action', name: 'citation_opened' };
  await post(STATUS, true);
  const failed = await post(COLLECT, [report]);
  console.log('故障开关启用后：', failed.status);

  await post(STATUS, false);
  const retried = await post(COLLECT, [report]);
  const duplicate = await post(COLLECT, [report]);
  console.log('恢复后重试、重复递送：', retried.status, duplicate.status);

  const unsafe = await post(COLLECT, [{ ...report, excerpt: '样例引用正文' }]);
  console.log('携带额外字段的事件：', unsafe.status);
  const state = (await (await fetch(base + STATUS)).json()) as ReceiverStatus;
  console.log('上报请求 / 失败开关拒绝 / 接收：', state.requests, state.rejected, state.accepted);
} finally {
  server.close();
}
// #endregion demo-http
