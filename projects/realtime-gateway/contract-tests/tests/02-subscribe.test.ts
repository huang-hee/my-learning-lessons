// 第 2 步：订阅与退订。订阅任务时转发上游的事件，订阅会话时补发已有任务并报告在线人数
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, test } from 'vitest';
import {
  Client,
  expectContiguous,
  fail,
  short,
  type ServerMessage,
} from '../src/harness/client.ts';
import { KEY_A, KEY_B, startGateway, type Gateway } from '../src/harness/gateway.ts';
import {
  closedUrl,
  startOwnedUpstream,
  startStubUpstream,
  startUpstream,
  type FakeAgent,
} from '../src/harness/upstream.ts';

let agent: FakeAgent;
let gateway: Gateway;
beforeAll(async () => {
  agent = await startUpstream({ autoClose: false });
  gateway = await startGateway({ upstreamUrl: agent.url, autoStop: false });
});
afterAll(async () => {
  await gateway?.stop();
  await agent?.close();
});

function expectFields(
  message: ServerMessage,
  expected: Record<string, unknown>,
  explain: string,
): void {
  for (const [name, value] of Object.entries(expected)) {
    if (JSON.stringify(message[name]) !== JSON.stringify(value)) {
      fail(explain, JSON.stringify(expected), short(message));
    }
  }
}

describe('第 2 步 订阅与退订', () => {
  test('订阅任务：先回 subscribed（last_seq 为 0），再按序号转发上游的事件，seq、event、at、data 和上游一致', async () => {
    const run = agent.createRun('你好');
    const client = await Client.connect(gateway);
    const subscribed = await client.subscribe('s1', `run:${run.id}`);
    expectFields(
      subscribed,
      { topic: `run:${run.id}`, last_seq: 0 },
      'subscribed 要带上 topic 和起点 last_seq',
    );
    run.start();
    run.delta('你');
    run.delta('好');
    const events = await client.waitSeq('s1', 3);
    expectContiguous(events, 1, 3, '订阅 s1 ');
    run.events.forEach((upstream, index) => {
      const event = events[index]!;
      const same =
        event.seq === upstream.seq &&
        event.event === upstream.type &&
        event.at === upstream.at &&
        JSON.stringify(event.data) === JSON.stringify(upstream.data);
      if (!same) {
        fail(
          '事件的 seq、event、at、data 要原样取自上游事件的 seq、type、at、data',
          short(upstream),
          short(event),
        );
      }
    });
  });

  test('带 last_seq 订阅：subscribed 的 last_seq 等于它，只收到序号更大的事件，再接上实时事件', async () => {
    const run = agent.createRun('你好');
    run.start();
    for (const text of ['一', '二', '三', '四']) run.delta(text);
    const client = await Client.connect(gateway);
    const subscribed = await client.subscribe('s', `run:${run.id}`, 3);
    if (subscribed['last_seq'] !== 3)
      fail('subscribed 的 last_seq 是订阅时带的起点', '3', short(subscribed));
    run.delta('好');
    expectContiguous(await client.waitSeq('s', 6), 4, 6, '带 last_seq 3 的订阅 ');
  });

  test('任务结束：转发终态事件之后发 unsubscribed，reason 为 ended，last_seq 是终态事件的序号', async () => {
    const run = agent.createRun('你好');
    const client = await Client.connect(gateway);
    await client.subscribe('s1', `run:${run.id}`);
    run.start();
    run.delta('好');
    run.endMessage();
    run.complete();
    const end = await client.waitEnd('s1');
    expectContiguous(client.eventsOf('s1'), 1, 4, '订阅 s1 ');
    expectFields(
      end,
      { type: 'unsubscribed', reason: 'ended', last_seq: 4 },
      '终态事件之后，这个订阅应当以 ended 结束',
    );
    const last = client.of('s1').at(-1);
    if (last !== end)
      fail('unsubscribed 之后这个订阅不能再有消息', 'unsubscribed 是最后一条', short(last));
  });

  test('订阅失败时只回带编号的 error，没有 subscribed：任务或会话不存在（上游返回 404）回 not_found，上游连不上回 upstream_unavailable', async () => {
    const client = await Client.connect(gateway);
    for (const topic of ['run:run_missing', 'session:ses_missing']) {
      const reply = await client.subscribeExpectingError('m1', topic);
      expectFields(
        reply,
        { type: 'error', id: 'm1', code: 'not_found' },
        `订阅不存在的 ${topic} 应当回 error not_found`,
      );
    }
    const unreachable = await startGateway({ upstreamUrl: await closedUrl() });
    const other = await Client.connect(unreachable);
    for (const topic of ['run:run_1', 'session:ses_1']) {
      const reply = await other.subscribeExpectingError('x', topic);
      if (reply.type !== 'error' || reply['code'] !== 'upstream_unavailable') {
        fail(
          `上游连不上时订阅 ${topic} 应当回 upstream_unavailable`,
          'error upstream_unavailable',
          short(reply),
        );
      }
    }
  });

  test('别的密钥订阅同一个会话：收到 not_found，不计入 presence 的人数', async () => {
    const run = agent.createRun('问题');
    const owned = await startOwnedUpstream(agent);
    const shared = await startGateway({ upstreamUrl: owned.url });
    const owner = await Client.connect(shared, { key: KEY_A });
    const stranger = await Client.connect(shared, { key: KEY_B });
    const topic = `session:${run.sessionId}`;
    await owner.subscribe('a', topic);
    const presences = () => owner.of('a').filter((message) => message.type === 'presence');
    await owner.until(() => presences()[0], '订阅会话后收到 presence');
    const reply = await stranger.subscribeExpectingError('b', topic);
    expectFields(
      reply,
      { type: 'error', id: 'b', code: 'not_found' },
      '会话不属于这个密钥时回 not_found：不能因为别的密钥已经订阅着就跳过上游的检查',
    );
    await owner.roundTrip();
    const counts = presences().map((message) => message['count']);
    if (counts.some((count) => count !== 1))
      fail('没有权限的连接不计入在线人数', 'count 一直是 1', counts.join('、'));
  });

  test('上游的会话消息发到一半停住：UPSTREAM_TIMEOUT_MS 后订阅收到 upstream_unavailable', async () => {
    const stalled = await startGateway({
      upstreamUrl: await startStubUpstream((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' }).write('{"messages":[');
      }),
      env: { UPSTREAM_TIMEOUT_MS: '300' },
    });
    const client = await Client.connect(stalled);
    const reply = await client.subscribeExpectingError('s', 'session:ses_1');
    expectFields(
      reply,
      { type: 'error', id: 's', code: 'upstream_unavailable' },
      '普通请求的超时要管到读完响应体，不只是等到响应头',
    );
  });

  test('同一条连接上订阅编号重复：回 duplicate_subscription，原来的订阅照常收事件', async () => {
    const first = agent.createRun('甲');
    const second = agent.createRun('乙');
    const client = await Client.connect(gateway);
    await client.subscribe('dup', `run:${first.id}`);
    const reply = await client.subscribeExpectingError('dup', `run:${second.id}`);
    expectFields(
      reply,
      { type: 'error', id: 'dup', code: 'duplicate_subscription' },
      '编号已经在用时应当回 duplicate_subscription',
    );
    await client.subscribe('ctl', `run:${second.id}`);
    first.start();
    second.start();
    second.delta('乙');
    await client.waitSeq('dup', 1);
    await client.waitSeq('ctl', 2);
    await client.roundTrip();
    if (client.eventsOf('dup').length !== 1) {
      fail(
        '重复的订阅不能顶掉、也不能叠加到原来的订阅上',
        '编号 dup 只收到任务甲的 1 个事件',
        `${client.eventsOf('dup').length} 个`,
      );
    }
  });

  test('退订：回 unsubscribed（reason 为 client），之后不再收到这个订阅的事件，编号可以再用；还在建立中就退订的只回这一条；退订不存在的编号回 unknown_subscription', async () => {
    const run = agent.createRun('你好');
    const client = await Client.connect(gateway);
    await client.subscribe('a', `run:${run.id}`);
    await client.subscribe('b', `run:${run.id}`);
    run.start();
    await client.waitSeq('a', 1);
    client.send({ type: 'unsubscribe', id: 'a' });
    const end = await client.waitEnd('a');
    expectFields(
      end,
      { type: 'unsubscribed', reason: 'client', last_seq: 1 },
      '退订后应当回 unsubscribed，last_seq 是已发出的最后序号',
    );
    run.delta('好');
    // 同一条连接上的另一个订阅收到 2 号、再来回一次 ping，这之前该到的消息都到了
    await client.waitSeq('b', 2);
    await client.roundTrip();
    if (client.eventsOf('a').length !== 1) {
      fail(
        '退订之后不能再收到这个订阅的事件',
        '编号 a 只有退订前的 1 个事件',
        `${client.eventsOf('a').length} 个`,
      );
    }
    await client.subscribe('a', `run:${run.id}`, 2);
    const from = client.messages.length;
    client.send({ type: 'unsubscribe', id: 'nobody' });
    const reply = await client.until(
      () => client.messages.slice(from).find((message) => message.id === 'nobody'),
      '退订不存在的编号后收到回复',
    );
    expectFields(
      reply,
      { type: 'error', code: 'unknown_subscription' },
      '退订不存在的编号应当回 unknown_subscription',
    );
    // 还在建立中就退订：上游晚 200 毫秒才回应，subscribe 和 unsubscribe 连着发
    const pending = agent.createRun('慢');
    agent.respondNext('events', { delayMs: 200 });
    const before = client.messages.length;
    const ofPending = () => client.messages.slice(before).filter((message) => message.id === 'p');
    client.send({ type: 'subscribe', id: 'p', topic: `run:${pending.id}` });
    client.send({ type: 'unsubscribe', id: 'p' });
    await client.until(() => ofPending()[0], '建立中就退订后，编号 p 收到回复');
    // 等上游回应、网关处理完它：之后再订阅同一个任务，收到第一个事件时，前面那次回应早就处理过了
    await sleep(400);
    await client.subscribe('q', `run:${pending.id}`);
    pending.start();
    await client.waitSeq('q', 1);
    await client.roundTrip();
    const replies = ofPending();
    if (
      replies.length !== 1 ||
      replies[0]?.type !== 'unsubscribed' ||
      replies[0]['reason'] !== 'client'
    ) {
      fail(
        '还在建立中就被退订的订阅，只回一条 unsubscribed（client）；上游后来的回应不能再引出 subscribed 或 error',
        '编号 p 只有一条 unsubscribed，reason 为 client',
        replies.map((message) => short(message, 160)).join('，'),
      );
    }
  });

  test('一条连接上的订阅数到 MAX_SUBSCRIPTIONS 后再订阅，回 too_many_subscriptions；退订一个之后又能订阅', async () => {
    const limited = await startGateway({ upstreamUrl: agent.url, env: { MAX_SUBSCRIPTIONS: '3' } });
    const run = agent.createRun('你好');
    const client = await Client.connect(limited);
    for (const id of ['s1', 's2', 's3']) await client.subscribe(id, `run:${run.id}`);
    const reply = await client.subscribeExpectingError('s4', `run:${run.id}`);
    expectFields(
      reply,
      { type: 'error', id: 's4', code: 'too_many_subscriptions' },
      'MAX_SUBSCRIPTIONS=3 时第 4 个订阅应当被拒绝',
    );
    client.send({ type: 'unsubscribe', id: 's1' });
    await client.waitEnd('s1');
    await client.subscribe('s4', `run:${run.id}`);
  });

  test('订阅会话：回 subscribed，按序号补发会话里已有任务的 run.created，再发 presence（count 为 1）', async () => {
    const first = agent.createRun('第一个问题');
    const second = agent.createRun('第二个问题', first.sessionId);
    first.start();
    first.complete('好');
    const client = await Client.connect(gateway);
    await client.subscribe('s', `session:${first.sessionId}`);
    const presence = await client.until(
      () => client.of('s').find((message) => message.type === 'presence'),
      '订阅会话后收到 presence',
    );
    const events = client.eventsOf('s');
    expectContiguous(events, 1, 2, '订阅会话 ');
    const expected = [first, second].map((run) => ({ run_id: run.id, input: run.input }));
    const actual = events.map((event) => ({ ...event.data, event: event.event }));
    if (
      JSON.stringify(actual) !==
      JSON.stringify(expected.map((item) => ({ ...item, event: 'run.created' })))
    ) {
      fail(
        '会话里每个任务一个 run.created，按任务的先后编号，data 是 { run_id, input }',
        short(expected),
        short(actual),
      );
    }
    const order = client.of('s').map((message) => message.type);
    if (order.indexOf('presence') < order.lastIndexOf('event')) {
      fail('presence 在补发的事件之后发', 'subscribed、event…、presence', order.join('、'));
    }
    expectFields(presence, { count: 1 }, '只有这一条连接订阅时 count 为 1');
  });

  test('presence：订阅同一会话的连接数变化时，每个订阅都收到新的 count', async () => {
    const run = agent.createRun('问题');
    const topic = `session:${run.sessionId}`;
    const alice = await Client.connect(gateway);
    const bob = await Client.connect(gateway);
    await alice.subscribe('a', topic);
    await alice.until(
      () => alice.of('a').find((message) => message.type === 'presence'),
      'alice 收到 presence',
    );
    await bob.subscribe('b', topic);
    const counts = (client: Client, id: string) =>
      client
        .of(id)
        .filter((message) => message.type === 'presence')
        .map((message) => message['count']);
    await alice.until(
      () => (counts(alice, 'a').at(-1) === 2 ? true : undefined),
      '第二条连接订阅后，alice 收到 count 为 2 的 presence',
    );
    await bob.until(
      () => (counts(bob, 'b').at(-1) === 2 ? true : undefined),
      'bob 订阅后收到 count 为 2 的 presence',
    );
    bob.send({ type: 'unsubscribe', id: 'b' });
    await bob.waitEnd('b');
    await alice.until(
      () => (counts(alice, 'a').at(-1) === 1 ? true : undefined),
      'bob 退订后，alice 收到 count 为 1 的 presence',
    );
  });
});
