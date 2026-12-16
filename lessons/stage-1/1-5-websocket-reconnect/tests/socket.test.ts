import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import { WebSocketServer, type RawData } from 'ws';
import type * as SocketModule from '../solution/src/socket.ts';
import { FakeClock, FakeSocket } from './fakes.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { ReconnectingSocket } = (await import(
  join(target, 'src', 'socket.ts')
)) as typeof SocketModule;

const URL = 'ws://example.test/chat';

/** ws 收到的消息是 Buffer（也可能是 ArrayBuffer 或几段 Buffer），换成文字 */
const asText = (data: RawData) =>
  (Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Uint8Array)).toString('utf8');

/** 用假时钟和假连接创建被测对象；没写的选项用固定值，不依赖默认值 */
function setup(options: SocketModule.ReconnectOptions = {}) {
  const clock = new FakeClock();
  const sockets: FakeSocket[] = [];
  const messages: unknown[] = [];
  const states: SocketModule.SocketState[] = [];
  const client = new ReconnectingSocket(URL, {
    clock,
    random: () => 0.5,
    baseDelayMs: 100,
    maxDelayMs: 1000,
    heartbeatIntervalMs: 60_000,
    heartbeatTimeoutMs: 600_000,
    heartbeatMessage: '__heartbeat__',
    createSocket: (url) => {
      const socket = new FakeSocket(url, clock.time);
      sockets.push(socket);
      return socket;
    },
    onMessage: (data) => messages.push(data),
    onStateChange: (state) => states.push(state),
    ...options,
  });
  /** 最新创建的连接 */
  const last = () => sockets.at(-1)!;
  /** 发给某个连接的业务消息（去掉心跳） */
  const sentOn = (socket: FakeSocket) => socket.sent.filter((data) => data !== '__heartbeat__');
  return { clock, sockets, messages, states, client, last, sentOn };
}

/** 失败说明里比较的是一句话，读出来就知道比的是什么：「创建了 3 条连接」而不是孤零零的 3 */
const created = (count: number) => `创建了 ${count} 条连接`;
const timersLeft = (clock: FakeClock) => `还剩 ${clock.pending} 个定时器`;
const closedOrNot = (socket: FakeSocket) => (socket.closeCalls > 0 ? '关闭了' : '没有关闭');
const inRange = (value: number, low: number, high: number) =>
  value >= low && value <= high ? `在 ${low}～${high} 之间` : `${Math.round(value)} 毫秒`;

/** 让当前连接断开，再把时间拨过最大退避，返回这次等了多久才重连 */
function dropAndMeasure(env: ReturnType<typeof setup>): number {
  const count = env.sockets.length;
  const droppedAt = env.clock.time;
  env.last().drop();
  env.clock.advance(5000);
  expect(created(env.sockets.length), `断线后应在退避时间内发起第 ${count + 1} 次连接`).toBe(
    created(count + 1),
  );
  return env.last().createdAt - droppedAt;
}

test('连上后状态变为 open，收到的消息交给 onMessage', () => {
  const { client, sockets, last, messages, states } = setup();
  expect(created(sockets.length), '创建后应立即用 createSocket 发起一次连接').toBe(created(1));
  expect(last().url, 'createSocket 收到的地址应是构造时传入的地址').toBe(URL);
  expect(client.state, '连接打开之前状态应为 connecting').toBe('connecting');

  last().open();
  expect(client.state, '连接打开后状态应为 open').toBe('open');
  expect(states, '状态变成 open 时应调用 onStateChange').toEqual(['open']);

  last().receive('你好');
  last().receive('{"type":"delta"}');
  expect(messages, '收到的每条消息都应原样交给 onMessage').toEqual(['你好', '{"type":"delta"}']);
});

// region backoff-test
test('断线后按指数退避重连，间隔有上限，并带随机抖动', () => {
  const env = setup({ random: () => 0.999 });
  env.last().open();
  const delays = Array.from({ length: 6 }, () => dropAndMeasure(env));
  expect(
    env.states.includes('reconnecting') ? 'reconnecting' : `只收到过：${env.states.join('、')}`,
    '断线后状态应变为 reconnecting，并通过 onStateChange 通知',
  ).toBe('reconnecting');

  // 随机数接近 1 时，间隔应接近 100、200、400、800，之后封顶 1000
  const ceilings = [100, 200, 400, 800, 1000, 1000];
  delays.forEach((delay, index) => {
    const low = ceilings[index]! / 2;
    const high = ceilings[index]!;
    expect(
      inRange(delay, low, high),
      `第 ${index + 1} 次重连等了 ${delay} 毫秒，应在 ${ceilings[index]! / 2}～${ceilings[index]} 之间：` +
        '基数 100 毫秒，每次翻倍，最多 1000 毫秒',
    ).toBe(`在 ${low}～${high} 之间`);
  });

  const low = setup({ random: () => 0.001 });
  low.last().open();
  const lowDelay = dropAndMeasure(low);
  expect(
    lowDelay < delays[0]! ? '变短了' : `没有变短（${Math.round(lowDelay)} 毫秒）`,
    `随机数从 0.999 换成 0.001，第一次重连的间隔应变短（实际分别是 ${delays[0]} 和 ${lowDelay} 毫秒）：` +
      '间隔要用 random() 抖动，否则大量客户端会在同一时刻一起重连',
  ).toBe('变短了');
});
// endregion backoff-test

test('重新连上后，下次断线的退避从头算', () => {
  const env = setup({ random: () => 0.999 });
  for (let i = 0; i < 4; i += 1) dropAndMeasure(env);
  env.last().open();
  expect(env.client.state, '第 5 次连接打开后状态应为 open').toBe('open');
  const delay = dropAndMeasure(env);
  expect(
    inRange(delay, 0, 100),
    '连上过一次之后再断线，应重新从基数 100 毫秒算起：连接打开时把失败次数清零',
  ).toBe('在 0～100 之间');
});

test('心跳：空闲时按间隔发送，超时收不到任何消息就断开重连，不等 close 事件', () => {
  const env = setup({ heartbeatIntervalMs: 1000, heartbeatTimeoutMs: 3000 });
  const first = env.last();
  first.open();

  env.clock.advance(2000);
  const beats = first.sent.filter((data) => data === '__heartbeat__').length;
  expect(`发出了 ${beats} 次心跳`, '连接打开 2 秒、心跳间隔 1 秒，应发出 2 次心跳消息').toBe(
    '发出了 2 次心跳',
  );

  first.receive('pong');
  env.clock.advance(2900);
  expect(created(env.sockets.length), '2 秒时收到过消息，到 4.9 秒还没超过 3 秒，不应重连').toBe(
    created(1),
  );

  env.clock.advance(200);
  expect(
    env.client.state,
    '5 秒时已经 3 秒没收到任何消息：应判定断线，状态变为 reconnecting，不能一直等 close 事件',
  ).toBe('reconnecting');
  expect(closedOrNot(first), '判定断线时应关闭旧连接').toBe('关闭了');
  env.clock.advance(1500);
  expect(created(env.sockets.length), '判定断线后应按退避时间发起新连接').toBe(created(2));
  env.last().open();
  expect(env.client.state, '新连接打开后状态应为 open').toBe('open');

  first.finishClose();
  env.clock.advance(1500);
  expect(
    created(env.sockets.length),
    '旧连接迟到的 close 事件不应再触发一次重连：判定断线时先摘掉旧连接的回调',
  ).toBe(created(2));
  expect(env.client.state, '旧连接迟到的 close 事件不应改变状态').toBe('open');
});

test('断线期间发送的消息排队，连上后按顺序发出', () => {
  const env = setup();
  expect(env.client.send('a'), '连接打开前 send 应返回 true（消息进入队列）').toBe(true);
  expect(env.client.send('b'), '连接打开前 send 应返回 true（消息进入队列）').toBe(true);
  expect(env.sentOn(env.last()), '连接打开前不应调用连接的 send').toEqual([]);

  env.last().open();
  expect(env.sentOn(env.last()), '连接打开后，排队的消息应按顺序发出').toEqual(['a', 'b']);
  env.client.send('c');
  expect(env.sentOn(env.last()), '连接打开期间 send 应直接发出').toEqual(['a', 'b', 'c']);

  env.last().drop();
  expect(env.client.send('d'), '断线期间 send 应返回 true（消息进入队列）').toBe(true);
  env.clock.advance(5000);
  env.last().open();
  expect(
    env.sentOn(env.last()),
    '重连后只应发出断线期间排队的 d，已经发过的 a、b、c 不重发',
  ).toEqual(['d']);
});

test('排队有上限，超出时 send 返回 false，不挤掉已排队的消息', () => {
  const env = setup({ maxQueue: 2 });
  expect(env.client.send('a'), '队列还没满，send 应返回 true').toBe(true);
  expect(env.client.send('b'), '队列还没满，send 应返回 true').toBe(true);
  expect(env.client.send('c'), '队列上限是 2，第 3 条应被拒绝，send 返回 false').toBe(false);
  env.last().open();
  expect(env.sentOn(env.last()), '连上后应发出最早排队的 a、b，被拒绝的 c 不发').toEqual([
    'a',
    'b',
  ]);
});

test('主动关闭后不再重连，也不留下定时器', () => {
  const env = setup({ heartbeatIntervalMs: 1000, heartbeatTimeoutMs: 3000 });
  env.last().open();
  env.client.close();
  expect(env.client.state, '调用 close() 后状态应立即为 closed').toBe('closed');
  expect(closedOrNot(env.last()), 'close() 应关闭底层连接').toBe('关闭了');
  env.last().finishClose();
  env.clock.advance(60_000);
  expect(created(env.sockets.length), '主动关闭后，即使收到 close 事件也不应重连').toBe(created(1));
  expect(timersLeft(env.clock), '主动关闭后不应留下心跳或重连的定时器').toBe('还剩 0 个定时器');
  expect(env.client.send('x'), '关闭后 send 应返回 false').toBe(false);

  const waiting = setup();
  waiting.last().drop();
  expect(waiting.client.state, '断线后状态应为 reconnecting').toBe('reconnecting');
  waiting.client.close();
  waiting.clock.advance(60_000);
  expect(created(waiting.sockets.length), '在等待重连时调用 close()，等待中的重连应取消').toBe(
    created(1),
  );
  expect(timersLeft(waiting.clock), '取消重连后不应留下定时器').toBe('还剩 0 个定时器');
});

/** 列表里有没有某一项：没有时把收到的全部列出来 */
const heard = (items: unknown[], item: string) =>
  items.includes(item) ? '收到了' : `只收到：${items.length === 0 ? '（没有）' : items.join('、')}`;

// region real-ws-test
test('真实的 ws 服务：服务端断开后自动重连，断线期间的消息送达', async () => {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const received: string[] = [];
  let connections = 0;
  server.on('connection', (socket) => {
    connections += 1;
    const n = connections;
    socket.send(`welcome ${n}`);
    socket.on('message', (data) => {
      received.push(`${n}:${asText(data)}`);
      // 收到 bye 就直接断开 TCP 连接，模拟服务端掉线
      if (asText(data) === 'bye') socket.terminate();
    });
  });

  const messages: unknown[] = [];
  let queued: boolean | undefined;
  const client = new ReconnectingSocket(`ws://127.0.0.1:${port}`, {
    baseDelayMs: 50,
    maxDelayMs: 200,
    onMessage: (data) => messages.push(data),
    onStateChange: (state) => {
      // 一发现断线就发一条，这时它只能先排队
      if (state === 'reconnecting' && queued === undefined) queued = client.send('during');
    },
  });
  try {
    await vi.waitFor(
      () => expect(heard(messages, 'welcome 1'), '应收到服务端的 welcome 1').toBe('收到了'),
      {
        timeout: 3000,
      },
    );
    client.send('bye');
    await vi.waitFor(
      () =>
        expect(heard(messages, 'welcome 2'), '服务端断开后应自动重连，收到 welcome 2').toBe(
          '收到了',
        ),
      { timeout: 3000 },
    );
    await vi.waitFor(
      () =>
        expect(
          heard(received, '2:during'),
          '断线期间 send 的 during 应在重连后由第 2 个连接送到服务端（2:during 表示第 2 个连接收到 during）',
        ).toBe('收到了'),
      { timeout: 3000 },
    );
    expect(String(queued), '断线期间 send 应返回 true').toBe('true');
  } finally {
    client.close();
    for (const socket of server.clients) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
  }
});
// endregion real-ws-test
