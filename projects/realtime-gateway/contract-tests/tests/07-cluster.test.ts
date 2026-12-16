// 第 7 步：多实例。票据存进 Redis，会话通知和在线人数经 Redis 发布订阅在实例之间转发，丢了回上游补
import { setTimeout as sleep } from 'node:timers/promises';
import { SERVICE_HOOK_TIMEOUT_MS, startRedis, type RedisService } from '@mll/lesson-kit/services';
import { afterAll, beforeAll, describe, test } from 'vitest';
import {
  Client,
  fail,
  getTicket,
  handshake,
  http,
  short,
  type EventMessage,
} from '../src/harness/client.ts';
import { KEY_A, startGateway, type Gateway } from '../src/harness/gateway.ts';
import { waitMetric } from '../src/harness/metrics.ts';
import { randomPrefix, startRedisProxy } from '../src/harness/redis.ts';
import { startUpstream, type FakeAgent } from '../src/harness/upstream.ts';

let redis: RedisService;
let agent: FakeAgent;
beforeAll(async () => {
  redis = await startRedis();
  agent = await startUpstream({ autoClose: false });
}, SERVICE_HOOK_TIMEOUT_MS);
afterAll(async () => {
  await agent?.close();
  await redis?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

/** 一组共用 Redis 和前缀的网关 */
function cluster(prefix = randomPrefix(), redisUrl = redis.url, env: Record<string, string> = {}) {
  return startGateway({
    upstreamUrl: agent.url,
    env: { REDIS_URL: redisUrl, REDIS_PREFIX: prefix, ...env },
  });
}

async function postRun(
  gateway: Gateway,
  input: string,
  sessionId?: string,
): Promise<{ id: string; session_id: string }> {
  const result = await http(gateway, 'POST', '/v1/runs', {
    headers: { authorization: `Bearer ${KEY_A}`, 'content-type': 'application/json' },
    body: JSON.stringify(sessionId === undefined ? { input } : { input, session_id: sessionId }),
  });
  if (result.status !== 201)
    fail('经网关发起任务', '201', `${result.status}：${short(result.body)}`);
  return (result.body as { run: { id: string; session_id: string } }).run;
}

/** 让会话里最新的任务结束，才能在同一会话发起下一个 */
function finishLatest(): void {
  const run = agent.runs.at(-1)!;
  run.start();
  run.complete('好');
}

function expectRunCreated(
  events: EventMessage[],
  seq: number,
  runId: string,
  explain: string,
): void {
  const event = events.find((item) => item.seq === seq);
  if (event?.event !== 'run.created' || event.data['run_id'] !== runId) {
    fail(explain, `seq ${seq} 的 run.created，run_id 为 ${runId}`, short(event ?? events.at(-1)));
  }
}

function presenceOf(client: Client, id: string): unknown {
  return client
    .of(id)
    .filter((message) => message.type === 'presence')
    .at(-1)?.['count'];
}

describe('第 7 步 多实例', () => {
  test('在一个实例换的票据能在另一个实例握手，并且只能用一次', async () => {
    const prefix = randomPrefix();
    const [one, two] = await Promise.all([cluster(prefix), cluster(prefix)]);
    const ticket = await getTicket(one);
    const first = await handshake(two, `?ticket=${ticket}`);
    if (!first.ok)
      fail(
        '票据要存进 Redis，任何实例都能用',
        '在另一个实例握手成功',
        `${first.status}：${short(first.body)}`,
      );
    first.ws.terminate();
    const again = await handshake(one, `?ticket=${ticket}`);
    if (again.ok) {
      again.ws.terminate();
      fail('票据在哪个实例用掉都算用掉了', '回到换票据的实例再用，返回 401', '握手成功了');
    }
    if (again.status !== 401)
      fail('用过的票据返回 401 invalid_ticket', '401', `${again.status}：${short(again.body)}`);
  });

  test('经实例 A 发起任务，连在实例 B、订阅同一会话的客户端收到 run.created', async () => {
    const prefix = randomPrefix();
    const [a, b] = await Promise.all([cluster(prefix), cluster(prefix)]);
    const first = await postRun(a, '第一个');
    const client = await Client.connect(b);
    await client.subscribe('s', `session:${first.session_id}`);
    await client.waitSeq('s', 1);
    finishLatest();
    const second = await postRun(a, '第二个', first.session_id);
    expectRunCreated(
      await client.waitSeq('s', 2),
      2,
      second.id,
      '实例 A 发起的任务要经 Redis 通知到实例 B 上的订阅',
    );
  });

  test('presence 合计同一组实例上的订阅连接；REDIS_PREFIX 不同的另一组网关互不干扰', async () => {
    const prefix = randomPrefix();
    const [a, b, other] = await Promise.all([
      cluster(prefix),
      cluster(prefix),
      cluster(randomPrefix()),
    ]);
    const run = agent.createRun('你好');
    const topic = `session:${run.sessionId}`;
    const onOther = await Client.connect(other);
    await onOther.subscribe('s', topic);
    const onA = await Client.connect(a);
    const onB = await Client.connect(b);
    await onA.subscribe('s', topic);
    await onB.subscribe('s', topic);
    await onA.until(
      () => (presenceOf(onA, 's') === 2 ? true : undefined),
      '实例 A、B 各有一条连接订阅，A 上的订阅收到 count 为 2',
    );
    await onB.until(
      () => (presenceOf(onB, 's') === 2 ? true : undefined),
      '实例 B 上的订阅也收到 count 为 2',
    );
    await onOther.roundTrip();
    if (presenceOf(onOther, 's') !== 1) {
      fail(
        '前缀不同的网关用的是不同的频道，不能把那一组的人数算进来',
        'count 一直是 1',
        `最后收到 count ${String(presenceOf(onOther, 's'))}`,
      );
    }
    onB.ws.close();
    await onA.until(
      () => (presenceOf(onA, 's') === 1 ? true : undefined),
      '实例 B 上的连接关闭后，A 上的订阅收到 count 为 1',
    );
  });

  test('实例被强制结束后，它的人数在 PRESENCE_TTL_MS 之后从其他实例的合计里消失', async () => {
    const prefix = randomPrefix();
    const env = { PRESENCE_TTL_MS: '600' };
    const [a, b] = await Promise.all([
      cluster(prefix, redis.url, env),
      cluster(prefix, redis.url, env),
    ]);
    const run = agent.createRun('你好');
    const onA = await Client.connect(a);
    const onB = await Client.connect(b);
    await onA.subscribe('s', `session:${run.sessionId}`);
    await onB.subscribe('s', `session:${run.sessionId}`);
    await onA.until(
      () => (presenceOf(onA, 's') === 2 ? true : undefined),
      '两个实例各一条连接，count 为 2',
    );
    // 强制结束实例 B 的进程：它来不及告诉别人自己的人数归零
    b.signal('SIGKILL');
    await b.exited;
    await onA.until(
      () => (presenceOf(onA, 's') === 1 ? true : undefined),
      '实例 B 不再报告后，过了 PRESENCE_TTL_MS（600 毫秒），A 上的订阅收到 count 为 1',
      10_000,
    );
  });

  test('实例 B 与 Redis 断线期间漏掉的通知，重连后按序号从上游补齐', async () => {
    const prefix = randomPrefix();
    const proxy = await startRedisProxy(redis.url);
    try {
      const a = await cluster(prefix);
      const b = await cluster(prefix, proxy.url);
      const first = await postRun(a, '第一个');
      const client = await Client.connect(b);
      await client.subscribe('s', `session:${first.session_id}`);
      await client.waitSeq('s', 1);
      finishLatest();
      proxy.cut();
      await waitMetric(b, 'gateway_redis_connected', 0, '和 Redis 的连接断了，指标应当是 0');
      const second = await postRun(a, '第二个', first.session_id);
      // 实例 A 发布时 B 不在线，这条通知 B 收不到
      await sleep(100);
      proxy.restore();
      expectRunCreated(
        await client.waitSeq('s', 2, 15_000),
        2,
        second.id,
        '发布订阅至多投递一次：和 Redis 重新连上后，要回上游读会话消息，补发断线期间漏掉的任务',
      );
    } finally {
      await proxy.close();
    }
  });

  test('没有配置 REDIS_URL 时单实例照常工作：票据、经网关发起任务的通知、presence', async () => {
    const single = await startGateway({ upstreamUrl: agent.url });
    const first = await postRun(single, '第一个');
    const client = await Client.connect(single);
    await client.subscribe('s', `session:${first.session_id}`);
    await client.until(
      () => (presenceOf(client, 's') === 1 ? true : undefined),
      '只有一条连接订阅，count 为 1',
    );
    finishLatest();
    const second = await postRun(single, '第二个', first.session_id);
    expectRunCreated(
      await client.waitSeq('s', 2),
      2,
      second.id,
      '单实例时，经网关发起的任务直接通知本实例的订阅',
    );
    await waitMetric(single, 'gateway_redis_connected', 0, '没配 REDIS_URL 时指标为 0');
  });

  test('Redis 断开时：已有的连接照常收任务事件和本实例发起的任务通知，换票据返回 503 service_unavailable', async () => {
    const proxy = await startRedisProxy(redis.url);
    try {
      const b = await cluster(randomPrefix(), proxy.url);
      const first = await postRun(b, '第一个');
      const client = await Client.connect(b);
      await client.subscribe('s', `session:${first.session_id}`);
      finishLatest();
      const run = agent.createRun('另一个任务');
      await client.subscribe('r', `run:${run.id}`);
      proxy.cut();
      await waitMetric(b, 'gateway_redis_connected', 0, '和 Redis 的连接断了，指标应当是 0');
      const ticket = await http(b, 'POST', '/v1/tickets', {
        headers: { authorization: `Bearer ${KEY_A}` },
      });
      const code = (ticket.body as { error?: { code?: string } }).error?.code;
      if (ticket.status !== 503 || code !== 'service_unavailable') {
        fail(
          '票据存不进 Redis 时，换票据要明确失败，不能卡住',
          '503 service_unavailable',
          `${ticket.status}：${short(ticket.body)}`,
        );
      }
      run.start();
      await client.waitSeq('r', 1);
      const second = await postRun(b, '第二个', first.session_id);
      expectRunCreated(
        await client.waitSeq('s', 2),
        2,
        second.id,
        'Redis 不可用时，本实例发起的任务照常通知本实例的订阅',
      );
    } finally {
      proxy.restore();
      await proxy.close();
    }
  });
});
