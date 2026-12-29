// 第 5 步：心跳与连接清理，指标和退出
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, test } from 'vitest';
import { Client, fail, getTicket, rawConnection, short } from '../src/harness/client.ts';
import { waitMetric } from '../src/harness/metrics.ts';
import { startGateway } from '../src/harness/gateway.ts';
import { startUpstream, type FakeAgent } from '../src/harness/upstream.ts';

/** 等上游的事件流连接数变成 count。断开要经过网络，本机几十毫秒；上限 2 秒 */
async function waitUpstream(agent: FakeAgent, count: number, explain: string): Promise<void> {
  const deadline = Date.now() + 2000;
  while (agent.openConnections() !== count) {
    if (Date.now() > deadline)
      fail(explain, `上游的事件流连接数为 ${count}`, `2 秒后是 ${agent.openConnections()}`);
    await sleep(20);
  }
}

describe('第 5 步 心跳与连接清理', () => {
  test('网关按 HEARTBEAT_MS 发 ping 帧：正常回应的客户端经过几个间隔仍然连着，不回应的在两个间隔左右被断开', async () => {
    // 客户端和用例在同一个进程里，这个进程停顿超过一个间隔就回不了 pong，会被网关正常断开：间隔不能太短
    const gateway = await startGateway({
      upstreamUrl: 'http://127.0.0.1:1',
      env: { HEARTBEAT_MS: '500' },
    });
    const silent = await Client.connect(gateway, { autoPong: false });
    // 最后才连：连上就开始等，前面收不到 ping，写死 1 秒的实现凑不够 4 个
    const healthy = await Client.connect(gateway);
    // 4 个间隔是 2 秒，等 3 秒。上限再放宽，不读 HEARTBEAT_MS、写死 1 秒的实现就也能通过
    await healthy.until(
      () => (healthy.pings >= 4 ? true : undefined),
      '收到至少 4 个 ping 帧（HEARTBEAT_MS=500）',
      3000,
    );
    await healthy.roundTrip();
    const closed = await Promise.race([silent.closed, sleep(3000).then(() => null)]);
    if (closed === null) {
      fail(
        '不回 pong 的连接应当被网关断开',
        '1 秒左右断开',
        `又等了 3 秒还连着，收到了 ${silent.pings} 个 ping`,
      );
    }
    if (healthy.closeInfo !== null)
      fail('正常回 pong 的连接不能被断开', '一直连着', `关闭码 ${healthy.closeInfo.code}`);
  });

  test('客户端断开后，它的订阅全部清理：上游连接释放，同一会话的其他人收到减少后的 presence', async () => {
    const agent = await startUpstream();
    const gateway = await startGateway({ upstreamUrl: agent.url, env: { UPSTREAM_IDLE_MS: '0' } });
    const run = agent.createRun('你好');
    const leaving = await Client.connect(gateway);
    const staying = await Client.connect(gateway);
    await leaving.subscribe('r', `run:${run.id}`);
    await leaving.subscribe('s', `session:${run.sessionId}`);
    await staying.subscribe('s', `session:${run.sessionId}`);
    const latest = () =>
      staying
        .of('s')
        .filter((message) => message.type === 'presence')
        .at(-1)?.['count'];
    await staying.until(
      () => (latest() === 2 ? true : undefined),
      '两条连接都订阅了会话，count 为 2',
    );
    // 不发关闭帧，直接断开：就像页面被关掉、网络断了
    leaving.ws.terminate();
    await waitUpstream(
      agent,
      0,
      '订阅任务的那条连接断开后（UPSTREAM_IDLE_MS=0），上游连接应当释放',
    );
    await staying.until(
      () => (latest() === 1 ? true : undefined),
      '另一条连接断开后，剩下的订阅收到 count 为 1 的 presence',
    );
  });

  test('/metrics 报告当前的连接数、订阅数和上游事件流数', async () => {
    const agent = await startUpstream();
    const gateway = await startGateway({ upstreamUrl: agent.url, env: { UPSTREAM_IDLE_MS: '0' } });
    const first = agent.createRun('一');
    const second = agent.createRun('二');
    const client = await Client.connect(gateway);
    await client.subscribe('a', `run:${first.id}`);
    await client.subscribe('b', `run:${second.id}`);
    await client.subscribe('c', `run:${second.id}`);
    await waitMetric(gateway, 'gateway_connections', 1, '一条连接');
    await waitMetric(gateway, 'gateway_subscriptions', 3, '三个订阅');
    await waitMetric(gateway, 'gateway_upstream_streams', 2, '两个任务各一条上游事件流');
    client.ws.close();
    await client.closed;
    await waitMetric(gateway, 'gateway_connections', 0, '连接关闭后');
    await waitMetric(gateway, 'gateway_subscriptions', 0, '连接关闭后订阅都清理了');
    await waitMetric(gateway, 'gateway_upstream_streams', 0, '没有订阅后上游事件流都断开了');
  });

  test('CLOSE_TIMEOUT_MS 比 5 秒长时，退出也等满它：不回应关闭帧的连接到时间才断开，退出码仍为 0', async () => {
    const gateway = await startGateway({
      upstreamUrl: 'http://127.0.0.1:1',
      env: { CLOSE_TIMEOUT_MS: '5500' },
    });
    const stalled = await Client.connect(gateway);
    stalled.ws.pause();
    const startedAt = Date.now();
    gateway.signal('SIGTERM');
    const exit = await Promise.race([gateway.exited, sleep(15_000).then(() => null)]);
    const elapsed = Date.now() - startedAt;
    if (exit === null) fail('到时间后进程要自己退出', '退出码 0', '15 秒后进程还在');
    if (exit.code !== 0 || elapsed < 5400)
      fail(
        '退出的兜底时间不能比关闭握手的时限短，否则配置的 CLOSE_TIMEOUT_MS 不起作用',
        '约 5500 毫秒后以 0 退出',
        `${elapsed} 毫秒后退出，退出码 ${exit.code ?? '无'}`,
      );
  });

  test('收到 SIGTERM：每个客户端收到关闭码 1001，退出期间的握手返回 503 service_unavailable，进程自己退出，退出码为 0', async () => {
    const agent = await startUpstream();
    const gateway = await startGateway({ upstreamUrl: agent.url });
    const run = agent.createRun('你好');
    const watching = await Client.connect(gateway);
    const idle = await Client.connect(gateway);
    // 不读数据的客户端回不了关闭帧：网关要等满 CLOSE_TIMEOUT_MS（2 秒）才断开它，这段时间一直在「退出中」
    const stalled = await Client.connect(gateway);
    stalled.ws.pause();
    await watching.subscribe('r', `run:${run.id}`);
    // 退出前就连上、请求头发了一半的握手：等退出开始了再发完，看网关怎么回
    const ticket = await getTicket(gateway);
    const late = await rawConnection(gateway);
    late.send(
      `GET /v1/ws?ticket=${encodeURIComponent(ticket)} HTTP/1.1\r\nHost: gateway\r\n` +
        'Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n',
    );
    gateway.signal('SIGTERM');
    for (const [name, client] of [
      ['订阅着任务的', watching],
      ['空闲的', idle],
    ] as const) {
      const closed = await Promise.race([client.closed, sleep(10_000).then(() => null)]);
      if (closed === null)
        fail(`收到 SIGTERM 后要关闭${name}连接`, '关闭码 1001', '10 秒后连接还开着');
      if (closed.code !== 1001)
        fail(`网关退出时关闭${name}连接用 1001（Going Away）`, '1001', String(closed.code));
    }
    late.send(`Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`);
    const reply = await late.response();
    if (
      typeof reply === 'string' ||
      reply.status !== 503 ||
      (reply.body as { error?: { code?: unknown } } | null)?.error?.code !== 'service_unavailable'
    ) {
      fail(
        '网关正在退出时，新来的握手返回 503 service_unavailable（规格 3.3），不再升级',
        '503 service_unavailable',
        typeof reply === 'string' ? reply : `${reply.status}：${short(reply.body)}`,
      );
    }
    const exit = await Promise.race([gateway.exited, sleep(15_000).then(() => null)]);
    if (exit === null) fail('关闭所有连接后进程要自己退出', '退出码 0', '15 秒后进程还在');
    if (exit.code !== 0)
      fail('正常退出的退出码是 0', '0', `退出码 ${exit.code ?? '无'}，信号 ${exit.signal ?? '无'}`);
  });
});
