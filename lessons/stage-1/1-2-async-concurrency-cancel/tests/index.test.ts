import { getEventListeners } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, test } from 'vitest';
import { startServer, type LocalServer } from '../dev/server.ts';
import type * as PoolModule from '../solution/src/pool.ts';
import { check, targetFile } from './support.ts';

const { createPool } = (await import(targetFile('pool.ts'))) as typeof PoolModule;
type TaskResult = PoolModule.TaskResult<string>;

// 每条要求用一个新的本地服务，各自的请求记录互不干扰
let server: LocalServer;
beforeEach(async () => {
  server = await startServer();
});
afterEach(async () => {
  await server.close();
});

/** 一个真实的请求任务：把 signal 交给 fetch，中止时连接会断开 */
function request(path: string): PoolModule.Task<string> {
  return async (signal) => {
    const response = await fetch(server.url(path), { signal });
    if (!response.ok) throw new Error(`服务端返回 ${response.status}`);
    return response.text();
  };
}

/** 等 promise 结束，最多等 limitMs：实现有问题时不至于卡住整个判题 */
async function within<T>(
  promise: Promise<T>,
  limitMs: number,
): Promise<{ value?: T; error?: unknown; hung?: true }> {
  let timer: NodeJS.Timeout | undefined;
  const hung = new Promise<{ hung: true }>((resolve) => {
    timer = setTimeout(() => resolve({ hung: true }), limitMs);
  });
  // 拒绝也当成一种结果收下：判题按结果说明原因，不让它变成没人处理的拒绝
  const settled = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  try {
    return await Promise.race([settled, hung]);
  } finally {
    clearTimeout(timer);
  }
}

/** 轮询等一个条件成立，最多等 limitMs */
async function waitFor(condition: () => boolean, limitMs: number): Promise<boolean> {
  const deadline = performance.now() + limitMs;
  while (!condition()) {
    if (performance.now() > deadline) return false;
    await sleep(5);
  }
  return true;
}

const started = (path: string) => server.events.some((e) => e.kind === 'start' && e.path === path);
const disconnected = (path: string) =>
  server.events.some((e) => e.kind === 'disconnect' && e.path === path);
const statuses = (results: readonly TaskResult[] | undefined) =>
  (results ?? []).map((result) => result.status).join(', ');

test('同时进行的任务不超过 concurrency', async () => {
  const pool = createPool({ concurrency: 3, timeoutMs: 5000 });
  const tasks = Array.from({ length: 10 }, (_, index) => request(`/delay/40?n=${index}`));
  const outcome = await within(pool.run(tasks), 5000);
  check(outcome.hung !== true, 'run 5 秒还没结束', '10 个 40 毫秒的请求很快跑完', '还没结束');
  check(
    server.maxActive <= 3,
    '服务端同一时刻收到的请求超过了上限',
    '同时最多 3 个',
    `同时有 ${server.maxActive} 个`,
  );
});

test('有空位就开始下一个任务，能用满上限', async () => {
  const pool = createPool({ concurrency: 2, timeoutMs: 5000 });
  // 第 1 个任务一直不结束，第 2～4 个很快：空出来的那个位置应该接着跑第 3、4 个
  const run = pool.run([
    request('/hold/slow'),
    request('/delay/10?n=2'),
    request('/delay/10?n=3'),
    request('/delay/10?n=4'),
  ]);
  const filled = await waitFor(() => started('/delay/10?n=4'), 2000);
  const activeWhenFilled = server.maxActive;
  server.release('slow');
  await within(run, 3000);
  check(
    activeWhenFilled >= 2,
    '同一时刻只有一个任务在跑：上限是 2，就应该同时跑 2 个',
    '同时有 2 个任务在跑',
    `最多同时 ${activeWhenFilled} 个`,
  );
  check(
    filled,
    '第 1 个任务还没结束，第 4 个就该开始了：另一个位置空出来就立刻领下一个任务，不要等这一批全部结束（Promise.all 分批就会这样）',
    '第 1 个任务结束前，第 2～4 个都已开始',
    `第 1 个任务结束前，开始了的是：${server.events
      .filter((e) => e.kind === 'start')
      .map((e) => e.path)
      .join('、')}`,
  );
});

test('结果顺序与输入顺序一致，不受完成先后影响', async () => {
  const pool = createPool({ concurrency: 4, timeoutMs: 5000 });
  const paths = ['/delay/80', '/delay/10', '/delay/40', '/delay/20'];
  const outcome = await within(pool.run(paths.map(request)), 5000);
  const expected = paths.map((path) => `200 ${path}`);
  const actual = (outcome.value ?? []).map((result) =>
    result.status === 'fulfilled' ? result.value : result.status,
  );
  check(
    JSON.stringify(actual) === JSON.stringify(expected),
    '结果要按 tasks 的顺序排，第 i 个结果对应第 i 个任务，不能按完成的先后 push',
    expected.join(', '),
    actual.join(', ') || '（没有结果）',
  );
});

test('单个任务出错不影响其他任务，结果里记下错误', async () => {
  const pool = createPool({ concurrency: 2, timeoutMs: 5000 });
  const thrown = new Error('任务同步抛错');
  const tasks: PoolModule.Task<string>[] = [
    request('/status/500'),
    () => {
      throw thrown;
    },
    request('/delay/10'),
  ];
  const outcome = await within(pool.run(tasks), 5000);
  const rejected = outcome.error;
  check(
    rejected === undefined,
    'run 被拒绝了：一个任务出错，整批结果都拿不到。在执行单个任务的地方 try/catch，把错误记成 { status: "error" }',
    'run 正常返回 3 个结果',
    `run 以「${rejected instanceof Error ? rejected.message : String(rejected)}」拒绝`,
  );
  const results = outcome.value ?? [];
  check(
    statuses(results) === 'error, error, fulfilled',
    '出错的任务（返回 500 的、同步抛错的）记成 error，其他任务照常完成',
    'error, error, fulfilled',
    statuses(results),
  );
  const second = results[1];
  check(
    second?.status === 'error' && second.error === thrown,
    'error 结果里要带上任务抛出的那个错误，调用方才知道出了什么错',
    '第 2 个结果的 error 是任务抛出的错误对象',
    second?.status === 'error' ? `是 ${String(second.error)}` : '没有 error',
  );
});

test('单个任务超时：结果标为 timeout，那个请求的连接被断开', async () => {
  const pool = createPool({ concurrency: 2, timeoutMs: 300 });
  const outcome = await within(
    pool.run([request('/hang'), request('/delay/20?n=2'), request('/delay/20?n=3')]),
    3000,
  );
  check(
    outcome.hung !== true,
    '3 秒后 run 还没结束：/hang 一直不响应，超时没有起作用',
    '300 毫秒后第 1 个任务超时，run 随后结束',
    '还没结束',
  );
  check(
    statuses(outcome.value) === 'timeout, fulfilled, fulfilled',
    '超时的任务记成 timeout，其他任务不受影响',
    'timeout, fulfilled, fulfilled',
    statuses(outcome.value),
  );
  const closed = await waitFor(() => disconnected('/hang'), 1000);
  check(
    closed,
    '结果标成了超时，可服务端那个请求还开着：只用 Promise.race 不再等它，请求其实还在跑。超时时要中止传给任务的 signal，fetch 才会断开连接',
    '超时后 1 秒内，服务端看到 /hang 的连接断开',
    '连接一直没断',
  );
});

test('超时从任务开始执行时算起，排队的时间不算', async () => {
  // 一次只跑一个，8 个请求各 150 毫秒，总共约 1.2 秒，超过了 1 秒的超时；每个请求本身只用到超时的七分之一，
  // 机器很忙时也不会单个超时
  const pool = createPool({ concurrency: 1, timeoutMs: 1000 });
  const tasks = Array.from({ length: 8 }, (_, index) => request(`/delay/150?n=${index}`));
  const outcome = await within(pool.run(tasks), 10_000);
  const timedOut = (outcome.value ?? []).filter((result) => result.status === 'timeout').length;
  check(
    outcome.value !== undefined && timedOut === 0,
    '排在后面的任务还没开始就超时了：计时要在任务开始执行时才开始，不要在 run 一开始就为所有任务计时',
    '8 个任务全部成功',
    outcome.value === undefined
      ? 'run 没有结束'
      : `${timedOut} 个任务超时（${statuses(outcome.value)}）`,
  );
});

test('整体取消：进行中的任务被中断，没开始的不再开始', async () => {
  const pool = createPool({ concurrency: 2, timeoutMs: 5000 });
  const controller = new AbortController();
  const paths = Array.from({ length: 5 }, (_, index) => `/hang?n=${index}`);
  // 数任务函数被调用了几次：没开始的任务连调用都不该发生（signal 已取消时 fetch 不发请求，只看服务端数不出来）
  let calls = 0;
  const tasks = paths.map((path) => {
    const task = request(path);
    return (signal: AbortSignal) => {
      calls += 1;
      return task(signal);
    };
  });
  const run = pool.run(tasks, { signal: controller.signal });
  await waitFor(() => server.active() === 2, 2000);
  controller.abort(new Error('用户点了停止'));

  const outcome = await within(run, 2000);
  check(
    outcome.hung !== true,
    '取消后 2 秒 run 还没结束：要把 signal 传给每个任务（和超时的 signal 合在一起），任务才会被中断',
    '取消后 run 很快结束',
    '还没结束',
  );
  await sleep(100); // 再等一会儿，看还有没有新的任务开始
  check(
    calls === 2,
    '取消之后又调用了新的任务：领下一个任务之前，先看 signal 是否已经取消，已取消就直接记成 aborted，不要调用任务',
    '只有取消前已开始的 2 个任务被调用过',
    `一共调用了 ${calls} 个任务`,
  );
  const closed = await waitFor(() => paths.slice(0, 2).every(disconnected), 1000);
  check(closed, '进行中的请求要被中断，服务端应该看到连接断开', '2 个连接都断开', '连接还开着');
  check(
    statuses(outcome.value) === 'aborted, aborted, aborted, aborted, aborted',
    '被中断的和没开始的任务都记成 aborted，不能记成 error 或 timeout：先判断整体是否已取消',
    'aborted, aborted, aborted, aborted, aborted',
    statuses(outcome.value),
  );

  // 传进来的 signal 已经取消：一个任务都不调用
  calls = 0;
  const already = await within(pool.run(tasks, { signal: controller.signal }), 2000);
  await sleep(50);
  check(
    calls === 0 && statuses(already.value) === statuses(outcome.value),
    '传入的 signal 已经取消时，不应该再调用任何任务，所有结果都是 aborted',
    '调用 0 个任务，5 个 aborted',
    `调用了 ${calls} 个任务，结果：${statuses(already.value) || '（没有结果）'}`,
  );
});

test('结束后不留下监听器和定时器', async () => {
  const pool = createPool({ concurrency: 2, timeoutMs: 1000 });
  // 不走网络的任务：等 20 毫秒，被中止时立刻结束，自己不留定时器
  const tasks = Array.from(
    { length: 6 },
    () => (signal: AbortSignal) => sleep(20, 'ok', { signal }),
  );
  const timers = () => process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length;

  for (const abortMidway of [false, true]) {
    const controller = new AbortController();
    const baseline = timers();
    const run = pool.run(tasks, { signal: controller.signal });
    const abortTimer = abortMidway ? setTimeout(() => controller.abort(), 30) : undefined;
    const outcome = await within(run, 3000);
    clearTimeout(abortTimer); // 判题自己的定时器，不算在被测代码头上
    const when = abortMidway ? '中途取消后' : '正常结束后';
    check(outcome.hung !== true, `${when} run 没有结束`, 'run 结束', '3 秒后还没结束');
    const listeners = getEventListeners(controller.signal, 'abort').length;
    check(
      listeners === 0,
      `${when}，传进来的 signal 上还挂着 abort 监听器。一个 signal 往往要用很久（比如整页共用一个），每次 run 都留下几个，就越积越多。用 AbortSignal.any 组合信号，或者任务结束时 removeEventListener`,
      '0 个监听器',
      `${listeners} 个监听器`,
    );
    const leftover = timers() - baseline;
    check(
      leftover <= 0,
      `${when}，还有为超时设的定时器没清掉：它会让 Node 进程在超时时间到之前都不能退出。任务结束时 clearTimeout，或者用 AbortSignal.timeout`,
      '没有多出来的定时器',
      `多出 ${leftover} 个定时器`,
    );
  }
});
