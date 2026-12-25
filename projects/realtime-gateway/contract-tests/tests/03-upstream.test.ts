// 第 3 步：对接 Agent 服务。同一任务的订阅共用一条上游连接，没人订阅时断开；经网关发起任务并通知会话
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, test } from 'vitest';
import {
  Client,
  expectContiguous,
  fail,
  http,
  notYet,
  short,
  WAIT_MS,
} from '../src/harness/client.ts';
import { KEY_A, KEY_B, startGateway } from '../src/harness/gateway.ts';
import {
  eventRequests,
  startOwnedUpstream,
  startUpstream,
  type FakeAgent,
} from '../src/harness/upstream.ts';

/**
 * 幂等重放以后，还没看到重复的通知时，再等这么久、确认连接还通，才下结论。
 * 「以后不会再来」没有信号可以等，只能等一段时间：重复的那条可能排在定时器或队列里，比第三个任务的通知还晚。
 * 通知平时只比响应晚几毫秒，1.5 秒给拖了一会儿才发的写法和慢的机器留足余量，又不会让这条用例太慢。
 * 比这更晚才到的重复通知仍然判不出
 */
const LATE_DUPLICATE_MS = 1500;

/** 等上游的事件流连接数变成 count（断开要经过网络，不是立刻的） */
async function waitConnections(
  agent: FakeAgent,
  count: number,
  explain: string,
  timeoutMs = WAIT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (agent.openConnections() !== count) {
    if (Date.now() > deadline)
      fail(
        explain,
        `上游的事件流连接数为 ${count}`,
        `${timeoutMs / 1000} 秒后是 ${agent.openConnections()}`,
      );
    await new Promise((resolveLater) => setTimeout(resolveLater, 20));
  }
}

function postRun(gateway: { url: string }, body: unknown, headers: Record<string, string> = {}) {
  return http(gateway as never, 'POST', '/v1/runs', {
    headers: { authorization: `Bearer ${KEY_A}`, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('第 3 步 对接 Agent 服务', () => {
  test('同一任务的多个订阅（同一条连接上两个、另一条连接上一个）只连一次上游，每个订阅都收到完整的事件', async () => {
    const agent = await startUpstream();
    const gateway = await startGateway({ upstreamUrl: agent.url });
    const run = agent.createRun('你好');
    const alice = await Client.connect(gateway);
    const bob = await Client.connect(gateway);
    // 不等回复连着发：第二、三个订阅到达时，第一个的上游连接可能还在建立
    alice.send({ type: 'subscribe', id: 'a1', topic: `run:${run.id}` });
    alice.send({ type: 'subscribe', id: 'a2', topic: `run:${run.id}` });
    bob.send({ type: 'subscribe', id: 'b1', topic: `run:${run.id}` });
    for (const [client, id] of [
      [alice, 'a1'],
      [alice, 'a2'],
      [bob, 'b1'],
    ] as const) {
      await client.until(() => {
        const reply = client
          .of(id)
          .find((message) => message.type === 'subscribed' || message.type === 'error');
        if (reply?.type === 'error') {
          const text = typeof reply['message'] === 'string' ? reply['message'] : '';
          fail(
            notYet(text) ?? `订阅 ${id} 收到了 error`,
            `订阅 ${id} 收到 subscribed`,
            short(reply),
          );
        }
        return reply;
      }, `订阅 ${id} 收到 subscribed`);
    }
    run.start();
    run.delta('你');
    run.delta('好');
    for (const [client, id] of [
      [alice, 'a1'],
      [alice, 'a2'],
      [bob, 'b1'],
    ] as const) {
      expectContiguous(await client.waitSeq(id, 3), 1, 3, `订阅 ${id} `);
    }
    const requests = eventRequests(agent, run.id).length;
    if (requests !== 1)
      fail(
        '同一个密钥订阅同一个任务，网关只应当连一次上游',
        '上游的事件流被请求 1 次',
        `${requests} 次`,
      );
  });

  test('最后一个订阅结束后，上游连接在 UPSTREAM_IDLE_MS 之后断开', async () => {
    const agent = await startUpstream();
    const gateway = await startGateway({
      upstreamUrl: agent.url,
      env: { UPSTREAM_IDLE_MS: '200' },
    });
    const run = agent.createRun('你好');
    const client = await Client.connect(gateway);
    await client.subscribe('a', `run:${run.id}`);
    await client.subscribe('b', `run:${run.id}`);
    await waitConnections(agent, 1, '订阅之后网关应当连着上游');
    client.send({ type: 'unsubscribe', id: 'a' });
    client.send({ type: 'unsubscribe', id: 'b' });
    await client.waitEnd('b');
    await waitConnections(
      agent,
      0,
      '两个订阅都退订后，过了 UPSTREAM_IDLE_MS（200 毫秒）应当断开上游连接',
    );
  });

  test('保留期内又有订阅：继续用原来的上游连接，事件不缺', async () => {
    const agent = await startUpstream();
    // 保留 5 秒（默认值），下面的重新订阅一定落在保留期内
    const gateway = await startGateway({ upstreamUrl: agent.url });
    const run = agent.createRun('你好');
    const client = await Client.connect(gateway);
    await client.subscribe('a', `run:${run.id}`);
    run.start();
    run.delta('你');
    await client.waitSeq('a', 2);
    client.send({ type: 'unsubscribe', id: 'a' });
    await client.waitEnd('a');
    await client.subscribe('b', `run:${run.id}`, 2);
    run.delta('好');
    expectContiguous(await client.waitSeq('b', 3), 3, 3, '重新订阅的 b ');
    const requests = eventRequests(agent, run.id).length;
    if (requests !== 1)
      fail(
        '保留期内重新订阅，应当接着用原来的上游连接',
        '上游的事件流被请求 1 次',
        `${requests} 次`,
      );
  });

  test('后来的订阅从网关缓存补发，不再请求上游', async () => {
    const agent = await startUpstream();
    const gateway = await startGateway({ upstreamUrl: agent.url });
    const run = agent.createRun('你好');
    const early = await Client.connect(gateway);
    await early.subscribe('s', `run:${run.id}`);
    run.start();
    for (const text of ['一', '二', '三', '四']) run.delta(text);
    await early.waitSeq('s', 5);
    const late = await Client.connect(gateway);
    await late.subscribe('s', `run:${run.id}`);
    expectContiguous(await late.waitSeq('s', 5), 1, 5, '后来的订阅（last_seq 0）补发的部分');
    run.delta('好');
    expectContiguous(await late.waitSeq('s', 6), 1, 6, '后来的订阅 ');
    const requests = eventRequests(agent, run.id).length;
    if (requests !== 1)
      fail('缓存里有的事件不用再向上游要', '上游的事件流只被请求 1 次', `${requests} 次`);
  });

  test('正在断开时又来了订阅（UPSTREAM_IDLE_MS 为 0，最后一个退订和新的订阅连着到达）：新订阅照样收到之后的事件', async () => {
    const agent = await startUpstream();
    const gateway = await startGateway({ upstreamUrl: agent.url, env: { UPSTREAM_IDLE_MS: '0' } });
    const run = agent.createRun('你好');
    const client = await Client.connect(gateway);
    await client.subscribe('a', `run:${run.id}`);
    await client.subscribe('a2', `run:${run.id}`);
    if (eventRequests(agent, run.id).length !== 1) {
      fail(
        '前提：同一任务的两个订阅共用一条上游连接（本步第一条要求）',
        '上游的事件流被请求 1 次',
        `${eventRequests(agent, run.id).length} 次`,
      );
    }
    run.start();
    await client.waitSeq('a', 1);
    client.send({ type: 'unsubscribe', id: 'a2' });
    await client.waitEnd('a2');
    // 两条消息连着发：网关处理退订时决定断开上游，紧接着就要处理同一任务的新订阅
    client.send({ type: 'unsubscribe', id: 'a' });
    client.send({ type: 'subscribe', id: 'b', topic: `run:${run.id}`, last_seq: 1 });
    await client.until(
      () => client.of('b').find((message) => message.type === 'subscribed'),
      '新订阅 b 收到 subscribed',
    );
    run.delta('你');
    run.delta('好');
    const events = await client.waitSeq('b', 3);
    expectContiguous(events, 2, 3, '新订阅 b ');
    await waitConnections(agent, 1, '旧的上游连接断开后，只剩新订阅用的那一条');
  });

  test('共用上游连接按密钥区分：同一密钥的两条连接共用一条，别的密钥另连、用自己的密钥，没有权限就收到 not_found', async () => {
    const agent = await startUpstream();
    const owned = await startOwnedUpstream(agent);
    const gateway = await startGateway({ upstreamUrl: owned.url });
    const run = agent.createRun('你好');
    const owner = await Client.connect(gateway, { key: KEY_A });
    const ownerAgain = await Client.connect(gateway, { key: KEY_A });
    const stranger = await Client.connect(gateway, { key: KEY_B });
    await owner.subscribe('mine', `run:${run.id}`);
    await ownerAgain.subscribe('mine', `run:${run.id}`);
    run.start();
    await owner.waitSeq('mine', 1);
    const reply = await stranger.subscribeExpectingError('theirs', `run:${run.id}`);
    if (reply.type !== 'error' || reply['code'] !== 'not_found') {
      fail(
        '别的密钥订阅这个任务时，网关要用那个密钥去问上游，上游说没有（404）就回 not_found',
        'error not_found',
        short(reply),
      );
    }
    const keys = owned.seen
      .filter((item) => item.path.startsWith(`/v1/runs/${run.id}/events`))
      .map((item) => item.key);
    if (keys.filter((key) => key === KEY_A).length !== 1 || !keys.includes(KEY_B)) {
      fail(
        '每个订阅都要用自己连接的密钥访问上游',
        `${KEY_A} 的两条连接共用一次请求，${KEY_B} 另请求一次`,
        keys.join('、') || '（没有请求）',
      );
    }
    run.delta('好');
    expectContiguous(await owner.waitSeq('mine', 2), 1, 2, '有权限的订阅 ');
  });

  test('经网关发起任务：原样返回上游的状态码和响应体（201 新建、200 幂等重放、400 参数不对）', async () => {
    const agent = await startUpstream();
    const gateway = await startGateway({ upstreamUrl: agent.url });
    const created = await postRun(gateway, { input: '你好' }, { 'idempotency-key': 'k1' });
    if (created.status !== 201)
      fail('发起任务应当转发给上游并返回 201', '201', `${created.status}：${short(created.body)}`);
    const run = (created.body as { run: { id: string } }).run;
    if (agent.runs.at(-1)?.id !== run.id)
      fail('响应体要原样来自上游', `上游新建的任务 ${agent.runs.at(-1)?.id}`, short(created.body));
    const replay = await postRun(gateway, { input: '你好' }, { 'idempotency-key': 'k1' });
    if (replay.status !== 200 || (replay.body as { run?: { id?: string } }).run?.id !== run.id) {
      fail(
        'Idempotency-Key 请求头要转发给上游：同一个键重放返回 200 和原来的任务',
        `200，任务 ${run.id}`,
        `${replay.status}：${short(replay.body)}`,
      );
    }
    const invalid = await postRun(gateway, { input: 42 });
    const code = (invalid.body as { error?: { code?: string } }).error?.code;
    if (invalid.status !== 400 || code !== 'invalid_request') {
      fail(
        '上游返回的错误也原样返回',
        '400 invalid_request',
        `${invalid.status}：${short(invalid.body)}`,
      );
    }
    const anonymous = await http(gateway, 'POST', '/v1/runs', { body: '{"input":"你好"}' });
    if (anonymous.status !== 401)
      fail(
        '没带密钥时网关自己返回 401，不转发',
        '401',
        `${anonymous.status}：${short(anonymous.body)}`,
      );
  });

  test('经网关发起任务后，订阅这个会话的客户端收到 run.created，seq 是它在会话里的序号；幂等重放不再通知', async () => {
    const agent = await startUpstream();
    const gateway = await startGateway({ upstreamUrl: agent.url });
    const first = await postRun(gateway, { input: '第一个' });
    const sessionId = (first.body as { run: { session_id: string } }).run.session_id;
    const client = await Client.connect(gateway);
    await client.subscribe('s', `session:${sessionId}`);
    await client.waitSeq('s', 1);
    const finish = async () => {
      const run = await agent.nextRun();
      run.start();
      run.complete('好');
    };
    await finish();
    const second = await postRun(
      gateway,
      { input: '第二个', session_id: sessionId },
      { 'idempotency-key': 'k2' },
    );
    if (second.status !== 201)
      fail('在同一会话里发起第二个任务', '201', `${second.status}：${short(second.body)}`);
    const events = await client.waitSeq('s', 2);
    const secondId = (second.body as { run: { id: string } }).run.id;
    if (
      events[1]?.event !== 'run.created' ||
      events[1].data['run_id'] !== secondId ||
      events[1].data['input'] !== '第二个'
    ) {
      fail(
        '会话里第二个任务的通知',
        `seq 2 的 run.created，run_id 为 ${secondId}，input 为「第二个」`,
        short(events[1]),
      );
    }
    await finish();
    const replay = await postRun(
      gateway,
      { input: '第二个', session_id: sessionId },
      { 'idempotency-key': 'k2' },
    );
    if (replay.status !== 200)
      fail(
        '用同一个 Idempotency-Key 重放第二个任务',
        '200',
        `${replay.status}：${short(replay.body)}`,
      );
    const third = await postRun(gateway, { input: '第三个', session_id: sessionId });
    if (third.status !== 201)
      fail('在同一会话里发起第三个任务', '201', `${third.status}：${short(third.body)}`);
    // 等第三个任务的通知，不能只等序号 3：重复的那条可能正好占了序号 3。
    // 重复的通知通常比第三条先到；网关先回响应、再读会话消息发通知，所以也可能晚一点：
    // 紧跟在第三条后面的，再往返一次就收到了；更晚的要多等一会儿，见 LATE_DUPLICATE_MS
    const thirdId = (third.body as { run: { id: string } }).run.id;
    const notified = (runId: string) =>
      client.eventsOf('s').filter((event) => event.data['run_id'] === runId).length;
    await client.waitEvents(
      's',
      () => notified(secondId) > 1 || notified(thirdId) > 0,
      `订阅 s 收到会话里第三个任务 ${thirdId} 的 run.created`,
    );
    await client.roundTrip();
    if (notified(secondId) <= 1) {
      await sleep(LATE_DUPLICATE_MS);
      // 连接还通，才说明是真的没有重复的通知：等的时候网关退出、连接断开，也会收不到
      await client.roundTrip();
    }
    const after = client.eventsOf('s');
    if (notified(secondId) > 1)
      fail(
        '幂等重放（200）不应当再通知一次',
        '第一个、第二个、第三个任务各通知一次',
        after.map(({ seq, data }) => `序号 ${seq}「${String(data['input'])}」`).join('，'),
      );
    expectContiguous(after, 1, 3, '会话订阅 ');
  });
});
