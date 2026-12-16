import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, configure, renderHook, waitFor } from '@testing-library/react';
import { startFakeAgent, type FakeAgent, type FakeAgentOptions } from '@mll/lesson-kit/fake-agent';
import { Component, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import type * as HookModule from '../solution/src/useRunEvents.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { useRunEvents } = (await import(
  join(target, 'src', 'useRunEvents.ts')
)) as typeof HookModule;

// 这里测的是 Hook，waitFor 超时时只保留断言本身的说明
configure({ getElementError: (message) => new Error(message ?? '') });

let agent: FakeAgent | undefined;
/** Hook 在渲染时、或在 effect 里没接住的异常：不会直接让测试失败，先记下来 */
let hookError: unknown = null;
process.on('unhandledRejection', (reason) => {
  hookError ??= reason;
});
/** 卸载、关掉假服务；之后才失败的请求算在前面，不留给后面的检查 */
async function reset() {
  cleanup();
  await agent?.close();
  agent = undefined;
  await new Promise((resolve) => setTimeout(resolve, 50));
  hookError = null;
}
afterEach(reset);

/** 学习者代码抛出异常时，换成「说明 / 期望 / 实际」三段，指出出错的文件和行 */
function thrown(what: string, expected: string, error: unknown): Error {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  // 堆栈里第一处学习者的代码，只留 src/ 之后的路径和行号
  const where =
    error instanceof Error ? /(src\/[^\s():]+):(\d+):\d+/.exec(error.stack ?? '') : null;
  return new Error(
    `${what}\n期望：${expected}\n实际：抛出了 ${detail}${where === null ? '' : `（${where[1]} 第 ${where[2]} 行）`}`,
    { cause: error },
  );
}

function failIfHookThrew() {
  if (hookError !== null) {
    throw thrown('useRunEvents 抛出了异常', '断线、出错都在 Hook 里处理，不抛到外面', hookError);
  }
}

/** 同 waitFor，但 Hook 抛过异常时直接报出异常，不等超时、也不报成别的现象 */
function waitUntil<T>(check: () => T, options?: { timeout: number }): Promise<T> {
  return waitFor(() => {
    failIfHookThrew();
    return check();
  }, options);
}

/** 接住渲染时的异常，交给 failIfHookThrew 报出来 */
class Catch extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    hookError ??= error;
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** 挂载 Hook；挂载时就抛出的异常也换成三段说明 */
function mountHook(runId: string, options: HookModule.RunEventsOptions): Hook {
  try {
    return renderHook(() => useRunEvents(runId, options), { wrapper: Catch });
  } catch (error) {
    throw thrown('挂载 useRunEvents 时抛出了异常', '正常返回 run、connection 和 cancel', error);
  }
}

// 重连不等真实的退避时间：每次 10 毫秒
const fastRetry = () => 10;
/** 负向检查（「没有再重连」）要等的时间：足够让错误的写法重连好几次 */
const QUIET_MS = 300;

type Hook = ReturnType<typeof renderHook<HookModule.RunEvents, unknown>>;

async function setup(
  options: FakeAgentOptions = {},
  idleTimeoutMs?: number,
  retryDelay: (attempt: number) => number = fastRetry,
) {
  agent = await startFakeAgent(options);
  const fake = agent;
  const run = fake.createRun('你好');
  const hookOptions = {
    api: { baseUrl: fake.url, apiKey: fake.apiKey },
    retryDelay,
    ...(idleTimeoutMs === undefined ? {} : { idleTimeoutMs }),
  };
  const mount = () => mountHook(run.id, hookOptions);
  const hook = mount();
  await waitUntil(() => expect(fake.openConnections(), '挂载后应连上事件流').toBe(1));
  return { fake, run, hook, mount };
}

function text(hook: Hook): string {
  return hook.result.current.run.messages.map((message) => message.text).join('');
}

function eventRequests(fake: FakeAgent) {
  return fake.requests.filter((request) => request.path.includes('/events'));
}

/** 事件流一共连了几次，写成「连接了 n 次」，失败说明里直接能读懂 */
function connected(fake: FakeAgent): string {
  return `连接了 ${eventRequests(fake).length} 次`;
}

/** 第 index 次（从 0 数）连接是从头订阅，还是从某个序号之后续传 */
function resumeFrom(fake: FakeAgent, index: number): string {
  const request = eventRequests(fake)[index];
  if (request === undefined) return `没有第 ${index + 1} 次连接`;
  const cursor = request.headers['last-event-id'];
  return cursor === undefined || cursor === '0' ? '从头订阅' : `从 ${cursor} 之后续传`;
}

async function expectText(hook: Hook, expected: string, when: string) {
  await waitUntil(() => expect(text(hook), `${when}，文字应为「${expected}」`).toBe(expected));
}

async function quiet() {
  await act(() => new Promise((resolve) => setTimeout(resolve, QUIET_MS)));
  failIfHookThrew();
}

test('断线后按退避等待，带上 Last-Event-ID 重连，从断点继续', async () => {
  const attempts: number[] = [];
  const recordDelay = (attempt: number) => {
    attempts.push(attempt);
    return 10;
  };
  const { fake, run, hook } = await setup({}, undefined, recordDelay);
  // 断线后的前两次重连，服务端暂时不可用
  fake.respondNext('events', { status: 503, times: 2 });
  run.cutAfter(2);
  run.start();
  run.delta('断线');
  run.delta('之后'); // 断线期间写入的事件，重连后要补上
  await waitUntil(() =>
    expect(
      connected(fake),
      '连接断开后应重新连接；前两次重连服务端返回 503，应接着重连，第三次成功',
    ).toBe('连接了 4 次'),
  );
  expect(
    attempts.join('、'),
    '每次重连之前都应调用 retryDelay(attempt) 决定等多久，连续失败时 attempt 从 0 开始依次加 1',
  ).toBe('0、1、2');
  expect(resumeFrom(fake, 3), '重连时应在 Last-Event-ID 请求头里带上最后收到的序号').toBe(
    '从 2 之后续传',
  );
  await expectText(hook, '断线之后', '重连之后');
  run.delta('继续');
  await expectText(hook, '断线之后继续', '重连后新来的事件也要显示');
  expect(
    `重连了 ${hook.result.current.connection.reconnects} 次`,
    'connection.reconnects 应记下重连的次数（两次失败加一次成功）',
  ).toBe('重连了 3 次');
  expect(hook.result.current.connection.status, '重连成功后连接状态应为 open').toBe('open');
});

test('重复投递的事件不会重复显示', async () => {
  const { run, hook } = await setup();
  run.start();
  run.delta('一');
  run.delta('二');
  await expectText(hook, '一二', '收到两段文字后');
  run.redeliver(2);
  run.redeliver(3);
  run.delta('三');
  await expectText(hook, '一二三', '2、3 号事件重复投递之后');
});

test('重新挂载（刷新页面）后从头补齐，文字完整', async () => {
  const { fake, run, hook, mount } = await setup();
  run.start();
  run.delta('刷新');
  run.delta('之前');
  await expectText(hook, '刷新之前', '收到两段文字后');
  hook.unmount();
  run.delta('刷新期间');
  const again = mount();
  await expectText(again, '刷新之前刷新期间', '重新挂载后');
  expect(
    resumeFrom(fake, eventRequests(fake).length - 1),
    '重新挂载时内存里没有之前的文字，应从头订阅，不带 Last-Event-ID（或者带 0）',
  ).toBe('从头订阅');
});

test('收到终态事件或 204 后不再重连', async () => {
  const first = await setup();
  first.run.start();
  first.run.delta('完成');
  first.run.endMessage();
  first.run.complete();
  await waitUntil(() =>
    expect(
      first.hook.result.current.run.status,
      '收到 run.completed 后任务状态应为 completed',
    ).toBe('completed'),
  );
  await quiet();
  expect(connected(first.fake), '任务结束、服务端关闭连接后不应再重连').toBe('连接了 1 次');
  expect(first.hook.result.current.connection.status, '任务结束后连接状态应为 closed').toBe(
    'closed',
  );
  await reset();

  agent = await startFakeAgent();
  const fake = agent;
  const run = fake.createRun('你好');
  fake.respondNext('events', { status: 204 });
  const hook = mountHook(run.id, {
    api: { baseUrl: fake.url, apiKey: fake.apiKey },
    retryDelay: fastRetry,
  });
  await waitUntil(() =>
    expect(eventRequests(fake).length, '挂载后应请求事件流').toBeGreaterThanOrEqual(1),
  );
  await quiet();
  expect(connected(fake), '服务端返回 204 表示没有更多事件，不应再重连').toBe('连接了 1 次');
  expect(hook.result.current.connection.status, '收到 204 后连接状态应为 closed').toBe('closed');
});

test('401、404 不重试，显示错误', async () => {
  for (const status of [401, 404]) {
    agent = await startFakeAgent();
    const fake = agent;
    const run = fake.createRun('你好');
    fake.respondNext('events', { status, times: 10 });
    const hook = mountHook(run.id, {
      api: { baseUrl: fake.url, apiKey: fake.apiKey },
      retryDelay: fastRetry,
    });
    await waitUntil(() =>
      expect(
        hook.result.current.connection.status,
        `服务端返回 ${status} 后连接状态应为 failed`,
      ).toBe('failed'),
    );
    await quiet();
    expect(connected(fake), `${status} 重连多少次结果都一样，不应重试`).toBe('连接了 1 次');
    expect(hook.result.current.connection.error, `${status} 时应有给用户看的错误说明`).toBeTruthy();
    await reset();
  }
});

test('序号有缺口时从头重新补齐', async () => {
  const { fake, run, hook } = await setup();
  run.start();
  run.delta('一');
  await expectText(hook, '一', '收到第一段文字后');
  run.skipDelivery(3); // 3 号事件持久化了，但没推给这条连接
  run.delta('二');
  run.delta('三');
  await waitUntil(() => expect(connected(fake), '发现缺口后应重新订阅').toBe('连接了 2 次'));
  expect(
    resumeFrom(fake, 1),
    '缺口之前的状态不完整，应从头订阅，不带 Last-Event-ID（或者带 0）',
  ).toBe('从头订阅');
  await expectText(hook, '一二三', '从头补齐后');
});

test('卸载时断开连接，但不取消任务', async () => {
  const { fake, run, hook } = await setup();
  run.start();
  run.delta('还在生成');
  await expectText(hook, '还在生成', '收到文字后');
  hook.unmount();
  await waitUntil(() => expect(fake.openConnections(), '卸载后事件流连接应关闭').toBe(0));
  await quiet();
  expect(
    fake.requests.some((request) => request.path.endsWith('/cancel')),
    '卸载（关闭页面、切走）只是不看了，不应调用取消接口',
  ).toBe(false);
  expect(run.status, '服务端的任务应继续执行').toBe('running');
  expect(fake.openConnections(), '卸载后不应再重连').toBe(0);
});

test('停止时调用取消接口，收到 run.cancelled 后不再重连', async () => {
  const { fake, run, hook } = await setup();
  run.start();
  run.delta('生成中');
  await expectText(hook, '生成中', '收到文字后');
  await act(() => hook.result.current.cancel());
  expect(
    fake.requests.some((request) => request.path === `/v1/runs/${run.id}/cancel`),
    'cancel() 应调用 POST /v1/runs/{run_id}/cancel，只断开连接的话服务端会继续执行',
  ).toBe(true);
  await waitUntil(() =>
    expect(hook.result.current.run.status, '收到 run.cancelled 后任务状态应为 cancelled').toBe(
      'cancelled',
    ),
  );
  await quiet();
  expect(connected(fake), '任务取消后不应再重连').toBe('连接了 1 次');
});

test('有心跳时不误判断线；长时间收不到任何数据时主动重连', async () => {
  const alive = await setup({ heartbeatMs: 20 }, 400);
  alive.run.start();
  await waitUntil(() =>
    expect(alive.hook.result.current.run.status, '收到 run.started 后状态应为 running').toBe(
      'running',
    ),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 1000)));
  expect(
    connected(alive.fake),
    '服务端每 20 毫秒发一次心跳，空闲超时是 400 毫秒：心跳也算收到数据，不应重连',
  ).toBe('连接了 1 次');
  await reset();

  const silent = await setup({}, 400);
  silent.run.start();
  await waitUntil(
    () =>
      expect(
        connected(silent.fake),
        '连接还开着，但 400 毫秒没有任何数据（连心跳都没有），应主动断开重连',
      ).toBe('连接了 2 次'),
    { timeout: 3000 },
  );
  expect(resumeFrom(silent.fake, 1), '主动重连时也要带上 Last-Event-ID').toBe('从 1 之后续传');
});
