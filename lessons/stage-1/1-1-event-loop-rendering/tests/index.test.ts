import { afterEach, test, vi } from 'vitest';
// 预测题运行的是课程里的原版代码：学习者改了自己那份 snippets.ts 也不影响判题
import * as snippets from '../solution/src/snippets.ts';
import type * as PredictionsModule from '../solution/src/predictions.ts';
import type * as ChunksModule from '../solution/src/runInChunks.ts';
import { check, targetFile } from './support.ts';

const { predictions } = (await import(targetFile('predictions.ts'))) as typeof PredictionsModule;

type Name = 'snippet1' | 'snippet2' | 'snippet3' | 'snippet4';

/** 真的运行一段代码，记下打印的先后。代码里只有 0 毫秒的定时器，等 50 毫秒足够全部执行完。 */
async function run(name: Name): Promise<string[]> {
  const printed: string[] = [];
  snippets[name]((text) => printed.push(text));
  await new Promise((resolve) => setTimeout(resolve, 50));
  return printed;
}

const cases: { name: Name; requirement: string; hint: string }[] = [
  {
    name: 'snippet1',
    requirement: '预测第 1 段的输出顺序：同步代码、微任务、定时器',
    hint: '同步代码先全部执行完，再清空微任务队列，最后才轮到定时器',
  },
  {
    name: 'snippet2',
    requirement: '预测第 2 段的输出顺序：async 函数在 await 处被切开',
    hint: 'async 函数同步执行到第一个 await；await 后面的代码排进微任务队列，和其他微任务按排队先后执行',
  },
  {
    name: 'snippet3',
    requirement: '预测第 3 段的输出顺序：微任务里排的微任务、定时器之间的微任务',
    hint: '清空微任务队列时，新排进来的微任务也在这一轮执行；每个定时器回调执行完，都会先清空微任务队列，再执行下一个定时器',
  },
  {
    name: 'snippet4',
    requirement: '预测第 4 段的输出顺序：用微任务让出和用定时器让出',
    hint: 'await 一个已完成的 Promise 只是排了一个微任务，排在前面的定时器要等微任务队列清空；await 一个定时器才真正让出，先排的定时器先执行',
  },
];

for (const { name, requirement, hint } of cases) {
  test(requirement, async () => {
    const actual = await run(name);
    const predicted = predictions[name];
    // 还没填时只说要写几项，不给出答案
    check(
      predicted.length > 0,
      `predictions.${name} 还没有填写预测。先按课文「原理」一节的规则推出打印的先后，写进数组再判题`,
      `按打印的先后写出 ${actual.length} 项`,
      '（空）',
    );
    const differAt = actual.findIndex((text, index) => predicted[index] !== text);
    const where =
      differAt === -1 && predicted.length > actual.length
        ? `预测多写了 ${predicted.length - actual.length} 项`
        : `从第 ${differAt + 1} 项开始和实际运行不一样`;
    // 这里不用「期望 / 实际」：「实际」容易被看成实际运行的结果，标签直接写明是哪一份
    if (JSON.stringify(predicted) !== JSON.stringify(actual)) {
      throw new Error(
        `predictions.${name} ${where}。提示：${hint}\n` +
          `实际运行顺序：${actual.join(' → ')}\n` +
          `你的预测：${predicted.join(' → ')}`,
      );
    }
  });
}

// ---------- runInChunks ----------

const { runInChunks } = (await import(targetFile('runInChunks.ts'))) as typeof ChunksModule;

/**
 * 假时钟：performance.now() 和 Date.now() 都读它。每处理一项，work 把它往前拨这一项的「耗时」，
 * 所以每段算了多久是确定的，不受机器快慢影响；让出主线程用的定时器仍是真的。
 */
let clock = 0;

/**
 * 「轮次」：另外排着的一串定时器和 setImmediate，每执行一次加一。
 * 两项之间轮次变了，说明中间让出过主线程，别的宏任务得到了执行；轮次不变就是同一段连续执行。
 */
let turns = 0;
let probing = false;

function startProbe() {
  probing = true;
  const onTimer = () => {
    turns += 1;
    if (probing) setTimeout(onTimer, 0);
  };
  const onImmediate = () => {
    turns += 1;
    if (probing) setImmediate(onImmediate);
  };
  setTimeout(onTimer, 0);
  setImmediate(onImmediate);
}

afterEach(() => {
  probing = false;
  vi.restoreAllMocks();
});

function useFakeClock() {
  clock = 0;
  turns = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
}

interface Call {
  index: number;
  turn: number;
  start: number;
}

/** 每项的耗时由 costs 给出；记下每次调用发生在第几轮、开始时假时钟是多少。 */
function makeWork(costs: readonly number[], calls: Call[]) {
  return (item: number, index: number) => {
    calls.push({ index, turn: turns, start: clock });
    clock += costs[index] ?? 0;
    return item * 2;
  };
}

/** 等 runInChunks 结束，最多等 2 秒：代码一直让出却不往下走时，不至于卡住整个判题。 */
async function settle<R>(
  promise: Promise<R>,
): Promise<{ value?: R; error?: unknown; hung?: true }> {
  let timer: NodeJS.Timeout | undefined;
  const hung = new Promise<{ hung: true }>((resolve) => {
    timer = setTimeout(() => resolve({ hung: true }), 2000);
  });
  try {
    return await Promise.race([
      promise.then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      ),
      hung,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** 把拒绝的原因写成一句话 */
function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}：${error.message}` : JSON.stringify(error);
}

/** 按轮次把调用分成「段」：同一段里的项是连续执行的。 */
function slices(calls: readonly Call[], costs: readonly number[]) {
  const result: { from: number; to: number; ms: number }[] = [];
  for (const call of calls) {
    const last = result.at(-1);
    const previous = calls[call.index - 1];
    if (last !== undefined && previous !== undefined && previous.turn === call.turn) {
      last.to = call.index;
      last.ms += costs[call.index] ?? 0;
    } else {
      result.push({ from: call.index, to: call.index, ms: costs[call.index] ?? 0 });
    }
  }
  return result;
}

test('结果与逐项处理相同，单项超出预算时也能处理完', async () => {
  useFakeClock();
  // 中间夹着两项各要 25 毫秒，超过 10 毫秒的预算
  const costs = Array.from({ length: 30 }, (_, index) => (index === 7 || index === 8 ? 25 : 1));
  const items = costs.map((_, index) => index);
  const calls: Call[] = [];
  const outcome = await settle(runInChunks(items, makeWork(costs, calls), { budgetMs: 10 }));

  check(
    outcome.hung !== true,
    '2 秒后 runInChunks 还没结束：单项超出预算时，可能一直在让出却没有处理下一项。先处理一项再看时间',
    '30 项全部处理完',
    `处理了 ${calls.length} 项`,
  );
  check(
    outcome.error === undefined,
    'runInChunks 抛出了错误',
    '正常返回结果',
    describe(outcome.error),
  );
  const expected = items.map((item) => item * 2);
  check(
    JSON.stringify(outcome.value) === JSON.stringify(expected),
    '返回的结果应与 items.map(work) 相同：每项一个结果，顺序不变',
    JSON.stringify(expected),
    JSON.stringify(outcome.value),
  );
  const order = calls.map((call) => call.index);
  check(
    JSON.stringify(order) === JSON.stringify(items),
    '每一项应该按顺序、恰好处理一次',
    `调用 work 的下标依次是 ${items.join(',')}`,
    order.join(','),
  );
});

test('按预算切段：连续执行超过 budgetMs 就让出主线程，没到预算不让出', async () => {
  useFakeClock();
  startProbe();
  const costs = Array.from({ length: 100 }, () => 1); // 100 项，每项 1 毫秒，一共 100 毫秒
  const calls: Call[] = [];
  const outcome = await settle(
    runInChunks(
      costs.map((_, index) => index),
      makeWork(costs, calls),
      { budgetMs: 10 },
    ),
  );
  check(
    outcome.hung !== true && outcome.error === undefined,
    'runInChunks 没有正常结束',
    '100 项全部处理完',
    outcome.hung === true ? '2 秒后还没结束' : describe(outcome.error),
  );

  const parts = slices(calls, costs);
  const longest = parts.reduce((max, part) => (part.ms > max.ms ? part : max));
  check(
    longest.ms <= 11,
    '有一段连续执行超过了预算，中间没有让别的宏任务执行。两种常见原因：await 一个已完成的 Promise（如 await Promise.resolve()）只排了微任务，不算让出；在 Node 里用 MessageChannel 让出也不算，Node 会把接连到达的消息成批连着处理（一批至少 1000 条），中间定时器插不进来。用 setTimeout 排一个宏任务',
    '每段不超过 budgetMs 加一项的耗时（11 毫秒）',
    `第 ${longest.from}～${longest.to} 项连续执行了 ${longest.ms} 毫秒`,
  );
  check(
    parts.length <= 20,
    '让出得太频繁：每次让出都要等一轮事件循环，浏览器里嵌套的 setTimeout 每次至少 4 毫秒。连续执行满 budgetMs 再让出',
    '100 毫秒的计算、10 毫秒的预算，切成 10 段左右（不超过 20 段）',
    `切成了 ${parts.length} 段`,
  );
});

test('取消后不再处理剩下的项，Promise 以 signal.reason 拒绝', async () => {
  useFakeClock();
  const costs = Array.from({ length: 100 }, () => 1);
  const items = costs.map((_, index) => index);
  const reason = new Error('用户点了取消');

  // 已经取消的 signal：一项都不处理
  const aborted = new AbortController();
  aborted.abort(reason);
  const before: Call[] = [];
  const first = await settle(
    runInChunks(items, makeWork(costs, before), { budgetMs: 10, signal: aborted.signal }),
  );
  check(
    before.length === 0,
    '传入的 signal 已经取消了，不应该再处理任何一项',
    '调用 work 0 次',
    `调用了 ${before.length} 次`,
  );
  check(
    first.error === reason,
    '已经取消时，返回的 Promise 应以 signal.reason 拒绝（signal.throwIfAborted() 正好做这件事）',
    '以「用户点了取消」这个错误拒绝',
    first.error === undefined ? '正常返回了结果' : `以 ${describe(first.error)} 拒绝`,
  );

  // 处理到一半时取消：在第一次让出期间调用 abort
  const controller = new AbortController();
  const calls: Call[] = [];
  let doneAtAbort = -1;
  setTimeout(() => {
    doneAtAbort = calls.length;
    controller.abort(reason);
  }, 0);
  const second = await settle(
    runInChunks(items, makeWork(costs, calls), { budgetMs: 10, signal: controller.signal }),
  );
  check(
    doneAtAbort > 0 && doneAtAbort < items.length,
    '这条要求要在第一次让出时取消，但 runInChunks 没有在中途让出（先满足「按预算切段」）',
    '取消时已处理一部分',
    `取消时已处理 ${doneAtAbort === -1 ? 0 : doneAtAbort} 项`,
  );
  check(
    calls.length === doneAtAbort,
    '取消之后还在调用 work：每次让出回来，先检查 signal 是否已经取消',
    `停在取消时的 ${doneAtAbort} 项`,
    `一共处理了 ${calls.length} 项`,
  );
  check(
    second.error === reason,
    '中途取消时，返回的 Promise 应以 signal.reason 拒绝，调用方据此知道结果不完整',
    '以「用户点了取消」这个错误拒绝',
    second.error === undefined ? '正常返回了结果' : `以 ${describe(second.error)} 拒绝`,
  );
});
