import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, test } from 'vitest';
import type * as CommandModule from '../solution/src/run-command.ts';
import type * as PoolModule from '../solution/src/worker-pool.ts';
import type { TaskInput } from './fixtures/task-worker.ts';
import { check, target, targetFile } from './support.ts';

const { createWorkerPool } = (await import(targetFile('worker-pool.ts'))) as typeof PoolModule;
const WORKER = join(import.meta.dirname, 'fixtures', 'task-worker.ts');

const pools: PoolModule.WorkerPool[] = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close().catch(() => {})));
});

function pool(size: number) {
  const created = createWorkerPool({ filename: WORKER, size });
  pools.push(created);
  return created;
}

const run = <T = unknown>(
  p: PoolModule.WorkerPool,
  input: TaskInput,
  options?: PoolModule.RunOptions,
) => p.run<T>(input, options);

/** 把结果收下来，不让拒绝变成没人处理的拒绝；最多等 limitMs */
async function within<T>(
  promise: Promise<T>,
  limitMs: number,
): Promise<{ value?: T; error?: unknown; hung?: true }> {
  const settled = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  return Promise.race([settled, sleep(limitMs, { hung: true as const })]);
}

function describe(outcome: { value?: unknown; error?: unknown; hung?: true }): string {
  if (outcome.hung) return '一直没有结束';
  if ('error' in outcome) {
    const error = outcome.error;
    return error instanceof Error
      ? `以 ${error.name}：${error.message} 拒绝`
      : `以 ${String(error)} 拒绝`;
  }
  return `正常返回 ${JSON.stringify(outcome.value)}`;
}

function counter(tasks: number) {
  const buffer = new SharedArrayBuffer(4 * (2 + tasks));
  const view = new Int32Array(buffer);
  return {
    buffer,
    max: () => Atomics.load(view, 1),
    started: (id: number) => Atomics.load(view, 2 + id) === 1,
  };
}

// ---------- 线程池 ----------

/** 「上限」那条满足了没有：关闭那条的失败说明据此给出不同的提示 */
let limitPassed = false;

/** close-check.ts 输出的结果：每个任务是「拒绝了」「正常完成了」「一直没有结束」或者以非 Error 拒绝 */
interface CloseReport {
  running: string;
  queued: string;
  after: string;
}
const REJECTED = '拒绝了';

const NEED_THREADS = '这条要求要先在工作线程里执行任务：先满足「计算期间主线程延迟保持在低位」';

/** 前提：任务真的在工作线程里执行（主线程的 threadId 是 0） */
async function needWorkerThread(p: PoolModule.WorkerPool): Promise<void> {
  const outcome = await within(run(p, { kind: 'thread' }), 10_000);
  check(
    typeof outcome.value === 'number' && outcome.value > 0,
    NEED_THREADS,
    '任务在工作线程里执行',
    outcome.value === 0 ? '任务在主线程上执行' : describe(outcome),
  );
}

test('计算期间主线程延迟保持在低位', async () => {
  const p = pool(1);
  let ticks = 0;
  const timer = setInterval(() => (ticks += 1), 10);
  const outcome = await within(run(p, { kind: 'echo', value: 'ok', waitMs: 600 }), 20_000);
  clearInterval(timer);
  check(
    outcome.value === 'ok',
    '一个占用 600 毫秒的任务应该正常返回结果',
    "返回 'ok'",
    describe(outcome),
  );
  check(
    ticks >= 10,
    '任务执行期间，主线程上每 10 毫秒一次的定时器几乎没有机会执行：计算还在主线程上。用 new Worker 开工作线程，把任务用 postMessage 交给它',
    '600 毫秒里定时器至少执行 10 次',
    `只执行了 ${ticks} 次`,
  );
});

test('同时运行的任务数不超过上限，也能用满上限', async () => {
  const p = pool(2);
  await needWorkerThread(p);
  const count = counter(6);
  const outcomes = await within(
    Promise.all(
      Array.from({ length: 6 }, (_, id) =>
        run(p, { kind: 'wait', ms: 150, id, counter: count.buffer }),
      ),
    ),
    20_000,
  );
  check(
    !outcomes.hung && !('error' in outcomes),
    '6 个任务应该都正常完成',
    '都完成',
    describe(outcomes),
  );
  check(
    count.max() <= 2,
    '上限是 2，同时在算的任务超过了 2 个：线程数要封顶，多出来的任务排队',
    '同时最多 2 个',
    `同时有 ${count.max()} 个`,
  );
  check(
    count.max() === 2,
    '上限是 2，交了 6 个任务，却从来没有 2 个同时在算：没有空闲线程且线程数没到上限时，要开新线程',
    '有时同时 2 个',
    `最多同时 ${count.max()} 个`,
  );
  limitPassed = true;
});

test('每个任务拿到的是自己的结果', async () => {
  const p = pool(3);
  const values = Array.from({ length: 20 }, (_, index) => `任务 ${index}`);
  const outcome = await within(
    Promise.all(
      values.map((value, index) => run(p, { kind: 'echo', value, waitMs: (index * 7) % 40 })),
    ),
    20_000,
  );
  check(
    JSON.stringify(outcome.value) === JSON.stringify(values),
    '每个 run 应该拿到自己那个任务的结果。常见原因：一个线程同时交了好几个任务，或者回复按到达先后分给了别的任务',
    JSON.stringify(values.slice(0, 4)) + '……',
    describe(outcome),
  );
});

test('任务抛错只让这个任务失败，不影响别的任务', async () => {
  const p = pool(1);
  const failed = await within(run(p, { kind: 'throw', message: '输入格式不对' }), 20_000);
  check(
    failed.error instanceof Error && failed.error.message === '输入格式不对',
    '任务在工作线程里抛错时，run 应该以一个带同样说明的 Error 拒绝',
    '以「输入格式不对」拒绝',
    describe(failed),
  );
  const next = await within(run(p, { kind: 'echo', value: '下一个' }), 20_000);
  check(
    next.value === '下一个',
    '前一个任务出错后，下一个任务应该照常完成',
    "返回 '下一个'",
    describe(next),
  );
});

test('工作线程崩溃后，线程池补上新线程，后面的任务照常完成', async () => {
  const p = pool(1);
  await needWorkerThread(p);
  const crashed = run(p, { kind: 'crash' });
  const queued = run(p, { kind: 'echo', value: '排在后面' });
  const first = await within(crashed, 3000);
  check(
    first.error instanceof Error,
    '工作线程中途退出（这里是 process.exit），手上的任务应该以 Error 拒绝。监听 worker 的 exit 事件',
    '以 Error 拒绝',
    describe(first),
  );
  const second = await within(queued, 5000);
  check(
    second.value === '排在后面',
    '线程崩溃后，排在后面的任务应该交给一个新开的线程完成：线程少了一个，有排队的任务就补上',
    "返回 '排在后面'",
    describe(second),
  );
});

test('取消排队中的任务不再执行，取消正在算的任务立刻结束', async () => {
  const p = pool(1);
  await needWorkerThread(p);
  const count = counter(3);
  const reason = new Error('用户点了停止');
  const runningController = new AbortController();
  const queuedController = new AbortController();
  const running = run(
    p,
    { kind: 'wait', ms: 10_000, id: 0, counter: count.buffer },
    { signal: runningController.signal },
  );
  const queued = run(
    p,
    { kind: 'wait', ms: 10, id: 1, counter: count.buffer },
    { signal: queuedController.signal },
  );
  const after = run(p, { kind: 'wait', ms: 10, id: 2, counter: count.buffer });
  const deadline = performance.now() + 10_000;
  while (!count.started(0) && performance.now() < deadline) await sleep(10);

  queuedController.abort(reason);
  const cancelledQueued = await within(queued, 2000);
  check(
    cancelledQueued.error === reason,
    '排队中的任务被取消，run 应该马上以 signal.reason 拒绝',
    '以「用户点了停止」拒绝',
    describe(cancelledQueued),
  );

  const start = performance.now();
  runningController.abort(reason);
  const cancelledRunning = await within(running, 5000);
  check(
    cancelledRunning.error === reason && performance.now() - start < 4000,
    '正在算的任务被取消，run 应该很快以 signal.reason 拒绝，而不是等它算完（它要算 10 秒）。JavaScript 的计算没法从外面打断，只能 terminate 这个线程',
    '很快以「用户点了停止」拒绝',
    describe(cancelledRunning),
  );
  const rest = await within(after, 10_000);
  check(
    rest.value === 2 && !count.started(1),
    '取消之后，被取消的排队任务不应该再执行，后面没取消的任务应该照常完成（结束了一个线程，要补上新的）',
    '任务 1 没有执行，任务 2 返回 2',
    `任务 1 ${count.started(1) ? '执行了' : '没有执行'}，任务 2 ${describe(rest)}`,
  );
});

test('关闭时拒绝没完成的任务，关闭后没有残留线程，进程能自己退出', async () => {
  const child = spawn(process.execPath, [join(import.meta.dirname, 'fixtures', 'close-check.ts')], {
    env: { ...process.env, LESSON_TARGET: target },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  let exitCode: number | null | undefined;
  const exited = new Promise<void>((resolve) =>
    child.on('exit', (code) => {
      exitCode = code;
      resolve();
    }),
  );
  const reported = new Promise<void>((resolve) =>
    child.stdout.on('data', () => stdout.includes('\n') && resolve()),
  );
  // 夹具自己最多等 3 秒多就会输出结果；输出以后，正确的写法几十毫秒内就退出
  await Promise.race([reported, exited, sleep(15_000)]);
  if (exitCode === undefined) await Promise.race([exited, sleep(3000)]);
  const exitedByItself = exitCode !== undefined;
  if (!exitedByItself) child.kill('SIGKILL');
  let report: CloseReport | undefined;
  try {
    report = JSON.parse(stdout.split('\n')[0] ?? '') as CloseReport;
  } catch {
    // 没有输出结果，下面会报出来
  }
  check(
    report !== undefined,
    '检查用的进程关闭线程池时出错了，没有输出结果',
    '输出两个任务的结果',
    `退出码 ${String(exitCode)}，${stderr.trim().split('\n')[0] || '没有错误输出'}`,
  );
  const { running, queued, after } = report!;
  check(
    running === REJECTED && queued === REJECTED,
    'close() 时，正在算的和排队中的任务都应该以 Error 拒绝，调用方才不会一直等下去',
    '两个任务都被拒绝',
    `正在算的任务${running}，排队的任务${queued}` +
      (queued === '正常完成了'
        ? limitPassed
          ? '（close() 要先清空排队的任务，并标记已关闭；不然线程退出后，排队的任务又被派给新线程）'
          : '（线程池只有 1 个线程，排队的任务却开始执行了：先满足「同时运行的任务数不超过上限」）'
        : ''),
  );
  check(
    after === REJECTED,
    'close() 之后再交任务，run 应该直接拒绝，而不是又开一个新线程',
    '拒绝',
    after,
  );
  check(
    exitedByItself,
    'close() 之后进程一直不退出：还有工作线程活着。close() 里要 terminate 所有线程，关闭后的 run 也不能再开新线程',
    '进程自己退出',
    '输出结果 3 秒后还没有退出',
  );
});

test('大数组用转移交给工作线程，而不是复制一份', async () => {
  const p = pool(1);
  await needWorkerThread(p);
  const size = 8 * 1024 * 1024;
  const buffer = new Uint8Array(size).fill(3).buffer;
  const outcome = await within(
    run<{ length: number; sum: number }>(p, { kind: 'sum', buffer }, { transfer: [buffer] }),
    20_000,
  );
  check(
    outcome.value?.length === size && outcome.value.sum === size * 3,
    '工作线程应该收到完整的 8 MB 数据并算出和',
    `长度 ${size}，和 ${size * 3}`,
    describe(outcome),
  );
  check(
    buffer.byteLength === 0,
    '交出去的 ArrayBuffer 在主线程这一侧还能用，说明它被复制了一份。把 options.transfer 作为 postMessage 的第二个参数，转移后这一侧的 byteLength 变成 0',
    '转移后主线程这一侧的 byteLength 是 0',
    `还是 ${buffer.byteLength}`,
  );
});

// ---------- 子进程 ----------

/** 用到时才导入：这样线程池那几步的快照不用带上起始版本的 run-command.ts */
const loadRunCommand = async () =>
  ((await import(targetFile('run-command.ts'))) as typeof CommandModule).runCommand;
const FIXTURES = join(import.meta.dirname, 'fixtures');
const tempDir = mkdtempSync(join(tmpdir(), 'lesson-2-17-'));
const leftovers: number[] = [];
/** late-output.ts 的孙进程在命令退出后写的那一行 */
const LATE_LINE = '命令退出以后才写的一行';

afterAll(() => {
  // 无论学习者的代码对不对，判题结束时都不留下夹具开出的进程
  for (const pid of leftovers) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // 已经结束了
    }
  }
  rmSync(tempDir, { recursive: true, force: true });
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** 读夹具写下的进程号，记进 leftovers，判题结束时统一清理 */
function readPids(pidFile: string): number[] {
  try {
    const pids = readFileSync(pidFile, 'utf8').split(' ').map(Number);
    leftovers.push(...pids);
    return pids;
  } catch {
    return []; // 命令没能启动，调用处会报出来
  }
}

/** 等这些进程结束，最多等 5 秒；返回还活着的 */
async function survivors(pids: number[]): Promise<number[]> {
  const deadline = performance.now() + 5000;
  while (pids.some(alive) && performance.now() < deadline) await sleep(50);
  return pids.filter(alive);
}

const OWNER = String(process.pid);

test('命令超时或自己退出后，它开出的子孙进程都不留下', async () => {
  const runCommand = await loadRunCommand();
  const pidFile = join(tempDir, 'pids.txt');
  const outcome = await within(
    runCommand(process.execPath, [join(FIXTURES, 'stubborn.ts'), pidFile, OWNER], {
      timeoutMs: 500,
      maxOutputBytes: 100_000,
    }),
    4000,
  );
  const pids = readPids(pidFile);
  check(
    outcome.value?.timedOut === true,
    '命令会一直运行，500 毫秒后应该被结束，结果里 timedOut 为 true。它忽略 SIGTERM，要发 SIGKILL；给负的进程号发信号时，命令要用 spawn 加 detached 启动（execFile、exec 不支持 detached，负的进程号找不到进程组）',
    '500 毫秒后结束，timedOut 为 true',
    describe(outcome),
  );
  const remaining = await survivors(pids);
  check(
    pids.length === 2 && remaining.length === 0,
    '命令超时后，它开出的孙进程还活着：只结束命令本身，它的子进程会留下来。用 detached 让命令成为新进程组的组长，结束时给负的进程号发信号，整组结束',
    '命令和它开出的进程都已结束',
    pids.length === 2 ? `还活着的进程号：${remaining.join('、')}` : '没有读到进程号',
  );

  const exitFile = join(tempDir, 'exit-pids.txt');
  const exited = await within(
    runCommand(process.execPath, [join(FIXTURES, 'stubborn.ts'), exitFile, OWNER, '--exit'], {
      timeoutMs: 10_000,
      maxOutputBytes: 100_000,
    }),
    5000,
  );
  const exitPids = readPids(exitFile);
  check(
    exited.value?.exitCode === 0,
    '命令开了一个孙进程后自己马上退出了，runCommand 应该正常返回，退出码 0',
    '退出码 0',
    exited.value ? `退出码 ${String(exited.value.exitCode)}` : describe(exited),
  );
  const orphans = await survivors(exitPids.slice(1));
  check(
    exitPids.length === 2 && orphans.length === 0,
    '命令自己退出了，它开出的孙进程还在后台运行：命令退出时（exit 事件）也要给整个进程组发 SIGKILL，不能只在超时、取消时清理',
    '孙进程已结束',
    exitPids.length === 2 ? `还活着的孙进程：${orphans.join('、')}` : '没有读到进程号',
  );
});

test('命令退出后输出收全，有进程一直占着输出也能按时返回', async () => {
  const pidFile = join(tempDir, 'late-pid.txt');
  const outcome = await within(
    (await loadRunCommand())(process.execPath, [join(FIXTURES, 'late-output.ts'), pidFile, OWNER], {
      timeoutMs: 10_000,
      maxOutputBytes: 100_000,
    }),
    4000,
  );
  // 孙进程离开了进程组，被测代码清理不到，判题自己结束它
  for (const pid of readPids(pidFile)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // 已经结束了
    }
  }
  check(
    !outcome.hung,
    '命令自己很快就退出了，但它开出的一个进程离开了进程组（detached），一直拿着输出管道，close 永远等不到。命令退出后限时等输出关闭（比如 500 毫秒），到时间 destroy 标准输出和标准错误的流，再交结果',
    '几秒内返回',
    '4 秒后还没有返回',
  );
  const stdout = outcome.value?.stdout ?? '';
  check(
    stdout.includes(LATE_LINE),
    '命令退出以后，输出管道里又来了一行（命令开出的进程写的）。exit 时输出可能还没收完：等 close（输出管道都关闭）或者限时等到的那一刻再交结果，不要在 exit 时就交',
    `输出里有「${LATE_LINE}」`,
    outcome.value ? `输出是 ${JSON.stringify(stdout)}` : describe(outcome),
  );
});

test('参数里的特殊字符原样传给命令，不被当成命令执行', async () => {
  const args = [
    'hello; echo 多出来的一行',
    '$(echo 替换)',
    '`echo 反引号`',
    `单'双"引号`,
    '*',
    '--flag',
  ];
  const outcome = await within(
    (await loadRunCommand())(process.execPath, [join(FIXTURES, 'print-args.ts'), ...args], {
      timeoutMs: 10_000,
      maxOutputBytes: 100_000,
    }),
    15_000,
  );
  const expected = JSON.stringify(args);
  check(
    outcome.value?.stdout.trim() === expected && outcome.value.exitCode === 0,
    '命令收到的参数和传进去的不一样，或者多出了别的输出：参数被 shell 解释了。用 spawn / execFile 直接运行，不要把参数拼成一行交给 shell',
    `输出 ${expected}，退出码 0`,
    outcome.value
      ? `输出 ${outcome.value.stdout.trim() || '（空）'}，退出码 ${outcome.value.exitCode}`
      : describe(outcome),
  );
});

test('输出超过上限时停止收集并结束命令', async () => {
  const outcome = await within(
    (await loadRunCommand())(process.execPath, [join(FIXTURES, 'flood.ts'), OWNER], {
      timeoutMs: 10_000,
      maxOutputBytes: 100_000,
    }),
    15_000,
  );
  const result = outcome.value;
  check(
    result?.truncated === true &&
      Buffer.byteLength(result.stdout) <= 100_000 &&
      result.stdout.length > 0,
    '命令不停地输出，收到 100000 字节后应该停止收集、结束命令，结果里 truncated 为 true',
    '收到的输出不超过 100000 字节，truncated 为 true',
    result
      ? `收到 ${Buffer.byteLength(result.stdout)} 字节，truncated 为 ${String(result.truncated)}，timedOut 为 ${String(result.timedOut)}`
      : describe(outcome),
  );
  check(
    result?.timedOut === false,
    '命令是到了 10 秒的时间上限才结束的：超过输出上限时就该结束它，不用等超时',
    '超过上限时就结束，timedOut 为 false',
    'timedOut 为 true',
  );
});
