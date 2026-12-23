// 第 6 步：慢客户端。积压超过上限时暂停给它发、也不再读它发来的消息，落后得太多就发 resync_required，
// 迟迟写不出去就以 4008 断开，发得太频繁以 4029 断开，不影响别人
//
// 慢客户端是真的停止读取（ws 的 pause()：不再从套接字读数据）。它读不动之后，数据先填满操作系统的套接字缓冲区，
// 之后才堆在网关进程里（bufferedAmount）。本机 macOS 实测，客户端一开始就不读时内核吸收约 0.6 MB；
// Linux 会按吞吐自动调大缓冲区，最多几 MB。所以积压上限设 1 MiB、任务缓存 64 个事件（每个 64 KB，共 4 MB），
// 放出 256 个（16 MB）：内核吸收得再多，慢客户端也一定会落后到缓存以外。
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, test } from 'vitest';
import {
  Client,
  expectContiguous,
  fail,
  Failure,
  short,
  type ServerMessage,
} from '../src/harness/client.ts';
import { startGateway, type Gateway } from '../src/harness/gateway.ts';
import { startUpstream, type FakeAgent, type FakeRun } from '../src/harness/upstream.ts';
import { metric, waitMetric } from '../src/harness/metrics.ts';

const CHUNK = 'x'.repeat(64 * 1024);
const DELTAS = 256;

interface Scenario {
  agent: FakeAgent;
  gateway: Gateway;
  run: FakeRun;
  fast: Client;
  slow: Client;
  /** 放完之后任务的最后序号 */
  last: number;
}

/** 两个客户端订阅同一个任务；slow 订阅后立即停止读取；放出 16 MB 的事件，等 fast 全部收到 */
async function slowScenario(env: Record<string, string>, autoStop: boolean): Promise<Scenario> {
  const agent = await startUpstream({ autoClose: autoStop });
  const gateway = await startGateway({
    upstreamUrl: agent.url,
    autoStop,
    env: {
      MAX_BUFFERED_BYTES: String(1024 * 1024),
      RUN_BUFFER_SIZE: '64',
      UPSTREAM_IDLE_MS: '0',
      ...env,
    },
  });
  const run = agent.createRun('你好');
  const fast = await Client.connect(gateway);
  const slow = await Client.connect(gateway);
  await fast.subscribe('f', `run:${run.id}`);
  await slow.subscribe('s', `run:${run.id}`);
  slow.ws.pause();
  run.start();
  // 读得快的那个和假 Agent 服务在同一个测试进程里：机器很忙时测试进程自己也读不过来。
  // 每放 8 个就等快的追到只差 16 个以内，它就一直是「读得快的」；慢的那个不受这个等待影响
  for (let index = 1; index <= DELTAS; index += 1) {
    run.delta(CHUNK);
    if (index % 8 === 0) await keepUp(fast, run.events.length - 16);
  }
  const last = run.events.length;
  // 慢客户端停着的时候，快的那个要能收完：处理慢客户端不能拖住同一任务的其他订阅
  await keepUp(fast, last);
  return { agent, gateway, run, fast, slow, last };
}

/** 等读得快的订阅收到 seq；等不到多半是网关为慢客户端停下了整个转发 */
async function keepUp(fast: Client, seq: number): Promise<void> {
  try {
    await fast.waitSeq('f', seq, 30_000);
  } catch (error) {
    if (!(error instanceof Failure) || !error.message.startsWith('等了')) throw error;
    fail(
      '一个客户端停止读取后，同一任务读得快的订阅也收不到新事件了：不要为一个订阅停下整个转发',
      `读得快的订阅收到序号 ${seq}`,
      `30 秒内只收到 ${fast.eventsOf('f').at(-1)?.seq ?? 0}`,
    );
  }
}

const FLOOD = 400;

/**
 * 一个客户端停止读取，再发 24 MB 格式不对的消息。编号会原样带在 error 里，回复和发来的一样大，
 * 很快就超过积压上限和两个方向的套接字缓冲区。不限频率，只检查积压
 */
async function floodScenario(env: Record<string, string>) {
  const gateway = await startGateway({
    upstreamUrl: 'http://127.0.0.1:1',
    env: {
      MAX_BUFFERED_BYTES: String(256 * 1024),
      MAX_MESSAGES_PER_SECOND: '1000000',
      ...env,
    },
  });
  const client = await Client.connect(gateway);
  client.ws.pause();
  const message = JSON.stringify({ type: 'publish', id: 'x'.repeat(60 * 1024) });
  for (let index = 0; index < FLOOD; index += 1) client.send(message);
  return { gateway, client };
}

function endOf(client: Client, id: string): ServerMessage | undefined {
  return client
    .of(id)
    .find((message) => message.type === 'resync_required' || message.type === 'unsubscribed');
}

/** 慢客户端恢复读取，读完积压，等到它的订阅结束 */
async function resumeUntilResync(scenario: Scenario): Promise<ServerMessage> {
  const { slow, last } = scenario;
  slow.ws.resume();
  const end = await slow.until(
    () => {
      const found = endOf(slow, 's');
      if (found !== undefined) return found;
      // 最后一个事件都收到了，不会再有事件被挤出缓存，resync_required 不可能再来：直接失败，不用等满
      if (slow.eventsOf('s').at(-1)?.seq === last) {
        fail(
          '积压超过 MAX_BUFFERED_BYTES 后要暂停给慢客户端发事件：落后超过 RUN_BUFFER_SIZE 个事件时发 resync_required',
          '停止读取的客户端收到 resync_required',
          `没有暂停：${last} 个事件（16 MB）全排进了这条连接，它恢复读取后全部收到了`,
        );
      }
      return undefined;
    },
    '停止读取的客户端落后超过 RUN_BUFFER_SIZE 个事件后，它的订阅收到 resync_required',
    15_000,
  );
  if (end.type !== 'resync_required') {
    fail(
      '要的事件已经被挤出缓存时发 resync_required，让客户端按序号重新订阅',
      'resync_required',
      short(end),
    );
  }
  await scenario.slow.roundTrip();
  return end;
}

describe('第 6 步 慢客户端', () => {
  test('停止读取的客户端落后超过缓存：收到 resync_required，之前的事件连续，last_seq 是最后发出的序号，之后没有这个订阅的事件；读得快的订阅者照常收到全部事件', async () => {
    const scenario = await slowScenario({ SLOW_CLIENT_TIMEOUT_MS: '60000' }, true);
    const { slow, fast, last } = scenario;
    const resync = await resumeUntilResync(scenario);
    const events = slow.eventsOf('s');
    const delivered = events.at(-1)?.seq ?? 0;
    expectContiguous(events, 1, delivered, '慢客户端 ');
    if (resync['last_seq'] !== delivered) {
      fail(
        'resync_required 的 last_seq 是这个订阅最后发出的序号',
        String(delivered),
        short(resync),
      );
    }
    if (delivered >= last) {
      fail(
        '积压超过 MAX_BUFFERED_BYTES 后要暂停给慢客户端发事件，不能把 16 MB 全排进去',
        `少于 ${last} 个事件`,
        `${delivered} 个`,
      );
    }
    const after = slow.of('s').slice(slow.of('s').indexOf(resync) + 1);
    if (after.length > 0)
      fail('resync_required 之后这个订阅就结束了', '没有更多消息', short(after[0]));
    expectContiguous(fast.eventsOf('f'), 1, last, '读得快的订阅者 ');
    if (endOf(fast, 'f') !== undefined) {
      fail('读得快的订阅者不能被要求重新订阅', '没有 resync_required', short(endOf(fast, 'f')));
    }
  });

  test('按 resync_required 的 last_seq 重新订阅：补发也受积压上限约束，补齐之后的事件、接上实时事件，不会再被要求重新订阅', async () => {
    const scenario = await slowScenario({ SLOW_CLIENT_TIMEOUT_MS: '60000' }, true);
    const { slow, run, last } = scenario;
    const resync = await resumeUntilResync(scenario);
    const from = Number(resync['last_seq']);
    await slow.subscribe('s2', `run:${run.id}`, from);
    await slow.waitSeq('s2', last, 15_000);
    run.delta('好');
    expectContiguous(await slow.waitSeq('s2', last + 1), from + 1, last + 1, '重新订阅的 ');
  });

  test('积压超过上限后 SLOW_CLIENT_TIMEOUT_MS 内一直写不出去：以关闭码 4008 断开', async () => {
    const { gateway, slow } = await slowScenario(
      { SLOW_CLIENT_TIMEOUT_MS: '300', CLOSE_TIMEOUT_MS: '30000' },
      true,
    );
    // 积压在 slowScenario 放事件时就超过了上限，到这里早已过了 300 毫秒；再等 3 秒（10 倍）
    await waitMetric(
      gateway,
      'gateway_slow_consumer_closes_total',
      1,
      '慢客户端积压超过上限 300 毫秒后应当被关闭（指标计数）',
      3000,
    );
    // 关闭帧排在积压的数据后面：客户端恢复读取，读完积压的数据才看得到它
    slow.ws.resume();
    const closed = await Promise.race([slow.closed, sleep(20_000).then(() => null)]);
    if (closed === null)
      fail('慢客户端读完积压的数据后应当收到关闭帧', '关闭码 4008', '20 秒后连接还开着');
    if (closed.code !== 4008)
      fail('慢客户端用规格约定的关闭码 4008 断开', '4008', String(closed.code));
  });

  test('完全不读的客户端：关闭握手过了 CLOSE_TIMEOUT_MS 还没完成，网关直接断开它', async () => {
    const { gateway } = await slowScenario(
      { SLOW_CLIENT_TIMEOUT_MS: '300', CLOSE_TIMEOUT_MS: '500' },
      true,
    );
    // 先确认 4008 关闭已经发出：没有它，关闭握手根本不会开始，下面等多久都没用
    await waitMetric(
      gateway,
      'gateway_slow_consumer_closes_total',
      1,
      '慢客户端积压超过上限 300 毫秒后应当先以 4008 关闭（本步「以关闭码 4008 断开」那条要求），这一条才检查得了',
      3000,
    );
    // 慢客户端始终不读：它永远回不了关闭帧，网关不能一直等
    await waitMetric(
      gateway,
      'gateway_connections',
      1,
      '一直不读的连接在关闭握手超时（CLOSE_TIMEOUT_MS=500）后应当被断开，只剩读得快的那条',
      5000,
    );
    const subscriptions = await metric(gateway, 'gateway_subscriptions');
    if (subscriptions !== 1)
      fail('被断开的连接的订阅也要清理', 'gateway_subscriptions 1', String(subscriptions));
  });

  test('控制消息也计入积压：客户端只发不读，积压超过 MAX_BUFFERED_BYTES 后网关停止读取它发来的消息；它恢复读取后，每条消息都有回复', async () => {
    const { gateway, client } = await floodScenario({
      SLOW_CLIENT_TIMEOUT_MS: '60000',
      HEARTBEAT_MS: '800',
    });
    // 一直在读的网关几十毫秒就能收完；停止读取的，数据堆在客户端这一侧。等 2 个多心跳间隔，顺便检查心跳没有误判
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      if (client.ws.bufferedAmount === 0)
        fail(
          '客户端不读回复时，网关要停止读取它的消息：不然发多少就积压多少，内存用光后所有人一起断开',
          '客户端发出的数据有一部分一直发不出去',
          `${FLOOD} 条消息（24 MB）全被网关收下了`,
        );
      await sleep(20);
    }
    client.ws.resume();
    await client.until(
      () => (client.messages.length >= FLOOD ? true : undefined),
      `恢复读取后收到 ${FLOOD} 条回复`,
      20_000,
    );
    await client.roundTrip();
    const other = await Client.connect(gateway);
    await other.roundTrip();
  });

  test('控制消息的积压在 SLOW_CLIENT_TIMEOUT_MS 内写不出去：同样以 4008 关闭，CLOSE_TIMEOUT_MS 后断开；其他连接不受影响', async () => {
    const { gateway } = await floodScenario({
      SLOW_CLIENT_TIMEOUT_MS: '300',
      CLOSE_TIMEOUT_MS: '500',
    });
    const other = await Client.connect(gateway);
    await waitMetric(
      gateway,
      'gateway_slow_consumer_closes_total',
      1,
      '只发不读的客户端，回复的积压超过上限 300 毫秒后应当被关闭（指标计数）',
      5000,
    );
    await waitMetric(gateway, 'gateway_connections', 1, '只发不读的连接应当被断开', 5000);
    await other.roundTrip();
  });

  test('消息太频繁：一秒内超过 MAX_MESSAGES_PER_SECOND 条就以关闭码 4029 断开，ping 帧也算；没超过的照常服务', async () => {
    const gateway = await startGateway({
      upstreamUrl: 'http://127.0.0.1:1',
      env: { MAX_MESSAGES_PER_SECOND: '20' },
    });
    const polite = await Client.connect(gateway);
    for (let index = 0; index < 15; index += 1) polite.send({ type: 'ping' });
    await polite.roundTrip();
    for (const [label, send] of [
      ['消息', (client: Client) => client.send({ type: 'ping' })],
      ['ping 帧', (client: Client) => client.ws.ping()],
    ] as const) {
      const noisy = await Client.connect(gateway);
      // 一次发 2000 条：处理得再慢，也不会有补上来的额度够用
      for (let index = 0; index < 2000; index += 1) send(noisy);
      const closed = await Promise.race([noisy.closed, sleep(5000).then(() => null)]);
      if (closed === null)
        fail(`MAX_MESSAGES_PER_SECOND=20，一次发 2000 条${label}`, '关闭码 4029', '连接还开着');
      if (closed.code !== 4029)
        fail(`${label}太频繁时的关闭码`, '4029', `${closed.code}（${closed.reason}）`);
    }
    await polite.roundTrip();
  });
});
