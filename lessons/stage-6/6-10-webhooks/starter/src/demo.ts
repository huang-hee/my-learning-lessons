import { createHmac, randomBytes } from 'node:crypto';
import { startServer } from './http.ts';
import { createReceiver, type Reply } from './index.ts';

const secret = randomBytes(32);
let now = Math.floor(Date.now() / 1000);
const effects: string[] = [];
const started = Promise.withResolvers<void>();
const secondDelivery = Promise.withResolvers<void>();
const release = Promise.withResolvers<void>();
let concurrencyRun = false;
let deliveries = 0;
let parallelCalls = 0;
let failureCalls = 0;
const receive = createReceiver({
  secret,
  now: () => now,
  async apply(event) {
    if (event.id === 'travel-parallel') {
      parallelCalls += 1;
      started.resolve();
      await release.promise;
    }
    if (event.id === 'travel-retry' && ++failureCalls === 1) {
      throw new Error('模拟写入前失败');
    }
    effects.push(event.id);
  },
});

const server = await startServer((rawBody, headers) => {
  const reply = receive(rawBody, headers);
  if (concurrencyRun && ++deliveries === 2) secondDelivery.resolve();
  return reply;
});

function payload(id: string) {
  return `{ "id": "${id}", "type": "policy.published", "library": "travel", "policyId": "expense-policy", "version": 3, "label": "差旅制度" }\n`;
}

// #region send
function signedHeaders(body: string, at: number) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'x-webhook-timestamp': String(at),
    'x-webhook-signature': createHmac('sha256', secret)
      .update(`${at}.`, 'ascii')
      .update(Buffer.from(body, 'utf8'))
      .digest('hex'),
  };
}

async function post(body: string, headers = signedHeaders(body, now)) {
  const response = await fetch(server.url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(5000),
  });
  const { outcome } = (await response.json()) as Pick<Reply, 'outcome'>;
  return { status: response.status, outcome };
}
// #endregion send

function show(reply: Awaited<ReturnType<typeof post>>) {
  return `${reply.status} ${reply.outcome}`;
}

function count(id: string) {
  return effects.filter((eventId) => eventId === id).length;
}

try {
  console.log('① 原始字节和签名');
  const original = payload('travel-original');
  const headers = signedHeaders(original, now);
  console.log(`原文 → ${show(await post(original, headers))}`);
  console.log(`只删空白 → ${show(await post(JSON.stringify(JSON.parse(original)), headers))}`);

  console.log('② 时间窗口和事件去重');
  console.log(`原包窗口内再到 → ${show(await post(original, headers))}`);
  now += 301;
  console.log(`原包超过窗口 → ${show(await post(original, headers))}`);
  console.log(`同一事件重新签名 → ${show(await post(original))}`);
  console.log(`核对任务新增 ${count('travel-original')} 条`);

  console.log('③ 两个请求同时在途');
  // #region overlap
  concurrencyRun = true;
  const parallel = payload('travel-parallel');
  const first = post(parallel);
  await Promise.race([started.promise, first]);
  const second = post(parallel);
  await Promise.race([secondDelivery.promise, second]);
  release.resolve();
  const parallelResults = await Promise.all([first, second]);
  concurrencyRun = false;
  // #endregion overlap
  console.log(`响应 → ${parallelResults.map(show).join(' / ')}`);
  console.log(`处理调用 ${parallelCalls} 次，任务新增 ${count('travel-parallel')} 条`);

  console.log('④ 写入之前暂时失败');
  const retry = payload('travel-retry');
  const failed = await post(retry);
  console.log(`第一次 → ${show(failed)}，任务 ${count('travel-retry')} 条`);
  if (failed.status === 503) {
    now += 1;
    console.log(`重试 → ${show(await post(retry))}，任务 ${count('travel-retry')} 条`);
  }
} finally {
  release.resolve();
  await server.close();
}
