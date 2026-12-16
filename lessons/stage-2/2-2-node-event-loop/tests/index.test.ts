import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, test } from 'vitest';
// 预测题运行的是课程里的原版代码：学习者改了自己那份 snippets.ts 也不影响判题
import * as snippets from '../solution/src/snippets.ts';
import type * as MonitorModule from '../solution/src/loop-monitor.ts';
import type * as PredictModule from '../solution/src/predict.ts';
import type * as ServerModule from '../solution/src/server.ts';
import { check, target, targetFile } from './support.ts';

// ---------- 预测 ----------

const { predictions } = (await import(targetFile('predict.ts'))) as typeof PredictModule;

type Name = 'snippet1' | 'snippet2' | 'snippet3';
const SNIPPETS_FILE = join(import.meta.dirname, '..', 'solution', 'src', 'snippets.ts');

/** 真的运行一段代码，记下打印的先后。等到不再有新的打印（最多 2 秒）。 */
async function run(name: Name): Promise<string[]> {
  const printed: string[] = [];
  snippets[name]((text) => printed.push(text), SNIPPETS_FILE);
  const deadline = performance.now() + 2000;
  let count = -1;
  while (performance.now() < deadline && count !== printed.length) {
    count = printed.length;
    await sleep(count === 0 ? 20 : 50);
  }
  return printed;
}

const cases: { name: Name; requirement: string; hint: string }[] = [
  {
    name: 'snippet1',
    requirement: '预测第 1 段的输出顺序：读文件回调里的同步代码和四种异步回调',
    hint: '一个回调执行完，先清空 nextTick 队列，再清空微任务队列；读文件的回调在 poll 阶段，接下来是 check 阶段（setImmediate），定时器要等下一轮',
  },
  {
    name: 'snippet2',
    requirement: '预测第 2 段的输出顺序：两个 setImmediate 之间的 nextTick 和 Promise',
    hint: '每执行完一个 setImmediate 回调，都先清空 nextTick 队列和微任务队列，再执行下一个；定时器在下一轮的 timers 阶段',
  },
  {
    name: 'snippet3',
    requirement: '预测第 3 段的输出顺序：nextTick 和 Promise 互相排队',
    hint: 'nextTick 队列整个清空后才清空微任务队列；清空微任务时新排的 nextTick，要等这一轮微任务都执行完，再回到 nextTick 队列',
  },
];

for (const { name, requirement, hint } of cases) {
  test(requirement, async () => {
    const actual = await run(name);
    const predicted = predictions[name];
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

// ---------- 事件循环监控 ----------

const { createLoopMonitor } = (await import(targetFile('loop-monitor.ts'))) as typeof MonitorModule;

const monitors: MonitorModule.LoopMonitor[] = [];
afterEach(() => {
  for (const monitor of monitors.splice(0)) monitor.stop();
});

/** 创建一个监控，记下每次上报 */
function watch(options: Partial<MonitorModule.LoopMonitorOptions> = {}) {
  const events: MonitorModule.BlockedEvent[] = [];
  const monitor = createLoopMonitor({
    resolutionMs: 10,
    thresholdMs: 100,
    onBlocked: (event) => events.push(event),
    ...options,
  });
  monitors.push(monitor);
  return { monitor, events };
}

/** 同步地占住主线程 ms 毫秒：这段时间里任何定时器、I/O 回调都执行不了 */
function block(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // 空转
  }
}

const describeEvents = (events: readonly MonitorModule.BlockedEvent[]) =>
  events.length === 0
    ? '没有上报'
    : `上报了 ${events.length} 次，时长分别是 ${events
        .slice(0, 3)
        .map((e) => `${Math.round(e.durationMs)} 毫秒`)
        .join('、')}${events.length > 3 ? '……' : ''}`;

const NEED_DETECT =
  '这条要求要先能发现阻塞：先满足「阻塞 200 毫秒会触发一次 onBlocked，报告的时长大致正确」';

/** 前提：阻塞 200 毫秒时能上报 */
async function detectsBlock(): Promise<boolean> {
  const { monitor, events } = watch();
  await sleep(40);
  block(200);
  await sleep(60);
  monitor.stop();
  return events.length > 0;
}

test('阻塞 200 毫秒会触发一次 onBlocked，报告的时长大致正确', async () => {
  const { events } = watch();
  await sleep(50);
  block(200);
  await sleep(60);
  check(
    events.length === 1,
    '主线程被同步代码占住 200 毫秒（阈值 100 毫秒），onBlocked 应该恰好调用一次。没有上报时，先确认有一个每 resolutionMs 执行一次的定时器，比较它实际执行的时间和本该执行的时间',
    '上报 1 次',
    describeEvents(events),
  );
  const duration = events[0]!.durationMs;
  check(
    duration >= 150 && duration <= 2000,
    'durationMs 应该大约是主线程被占住的时长，单位是毫秒。用「实际执行的时间 − 本该执行的时间」估算',
    '150～2000 毫秒之间（阻塞了 200 毫秒）',
    `${duration} 毫秒`,
  );
});

test('一次长阻塞只上报一次，两次分开的阻塞各上报一次', async () => {
  const { events } = watch();
  await sleep(50);
  block(500);
  await sleep(200);
  check(
    events.length === 1,
    '主线程被占住 500 毫秒，这是一次阻塞，之后主线程已经空闲了 200 毫秒，不应该再报。常见原因：每次都拿直方图的最大值和阈值比，而最大值在 reset 之前一直留着',
    '一共上报 1 次',
    describeEvents(events),
  );
  block(200);
  await sleep(60);
  check(
    events.length === 2,
    '隔了一段时间又被占住 200 毫秒，这是新的一次阻塞，应该再上报一次',
    '一共上报 2 次',
    describeEvents(events),
  );
});

test('空闲时不误报', async () => {
  check(await detectsBlock(), NEED_DETECT, '阻塞 200 毫秒时能上报', '没有上报');
  // 阈值放宽到 300 毫秒：机器很忙时，空闲的进程也可能偶尔被操作系统晚调度几十毫秒
  const { events } = watch({ thresholdMs: 300 });
  for (let round = 0; round < 6; round += 1) {
    await sleep(80);
    block(30); // 30 毫秒的同步计算远没有达到阈值
  }
  await sleep(100);
  check(
    events.length === 0,
    '主线程大部分时间空闲，偶尔有 30 毫秒的计算，都没有达到 300 毫秒的阈值，不应该上报。检查比较的是不是「晚了多久」而不是「两次执行间隔多久」，以及有没有用 thresholdMs 判断',
    '不上报',
    describeEvents(events),
  );
});

test('stop() 后不再上报，监控本身不阻止进程退出', async () => {
  check(await detectsBlock(), NEED_DETECT, '阻塞 200 毫秒时能上报', '没有上报');
  const { monitor, events } = watch();
  await sleep(30);
  monitor.stop();
  block(200);
  await sleep(60);
  check(
    events.length === 0,
    '调用 stop() 之后被阻塞，不应该再上报：stop() 里要清掉定时器',
    '不上报',
    describeEvents(events),
  );

  // 只创建监控、不调用 stop() 的进程，应该能自己退出
  const child = spawn(process.execPath, [join(import.meta.dirname, 'fixtures', 'exit-check.ts')], {
    env: { ...process.env, LESSON_TARGET: target },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
  const outcome = await Promise.race([exited, sleep(5000, 'timeout' as const)]);
  if (outcome === 'timeout') child.kill('SIGKILL');
  check(
    outcome !== 'timeout',
    '一个进程只创建了监控、没有别的事要做，却一直不退出：监控的定时器让事件循环一直有事可等。给定时器调用 unref()',
    '进程自己退出',
    '5 秒后还没有退出',
  );
  check(
    outcome === 0,
    '只创建监控的进程报错退出了',
    '退出码 0',
    `退出码 ${String(outcome)}：${stderr.trim().split('\n').slice(0, 3).join(' ')}`,
  );
});

const numbersOf = (snapshot: MonitorModule.LoopSnapshot) =>
  `平均 ${snapshot.meanMs}、P99 ${snapshot.p99Ms}、最大 ${snapshot.maxMs}、利用率 ${snapshot.utilization}`;

test('snapshot() 给出平均、P99、最大延迟和利用率，读出后重新计数', async () => {
  const { monitor } = watch();
  await sleep(50);
  block(300);
  await sleep(30);
  const busy = monitor.snapshot();
  const fields = ['meanMs', 'p99Ms', 'maxMs', 'utilization'] as const;
  check(
    fields.every((field) => typeof busy[field] === 'number' && Number.isFinite(busy[field])),
    'snapshot() 应返回 meanMs、p99Ms、maxMs、utilization 四个数字',
    '四个字段都是有限的数字',
    JSON.stringify(busy),
  );
  check(
    busy.maxMs >= 225 && busy.maxMs <= 3000,
    '刚被阻塞了 300 毫秒，最大延迟应该在 300 毫秒左右。monitorEventLoopDelay 的读数是纳秒，要除以 1e6 换成毫秒',
    '最大延迟 225～3000 毫秒',
    numbersOf(busy),
  );
  check(
    busy.meanMs > 0 &&
      busy.meanMs <= busy.maxMs &&
      busy.p99Ms >= busy.meanMs &&
      busy.p99Ms <= busy.maxMs,
    '平均、P99、最大延迟的大小关系不对：应该是 0 < 平均 ≤ P99 ≤ 最大',
    '0 < 平均 ≤ P99 ≤ 最大',
    numbersOf(busy),
  );
  check(
    busy.utilization > 0.4 && busy.utilization <= 1,
    '这段时间大部分在执行同步代码，事件循环利用率应该很高。用 performance.eventLoopUtilization 算出两次读数之间的利用率',
    '利用率在 0.4～1 之间（约 380 毫秒里有 300 毫秒在执行代码）',
    numbersOf(busy),
  );

  await sleep(300);
  const idle = monitor.snapshot();
  check(
    idle.maxMs < 150,
    '上一次 snapshot() 之后主线程一直空闲，最大延迟应该很小。读出快照后要调用直方图的 reset()，从头计数',
    '最大延迟小于 150 毫秒',
    numbersOf(idle),
  );
  // 直方图的读数含采样间隔本身：不减掉 10 毫秒时，空闲的平均延迟不会低于 10
  check(
    idle.meanMs < 7,
    '上一次 snapshot() 之后主线程一直空闲，平均延迟应该只有一两毫秒。直方图的读数包含采样间隔本身，空闲时约等于 resolutionMs，换算成毫秒后要减掉它',
    '平均延迟小于 7 毫秒（采样间隔是 10 毫秒）',
    numbersOf(idle),
  );
  check(
    idle.utilization < 0.4,
    '上一次 snapshot() 之后主线程一直空闲，利用率应该很低。利用率要算「上次快照到现在」这一段，而不是从进程启动算起',
    '利用率小于 0.4',
    numbersOf(idle),
  );
});

// ---------- 示例服务 ----------

test('示例服务的 /metrics 返回事件循环的快照，每次读出后重新计数', async () => {
  const { createServer } = (await import(targetFile('server.ts'))) as typeof ServerModule;
  const server = createServer({ warn: () => {} });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const metrics = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/metrics`);
    return { status: response.status, text: await response.text() };
  };
  try {
    await metrics();
    await sleep(30);
    block(300);
    await sleep(30);
    const first = await metrics();
    check(
      first.status === 200,
      'GET /metrics 应返回 200 和 snapshot() 的 JSON。在 server.ts 的 createServer 里创建监控，/metrics 返回它的快照',
      '200',
      `${first.status}：${first.text}`,
    );
    const busy = JSON.parse(first.text) as MonitorModule.LoopSnapshot;
    check(
      busy.maxMs >= 225,
      '服务所在的进程刚被阻塞了 300 毫秒，/metrics 里的最大延迟应该反映出来',
      'maxMs 不小于 225',
      first.text,
    );
    await sleep(200);
    const second = JSON.parse((await metrics()).text) as MonitorModule.LoopSnapshot;
    check(
      second.maxMs < 150,
      '两次读 /metrics 之间没有阻塞，第二次的最大延迟应该很小：每次读出后重新计数',
      'maxMs 小于 150',
      JSON.stringify(second),
    );
  } finally {
    server.closeAllConnections(); // fetch 会保持连接，不断开的话 close 要等它们超时
    await new Promise((resolve) => server.close(resolve));
  }
});
