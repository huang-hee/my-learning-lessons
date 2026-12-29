// 发送方只等 150 毫秒，处理要 400 毫秒：处理完再答，和落库就答
import { setTimeout as delay } from 'node:timers/promises';
import { startServer } from '../solution/src/http.ts';
import type { Receiver } from '../solution/src/index.ts';
import { accept } from '../solution/src/inbox.ts';
import { openStore } from '../solution/src/store.ts';

const PATIENCE_MS = 150;
const WORK_MS = 400;

async function trySend(name: string, receive: Receiver) {
  const server = await startServer({ receivers: { demo: receive } });
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const signal = AbortSignal.timeout(PATIENCE_MS);
    const url = `${server.origin}/webhooks/demo`;
    const response = await fetch(url, { method: 'POST', body: 'evt-1', signal }).catch(() => null);
    console.log(`${name}｜第 ${attempt} 次投递：${response?.status ?? '等不到应答，算失败'}`);
    if (response?.ok) break;
    await delay(50);
  }
  await delay(WORK_MS + 200);
  await server.close();
}

// #region compare
let created = 0;
await trySend('处理完再答', async () => {
  await delay(WORK_MS);
  created += 1;
  return { status: 200, outcome: 'accepted' };
});
console.log(`处理完再答｜核对任务 ${created} 条\n`);

const db = openStore(':memory:');
created = 0;
async function work() {
  await delay(WORK_MS);
  created += 1;
}
await trySend('落库就答', (rawBody) => {
  const delivery = { source: 'demo', eventId: String(rawBody), body: '' };
  const outcome = accept(db, delivery, Date.now());
  if (outcome === 'accepted') void work();
  return { status: 202, outcome };
});
console.log(`落库就答｜核对任务 ${created} 条`);
// #endregion compare
