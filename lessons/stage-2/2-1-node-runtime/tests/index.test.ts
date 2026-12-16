import { spawn, type ChildProcess } from 'node:child_process';
import { pbkdf2Sync } from 'node:crypto';
import { request } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, test } from 'vitest';
import type * as PoolModule from '../solution/src/pool.ts';
import type * as PredictModule from '../solution/src/predict.ts';
import { check, target, targetFile } from './support.ts';

// ---------- 预测 ----------

const { predictions } = (await import(targetFile('predict.ts'))) as typeof PredictModule;

const answers: Record<PredictModule.Operation, PredictModule.Runner> = {
  readFile: 'threadpool',
  readFileSync: 'main',
  pbkdf2: 'threadpool',
  createHash: 'main',
  dnsLookup: 'threadpool',
  socketData: 'os',
  jsonParse: 'main',
  gzip: 'threadpool',
};

const hints: Record<PredictModule.Operation, string> = {
  readFile: '异步的 fs 方法交给线程池里的线程去读，读完再把回调排回主线程',
  readFileSync: '名字带 Sync 的方法在调用它的线程上读完才返回',
  pbkdf2: '带回调的 crypto.pbkdf2 在线程池里算，算完回调',
  createHash: 'createHash().update().digest() 没有回调，调用返回时哈希已经算好了',
  dnsLookup: 'dns.lookup 调用操作系统的 getaddrinfo，它会一直等到有结果，所以放在线程池里等',
  socketData:
    '已经建立的连接上有没有新数据，由操作系统统一通知（epoll / kqueue / IOCP），不用占一个线程等',
  jsonParse: 'JSON.parse 没有回调，是普通的同步函数',
  gzip: '带回调的 zlib 方法在线程池里压缩',
};

test('判断 8 种操作各由谁执行，全部正确', () => {
  const entries = Object.entries(answers) as [PredictModule.Operation, PredictModule.Runner][];
  const empty = entries.filter(([name]) => predictions[name] === undefined).map(([name]) => name);
  check(
    empty.length === 0,
    `还有 ${empty.length} 项没有填写。按课文「原理」一节的三类，给每项填 'main'、'threadpool' 或 'os'`,
    '8 项都填写',
    `没填的：${empty.join('、')}`,
  );
  const wrong = entries.filter(([name, answer]) => predictions[name] !== answer);
  if (wrong.length > 0) {
    throw new Error(
      `有 ${wrong.length} 项判断得不对，逐项提示：\n` +
        wrong
          .map(([name]) => `  ${name}（你填的是 ${predictions[name]}）：${hints[name]}`)
          .join('\n') +
        `\n期望：8 项全部正确\n实际：对了 ${entries.length - wrong.length} 项`,
    );
  }
});

// ---------- 限流器 ----------

const { createLimiter } = (await import(targetFile('pool.ts'))) as typeof PoolModule;

/** 一个由判题手动结束的任务：记下开始的先后，调用 finish / fail 才结束 */
interface Controlled {
  name: string;
  task: () => Promise<string>;
  started: boolean;
  finish(): void;
  fail(error: unknown): void;
}

function makeTasks(names: readonly string[], startLog: string[]): Controlled[] {
  return names.map((name) => {
    let resolve!: (value: string) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const controlled: Controlled = {
      name,
      started: false,
      task: () => {
        controlled.started = true;
        startLog.push(name);
        return promise;
      },
      finish: () => resolve(`${name} 的结果`),
      fail: (error) => reject(error),
    };
    return controlled;
  });
}

/** 让已经能执行的回调都执行完：限流器在任务结束后补位，中间隔着几个微任务 */
const flush = () => sleep(5);

/** 把 run 的结果收下来，不让拒绝变成没人处理的拒绝；run 同步抛错也记成一种结果 */
interface Outcome {
  value?: string;
  error?: unknown;
  settled: boolean;
  syncThrow?: unknown;
}

function track(run: () => Promise<string>): Outcome {
  const outcome: Outcome = { settled: false };
  try {
    run().then(
      (value) => Object.assign(outcome, { value, settled: true }),
      (error: unknown) => Object.assign(outcome, { error, settled: true }),
    );
  } catch (error) {
    Object.assign(outcome, { syncThrow: error, settled: true });
  }
  return outcome;
}

function describe(value: unknown): string {
  if (value instanceof Error) return `${value.name}：${value.message}`;
  return value === undefined ? '（没有结果）' : JSON.stringify(value);
}

/** 上限是 limit，交 count 个任务后开始了几个。后面几条要求先确认这一点 */
async function startedAfterSubmit(limit: number, count: number): Promise<number> {
  const log: string[] = [];
  const limiter = createLimiter(limit);
  for (const t of makeTasks(
    Array.from({ length: count }, (_, i) => `探测${i}`),
    log,
  )) {
    track(() => limiter.run(t.task));
  }
  await flush();
  return log.length;
}

const NEED_LIMIT = '这条要求要先有排队：先满足「同时执行的任务不超过上限，有空位时立刻补上」';

test('同时执行的任务不超过上限，有空位时立刻补上', async () => {
  const log: string[] = [];
  const limiter = createLimiter(3);
  const tasks = makeTasks(['A', 'B', 'C', 'D', 'E', 'F'], log);
  for (const t of tasks) track(() => limiter.run(t.task));
  await flush();
  check(
    log.length <= 3,
    '上限是 3，一下子交了 6 个任务，超出上限的应该排队，等前面的结束再开始',
    '先开始 3 个',
    `立刻开始了 ${log.length} 个：${log.join('、')}`,
  );
  check(
    log.length === 3,
    '上限是 3，交了 6 个任务，有 3 个位置却没有用满',
    '先开始 3 个',
    `只开始了 ${log.length} 个`,
  );
  tasks[0]!.finish();
  await flush();
  check(
    log.length === 4,
    '有一个任务结束了，空出的位置应该马上给排队的下一个',
    '一个结束后，一共开始 4 个',
    `一共开始了 ${log.length} 个`,
  );
  tasks[1]!.fail(new Error('任务失败'));
  await flush();
  check(
    log.length === 5,
    '任务失败也要让出位置：在 finally 里减少计数并开始下一个',
    '又有一个失败结束后，一共开始 5 个',
    `一共开始了 ${log.length} 个`,
  );

  // 上限 1：A 结束后的几个微任务里陆续交来新任务。排队的 B 被叫到、还没真正开始时，新任务不能直接占位
  const raceLog: string[] = [];
  const single = createLimiter(1);
  const [first, queued, ...late] = makeTasks(
    ['A', 'B', ...Array.from({ length: 8 }, (_, i) => `C${i + 1}`)],
    raceLog,
  );
  track(() => single.run(first!.task));
  track(() => single.run(queued!.task));
  await flush();
  first!.finish();
  let tick = Promise.resolve();
  for (const t of late) {
    tick = tick.then(() => {
      track(() => single.run(t.task));
    });
  }
  await flush();
  const running = raceLog.slice(1);
  check(
    running.length === 1,
    '上限是 1，A 结束时把位置交给了排队的 B；在 B 真正开始之前又交来了新任务，新任务应该排在 B 后面。' +
      '先减计数、再唤醒排队的任务，中间就有一段计数没算上 B，新来的 run 会趁机直接占位：位置要在唤醒前直接交给 B',
    'A 结束后只有 B 在执行',
    `A 结束后同时在执行 ${running.length} 个：${running.join('、')}`,
  );
});

test('排队的任务按提交的先后开始', async () => {
  check((await startedAfterSubmit(2, 5)) === 2, NEED_LIMIT, '上限 2 时先开始 2 个', '没有排队');
  const log: string[] = [];
  const limiter = createLimiter(2);
  const [a, b, c, d, e] = makeTasks(['A', 'B', 'C', 'D', 'E'], log);
  for (const t of [a, b, c, d, e]) track(() => limiter.run(t!.task));
  await flush();
  b!.finish(); // 后开始的先结束，空位仍应给最早排队的 C
  await flush();
  a!.finish();
  await flush();
  d!.finish();
  await flush();
  check(
    log.join('') === 'ABCDE',
    '空出位置时，应该开始排队最久的那个任务（先来先做），而不是最后交进来的',
    '开始的先后是 A、B、C、D、E',
    `开始的先后是 ${log.join('、')}`,
  );
});

test('某个任务失败（包括同步抛错）不影响后面的任务', async () => {
  const log: string[] = [];
  const limiter = createLimiter(1);
  const [a, , c] = makeTasks(['A', 'B', 'C'], log);
  const failure = new Error('A 失败了');
  const syncError = new Error('B 同步抛错');
  const outA = track(() => limiter.run(a!.task));
  const outB = track(() =>
    limiter.run(() => {
      log.push('B');
      throw syncError;
    }),
  );
  const outC = track(() => limiter.run(c!.task));
  await flush();
  a!.fail(failure);
  await flush();
  c!.finish();
  await flush();

  check(
    outA.error === failure,
    'A 失败时，run 返回的 Promise 应以 A 的错误拒绝，调用方才知道出了什么错',
    '以「A 失败了」拒绝',
    outA.settled ? describe(outA.value ?? outA.error) : '一直没有结束',
  );
  check(
    outB.syncThrow === undefined,
    '任务同步抛错时，run 自己同步抛出了错误。run 应该总是返回 Promise，错误放进 Promise 里',
    'run 返回一个以「B 同步抛错」拒绝的 Promise',
    `run 直接抛出了 ${describe(outB.syncThrow)}`,
  );
  check(
    outB.error === syncError,
    '任务同步抛错时，run 返回的 Promise 应以这个错误拒绝',
    '以「B 同步抛错」拒绝',
    outB.settled ? describe(outB.value ?? outB.error) : '一直没有结束',
  );
  check(
    outC.value === 'C 的结果',
    'A、B 失败后，排在后面的 C 应该照常执行并返回结果。常见原因：失败时没有让出位置（计数只在成功时减少）',
    'C 正常返回「C 的结果」',
    !c!.started ? 'C 一直没有开始' : describe(outC.value ?? outC.error),
  );
});

test('取消排队中的任务：它不会执行，Promise 以 signal.reason 拒绝；已经开始的不受影响', async () => {
  check((await startedAfterSubmit(1, 3)) === 1, NEED_LIMIT, '上限 1 时先开始 1 个', '没有排队');
  const log: string[] = [];
  const limiter = createLimiter(1);
  const [a, b, c, d] = makeTasks(['A', 'B', 'C', 'D'], log);
  const reason = new Error('用户关掉了页面');
  const controllerA = new AbortController();
  const controllerB = new AbortController();
  const already = AbortSignal.abort(reason);

  const outA = track(() => limiter.run(a!.task, { signal: controllerA.signal }));
  const outB = track(() => limiter.run(b!.task, { signal: controllerB.signal }));
  const outC = track(() => limiter.run(c!.task));
  const outD = track(() => limiter.run(d!.task, { signal: already }));
  await flush();

  check(
    outD.error === reason && !d!.started,
    '传入的 signal 已经取消了：任务不应该执行，run 应立刻以 signal.reason 拒绝',
    '任务没有执行，以「用户关掉了页面」拒绝',
    d!.started ? '任务执行了' : outD.settled ? describe(outD.value ?? outD.error) : '一直没有结束',
  );

  controllerB.abort(reason);
  await flush();
  check(
    outB.error === reason,
    '排队中的任务被取消时，run 应该马上以 signal.reason 拒绝，不用等前面的任务结束',
    '以「用户关掉了页面」拒绝',
    outB.settled ? describe(outB.value ?? outB.error) : '还没有结束',
  );

  controllerA.abort(reason);
  await flush();
  check(
    !c!.started,
    '已经开始的任务被取消时，它还在执行（比如线程池里的哈希停不下来），位置不能提前让出',
    'A 结束前 C 不开始',
    'A 还没结束，C 已经开始了',
  );
  a!.finish();
  await flush();
  check(
    outA.value === 'A 的结果',
    '已经开始的任务不受取消影响，应照常返回结果',
    'A 返回「A 的结果」',
    outA.settled ? describe(outA.value ?? outA.error) : '一直没有结束',
  );
  check(
    log.join('') === 'AC',
    '被取消的任务不应该执行，空出的位置给下一个没取消的任务',
    '执行过的任务依次是 A、C',
    `执行过的任务依次是 ${log.join('、')}`,
  );
  c!.finish();
  await flush();
  check(
    outC.value === 'C 的结果',
    '排在被取消的任务后面的 C 应该照常执行并返回结果',
    'C 返回「C 的结果」',
    outC.settled ? describe(outC.value ?? outC.error) : '一直没有结束',
  );
});

// ---------- 服务 ----------

interface StartedServer {
  port: number;
  requests: number;
  child: ChildProcess;
}

const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
});

/** 在子进程里启动被测的服务，线程池固定为 4 个线程 */
async function startServer(iterations: number): Promise<StartedServer> {
  const child = spawn(process.execPath, [join(import.meta.dirname, 'fixtures', 'serve.ts')], {
    env: {
      ...process.env,
      LESSON_TARGET: target,
      ITERATIONS: String(iterations),
      UV_THREADPOOL_SIZE: '4',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.push(child);
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const server: StartedServer = { port: 0, requests: 0, child };
  const lines = createInterface({ input: child.stdout });
  const ready = new Promise<void>((resolve, reject) => {
    lines.on('line', (line) => {
      if (line === 'request') server.requests += 1;
      const match = /^port (\d+)$/.exec(line);
      if (match) {
        server.port = Number(match[1]);
        resolve();
      }
    });
    child.on('exit', () => reject(new Error(stderr)));
  });
  const limit = sleep(10_000).then(() => {
    throw new Error('10 秒内没有开始监听');
  });
  try {
    await Promise.race([ready, limit]);
  } catch (error) {
    throw new Error(
      `server.ts 里的服务没能在独立的 node 进程里启动。先用 node 直接运行自己的代码，确认没有报错\n` +
        `期望：服务开始监听\n实际：${summarize(error instanceof Error ? error.message : String(error))}`,
      { cause: error },
    );
  }
  return server;
}

/** 从子进程的错误输出里挑出错误信息和出错位置，不把 Node 内部的堆栈整段贴出来 */
function summarize(stderr: string): string {
  const lines = stderr.split('\n').map((line) => line.trim());
  const message = lines.find((line) => /^\w*Error\b|Error \[|^Error:/.test(line));
  const where = lines.find((line) => line.includes(target) || line.startsWith('file://'));
  return (
    [message, where].filter(Boolean).join('\n') || stderr.trim().split('\n').slice(0, 3).join('\n')
  );
}

function call(
  port: number,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) });
        } catch {
          resolve({ status: res.statusCode ?? 0, json: text });
        }
      });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

test('密码哈希接口算出的结果正确', async () => {
  const server = await startServer(1000);
  const { status, json } = await call(server.port, 'POST', '/api/password', {
    password: '正确的马',
  });
  const result = json as { salt?: string; iterations?: number; hash?: string };
  check(
    status === 200 && typeof result.salt === 'string' && typeof result.hash === 'string',
    'POST /api/password 应返回 200 和 { salt, iterations, hash }',
    '200，带 salt、iterations、hash',
    `${status}：${JSON.stringify(json)}`,
  );
  const expected = pbkdf2Sync(
    '正确的马',
    Buffer.from(result.salt!, 'hex'),
    result.iterations ?? 1000,
    32,
    'sha256',
  ).toString('hex');
  check(
    result.hash === expected,
    '返回的哈希和用同样的盐、迭代次数重新算出来的不一致',
    expected,
    String(result.hash),
  );
});

/** 让一次哈希在本机大约花 120 毫秒：机器快慢不同，迭代次数按实测换算 */
function calibrate(): number {
  const sample = 50_000;
  const start = performance.now();
  pbkdf2Sync('calibrate', 'salt', sample, 32, 'sha256');
  const ms = Math.max(performance.now() - start, 0.5);
  return Math.min(Math.max(Math.round((sample * 120) / ms), sample), 5_000_000);
}

test('哈希请求占满时，读小文件的接口仍然先完成', async () => {
  const server = await startServer(calibrate());
  let hashesDone = 0;
  const hashes = Array.from({ length: 8 }, (_, index) =>
    call(server.port, 'POST', '/api/password', { password: `密码${index}` }).then((response) => {
      hashesDone += 1;
      return response;
    }),
  );
  // 等 8 个哈希请求都到了服务端，再发读文件的请求
  while (server.requests < 8) await sleep(5);
  await sleep(30);
  const profile = await call(server.port, 'GET', '/api/profile');
  const doneBeforeProfile = hashesDone;
  const results = await Promise.all(hashes);

  check(
    profile.status === 200,
    'GET /api/profile 应返回 200 和文件内容',
    '200',
    `${profile.status}：${JSON.stringify(profile.json)}`,
  );
  check(
    results.every((result) => result.status === 200),
    '8 个哈希请求都应该成功',
    '都返回 200',
    results.map((result) => result.status).join('、'),
  );
  check(
    doneBeforeProfile <= 1,
    doneBeforeProfile > 5
      ? '读文件比不限流时排得还靠后：它是不是也交给了执行器，排在 8 个哈希后面？' +
          '执行器只用来管哈希，读个人资料直接调用 readFile，线程池留出的空位才轮得到它'
      : '线程池只有 4 个线程，8 个哈希把它们全占了，读文件只能排在后面。' +
          '用 createLimiter 限制同时进行的哈希数（比如 2 个），给读文件留出空位；执行器要在 createPasswordHasher 里、返回的函数外面创建，所有请求共用一个',
    '读文件的请求先完成，完成时最多有 1 个哈希已经结束',
    `读文件的请求完成时，已经有 ${doneBeforeProfile} 个哈希结束了`,
  );
});
