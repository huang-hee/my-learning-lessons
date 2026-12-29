import { randomBytes } from 'node:crypto';
import { startServer } from './http.ts';
import { createReceiver } from './index.ts';
import { replay } from './replay.ts';
import { signedHeaders } from './sign.ts';
import { openStore } from './store.ts';
import { processNext, startWorker } from './worker.ts';

const source = 'policy-hub';
const oldKey = randomBytes(32);
const newKey = randomBytes(32);
const secrets = [oldKey];
let clock = Date.now();
const now = () => clock;
const db = openStore(':memory:');

let gate: Promise<void> | undefined; // 有值时，查答复要等它
let broken = false;
const work = {
  db,
  now,
  async findAffected() {
    await gate;
    if (broken) throw new Error('答复库连不上');
    return ['answer-1', 'answer-2'];
  },
};

// 后台处理由 startWorker 启动；轮询关掉，什么时候处理由每一幕决定
const worker = startWorker(work, 2 ** 31 - 1);
let running: Promise<void> | undefined;
const receiver = createReceiver({
  db,
  source,
  secrets,
  now,
  wake: () => (running = worker.wake()),
});
const server = await startServer({ receivers: { [source]: receiver } });

const eventBody = (id: string, version: number) =>
  Buffer.from(
    `{ "id": "${id}", "type": "policy.published", "library": "travel", "policyId": "expense-policy", "version": ${version}, "label": "差旅制度" }\n`,
  );

async function post(
  body: Buffer,
  headers: Record<string, string> = signedHeaders(body, oldKey, now()),
) {
  const response = await fetch(`${server.origin}/webhooks/${source}`, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(2000),
  }).catch(() => undefined);
  if (!response) return '发送方等了 2 秒，超时';
  const { outcome } = (await response.json()) as { outcome: string };
  return `${response.status} ${outcome}`;
}
const status = (id: string) =>
  String(db.prepare('select status from inbox where event_id = ?').get(id)?.['status'] ?? '没有');
const tasks = () => db.prepare('select version from review_tasks').all().length;

try {
  console.log('① 原始字节和签名');
  const body = eventBody('evt-1', 3);
  const headers = signedHeaders(body, oldKey, now());
  console.log(
    `只删空白 → ${await post(Buffer.from(JSON.stringify(JSON.parse(String(body)))), headers)}`,
  );
  console.log(`原文 → ${await post(body, headers)}`);
  await running;

  console.log('② 时间窗口和重复投递');
  console.log(`原包窗口内再到 → ${await post(body, headers)}`);
  clock += 301_000;
  console.log(`原包超过窗口 → ${await post(body, headers)}`);
  console.log(`同一事件重新签名 → ${await post(body)}`);
  console.log(`核对任务 ${tasks()} 条`);

  console.log('③ 轮换密钥');
  const rotated = eventBody('evt-2', 4);
  const byNewKey = () => signedHeaders(rotated, newKey, now());
  console.log(`对方先用了新密钥 → ${await post(rotated, byNewKey())}`);
  secrets.unshift(newKey);
  console.log(`两把都接受之后 → ${await post(rotated, byNewKey())}`);
  await running;

  console.log('④ 处理很慢时，应答不等它');
  const release = Promise.withResolvers<void>();
  gate = release.promise;
  console.log(`应答 → ${await post(eventBody('evt-3', 5))}，此时 ${status('evt-3')}`);
  release.resolve();
  await running;
  gate = undefined;
  console.log(`放行之后 → ${status('evt-3')}，核对任务 ${tasks()} 条`);

  console.log('⑤ 答复库坏了');
  broken = true;
  await post(eventBody('evt-4', 6));
  await running;
  const outcomes = [status('evt-4')];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    clock += 40_000;
    outcomes.push(await processNext(work));
  }
  console.log(`四次都失败 → ${outcomes.join('、')}`);
  broken = false;
  console.log(`修好后人工重放 → ${replay(db, source, 'evt-4', now())}，${await processNext(work)}`);

  console.log('⑥ 旧版本晚到');
  await post(eventBody('evt-late', 2));
  await running;
  console.log(`第 2 版 → ${status('evt-late')}，核对任务仍是 ${tasks()} 条`);
} finally {
  await server.close();
  await worker.stop();
  db.close();
}
