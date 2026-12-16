import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createClient } from 'redis';
import { afterAll, beforeAll, test } from 'vitest';
import { SERVICE_HOOK_TIMEOUT_MS, startRedis, type RedisService } from '@mll/lesson-kit/services';
import {
  closedPort,
  startRedisProxy,
  startSilentServer,
  type RedisProxy,
} from '../dev/redis-proxy.ts';
import type * as CacheModule from '../solution/src/cache.ts';
import type * as LockModule from '../solution/src/lock.ts';
import type * as RateLimiterModule from '../solution/src/rate-limiter.ts';
import type * as RedisModule from '../solution/src/redis.ts';
import {
  call,
  check,
  deferred,
  describeError,
  lessonDir,
  randomPrefix,
  ready,
  settle,
  target,
  targetFile,
  within,
  type AppRedis,
} from './support.ts';

const { createRedis } = (await import(targetFile('src/redis.ts'))) as typeof RedisModule;
const { createRateLimiter } = (await import(
  targetFile('src/rate-limiter.ts')
)) as typeof RateLimiterModule;
const { createCache } = (await import(targetFile('src/cache.ts'))) as typeof CacheModule;
const { acquireLock } = (await import(targetFile('src/lock.ts'))) as typeof LockModule;

type TakeResult = RateLimiterModule.TakeResult;

let service: RedisService;
/** 判题自己看数据用的连接，和被测代码的连接分开 */
let inspector: ReturnType<typeof createClient>;
const opened = new Set<AppRedis>();
const proxies = new Set<RedisProxy>();

beforeAll(async () => {
  service = await startRedis();
  inspector = createClient({ url: service.url });
  inspector.on('error', () => {});
  await inspector.connect();
}, SERVICE_HOOK_TIMEOUT_MS);

afterAll(async () => {
  // 先关掉自己和被测代码的连接，再停 Redis
  for (const client of opened) if (client.isOpen) client.destroy();
  for (const proxy of proxies) await proxy.close();
  if (inspector?.isOpen) await inspector.close();
  await service?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

/** 用被测代码的 createRedis 建一个客户端；判题另挂一个 error 监听，免得断线时判题进程退出 */
function open(url: string): AppRedis {
  let client: AppRedis;
  try {
    client = createRedis(url);
  } catch (error) {
    throw new Error(
      `调用 createRedis 时抛出了错误\n期望：返回一个客户端，在后台连接\n实际：${describeError(error)}`,
      { cause: error },
    );
  }
  client.on('error', () => {});
  opened.add(client);
  return client;
}

async function connected(url = service.url): Promise<AppRedis> {
  const client = open(url);
  await ready(client);
  return client;
}

async function proxy(): Promise<RedisProxy> {
  const created = await startRedisProxy(service.url);
  proxies.add(created);
  return created;
}

const T0 = 1_800_000_000_000;
const show = (r: TakeResult) =>
  `allowed=${r.allowed}、remaining=${r.remaining}、retryAfterMs=${r.retryAfterMs}、unavailable=${r.unavailable}`;
const near = (actual: number, expected: number) => Math.abs(actual - expected) <= 1;

function checkNotFallback(result: TakeResult, situation: string): void {
  check(
    !result.unavailable,
    `${situation}，Redis 正常，take 却返回了 unavailable: true：命令或脚本出错，被当成了「Redis 不可用」。把 catch 里的错误打印出来看看是什么错`,
    'unavailable 为 false，结果来自 Redis',
    show(result),
  );
}

/** 键名没用 keyPrefix 时，几条要求会因为共用同一个桶一起出错：先统一说清这一个原因 */
async function checkKeyPrefix(keyPrefix: string): Promise<void> {
  const keys = await inspector.keys(`${keyPrefix}*`);
  check(
    keys.length > 0,
    `取过令牌之后，Redis 里没有以 keyPrefix（${keyPrefix}）开头的键：键名要用 keyPrefix 加用户编号。写死键名时，不同的限流器共用同一个桶，互相干扰`,
    '至少 1 个以 keyPrefix 开头的键',
    '0 个',
  );
}

test('令牌用完时拒绝，并告诉调用方还要等多久', async () => {
  const client = await connected();
  let now = T0;
  const limiter = createRateLimiter(client, {
    capacity: 5,
    refillPerSecond: 1,
    whenUnavailable: 'deny',
    keyPrefix: randomPrefix('empty'),
    now: () => now,
  });
  const take = () => call('take', () => limiter.take('user_1'));
  const first: TakeResult[] = [];
  for (let i = 0; i < 5; i += 1) first.push(await take());
  for (const result of first) checkNotFallback(result, '容量 5 的桶');
  check(
    first.every((r) => r.allowed) && first.map((r) => r.remaining).join() === '4,3,2,1,0',
    '容量 5、每秒补 1 个的桶，同一时刻连续取 5 次：都应该放行，剩余依次减少',
    '5 次都放行，remaining 依次是 4、3、2、1、0',
    first.map(show).join('；'),
  );
  const sixth = await take();
  check(
    !sixth.allowed && near(sixth.retryAfterMs, 1000),
    '令牌刚用完时再取：应该拒绝，攒够 1 个令牌要等 1 秒',
    'allowed=false、retryAfterMs=1000（误差 1 毫秒以内）',
    show(sixth),
  );
  now += 400;
  const later = await take();
  check(
    !later.allowed && near(later.retryAfterMs, 600),
    '过了 400 毫秒再取：只攒了 0.4 个令牌，还要等 600 毫秒',
    'allowed=false、retryAfterMs=600（误差 1 毫秒以内）',
    show(later),
  );
});

test('时间往前走，令牌按速率补回来，最多补满一桶', async () => {
  const client = await connected();
  const refillPrefix = randomPrefix('refill');
  let now = T0;
  const limiter = createRateLimiter(client, {
    capacity: 5,
    refillPerSecond: 2,
    whenUnavailable: 'deny',
    keyPrefix: refillPrefix,
    now: () => now,
  });
  const take = () => call('take', () => limiter.take('user_1'));
  for (let i = 0; i < 5; i += 1) checkNotFallback(await take(), '容量 5 的桶');
  await checkKeyPrefix(refillPrefix);
  now += 1250;
  const steps = [await take(), await take(), await take()];
  check(
    steps[0]!.allowed &&
      steps[0]!.remaining === 1 &&
      steps[1]!.allowed &&
      steps[1]!.remaining === 0 &&
      !steps[2]!.allowed &&
      near(steps[2]!.retryAfterMs, 250),
    '容量 5、每秒补 2 个，用完后过了 1.25 秒：补回 2.5 个，能再放行 2 次，第 3 次还差半个令牌要等 250 毫秒',
    '放行（剩 1）、放行（剩 0）、拒绝（retryAfterMs=250）',
    steps.map(show).join('；'),
  );
  now += 3_600_000;
  const full = await take();
  check(
    full.allowed && full.remaining === 4,
    '过了 1 小时再取：桶最多装 5 个，补满就不再多补，取走 1 个剩 4 个',
    'allowed=true、remaining=4',
    show(full),
  );
});

test('3 个实例同时收到 100 个请求：只放行桶里有的 10 个', async () => {
  const gate = await proxy();
  const clients = await Promise.all([gate.url, gate.url, gate.url].map((url) => connected(url)));
  const keyPrefix = randomPrefix('shared');
  // 3 个独立的客户端，模拟 3 台服务器上各自的限流器，共用同一个 Redis
  const limiters = clients.map((client) =>
    createRateLimiter(client, {
      capacity: 10,
      refillPerSecond: 0.001,
      whenUnavailable: 'deny',
      keyPrefix,
      now: () => T0,
    }),
  );
  gate.hold();
  const calls = Array.from({ length: 100 }, (_, i) => limiters[i % 3]!.take('user_1'));
  // 等 100 个请求发出的第一条命令都到了代理，再一起交给 Redis
  await gate.waitHeld(100, 5000);
  await settle();
  gate.release();
  const outcome = await within(Promise.all(calls), 10_000);
  check(
    outcome.hung !== true && outcome.error === undefined,
    '100 个请求同时取令牌：每个 take 都应该正常返回',
    '10 秒内全部返回',
    outcome.hung ? '等了 10 秒还有请求没返回' : describeError(outcome.error),
  );
  const results = outcome.value!;
  const allowed = results.filter((r) => r.allowed).length;
  const fallback = results.filter((r) => r.unavailable).length;
  check(
    fallback === 0,
    '100 个请求里有的被当成了「Redis 不可用」：命令或脚本出错了',
    'unavailable 都是 false',
    `${fallback} 个 unavailable 为 true`,
  );
  await checkKeyPrefix(keyPrefix);
  check(
    allowed === 10,
    allowed > 10
      ? '3 个实例共用容量 10 的桶，100 个请求同时到达（判题先拦住它们的命令，凑齐再一起交给 Redis），放行的超过了 10 个：每个请求都先读到满桶、再各自写回。读、算、写要放进一个 Lua 脚本里一次执行'
      : '3 个实例共用容量 10 的桶，100 个请求同时到达，放行的不到 10 个：有请求被错误地拒绝了',
    '放行 10 个、拒绝 90 个',
    `放行 ${allowed} 个、拒绝 ${100 - allowed} 个`,
  );
});

test('每个用户一个键：不同用户互不影响，键在补满之后就过期', async () => {
  const client = await connected();
  const keyPrefix = randomPrefix('keys');
  const limiter = createRateLimiter(client, {
    capacity: 3,
    refillPerSecond: 1,
    whenUnavailable: 'deny',
    keyPrefix,
    now: () => T0,
  });
  for (let i = 0; i < 4; i += 1) await call('take', () => limiter.take('user_a'));
  await checkKeyPrefix(keyPrefix);
  const other = await call('take', () => limiter.take('user_b'));
  checkNotFallback(other, '用户 B 取令牌');
  check(
    other.allowed && other.remaining === 2,
    '用户 A 把自己的 3 个令牌用完后，用户 B 第一次取令牌：B 有自己的桶，不受 A 影响',
    'allowed=true、remaining=2',
    show(other),
  );
  const keys = await inspector.keys(`${keyPrefix}*`);
  const problems: string[] = [];
  for (const key of keys) {
    const ttl = await inspector.pTTL(key);
    if (ttl === -1) problems.push(`${key} 没有过期时间，会永远留在 Redis 里`);
    else if (ttl > 3000)
      problems.push(`${key} 的过期时间是 ${ttl} 毫秒，比补满一桶（3000 毫秒）还长`);
  }
  check(
    problems.length === 0,
    '限流的键要带过期时间：桶补满之后，键不存在和满桶是一回事，留着只占内存。过期时间设成「补满还要多久」',
    `每个键都有过期时间，不超过 3000 毫秒`,
    problems.join('；'),
  );
});

test('Redis 连不上或不回应时，按配置放行或拒绝：连不上的立刻返回，卡住的不超过 timeoutMs', async () => {
  // node-redis 自己对「还没发出去」的命令有 5 秒的默认超时，判题的上限要比它短，才能看出是谁在等
  const timeoutMs = 500;
  const options = (whenUnavailable: 'allow' | 'deny') => ({
    capacity: 5,
    refillPerSecond: 1,
    whenUnavailable,
    timeoutMs,
    keyPrefix: randomPrefix('down'),
  });
  const refused = open(`redis://127.0.0.1:${await closedPort()}`);
  const silent = await startSilentServer();
  const mute = open(silent.url);
  const frozenGate = await proxy();
  const frozen = await connected(frozenGate.url);
  frozenGate.freeze();
  const scenarios = [
    { name: '端口上没有程序监听（连接被拒绝）', client: refused, mode: 'allow', fast: true },
    { name: '端口上没有程序监听（连接被拒绝）', client: refused, mode: 'deny', fast: true },
    { name: '对方接受连接但从不回应', client: mute, mode: 'deny', fast: true },
    { name: '连上之后 Redis 卡住不回', client: frozen, mode: 'allow', fast: false },
  ] as const;
  try {
    const outcomes = await Promise.all(
      scenarios.map((s) =>
        within(createRateLimiter(s.client, options(s.mode)).take('user_1'), timeoutMs * 5),
      ),
    );
    const problems: string[] = [];
    outcomes.forEach((outcome, i) => {
      const s = scenarios[i]!;
      const label = `${s.name}，whenUnavailable 为 ${s.mode}`;
      if (outcome.hung) {
        problems.push(`${label}：等了 ${timeoutMs * 5} 毫秒 take 还没返回，请求卡住了`);
      } else if (outcome.error !== undefined) {
        problems.push(`${label}：take 抛出了错误（${describeError(outcome.error)}），应该返回结果`);
      } else {
        const r = outcome.value!;
        if (r.allowed !== (s.mode === 'allow') || !r.unavailable) {
          problems.push(
            `${label}：应该 allowed=${s.mode === 'allow'}、unavailable=true，实际 ${show(r)}`,
          );
        } else if (s.fast && outcome.ms > timeoutMs / 2) {
          problems.push(
            `${label}：等了 ${Math.round(outcome.ms)} 毫秒才返回（timeoutMs 是 ${timeoutMs}）。没连上时命令进了离线队列等重连，每个请求都白等一个 timeoutMs`,
          );
        }
      }
    });
    check(
      problems.length === 0,
      'Redis 出故障时，限流器要按 whenUnavailable 给出结果，不能把请求卡住：没连上时立刻返回（createClient 加 disableOfflineQueue: true），连上了却不回时最多等 timeoutMs',
      '4 种情况都按配置返回，unavailable 为 true',
      problems.join('；'),
    );
  } finally {
    await silent.close();
  }
  await checkStaysUp();
});

/** 子进程里用被测代码的 createRedis 连上 Redis，再断开连接：进程要活着，并自己重新连上 */
async function checkStaysUp(): Promise<void> {
  const gate = await proxy();
  const child = spawn(
    process.execPath,
    [join(lessonDir, 'tests', 'fixtures', 'stay-up.ts'), target, gate.url],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  let readyCount = 0;
  let exited = false;
  const changed = new Set<() => void>();
  const notify = () => {
    for (const fn of changed) fn();
  };
  child.stdout.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    readyCount += text.split('\n').filter((line) => line.trim() === 'ready').length;
    notify();
  });
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  child.on('exit', () => {
    exited = true;
    notify();
  });
  /** 等到 condition 成立或子进程退出，最多 limitMs */
  const until = (condition: () => boolean, limitMs: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        if (!condition() && !exited) return;
        clearTimeout(timer);
        changed.delete(done);
        resolve();
      };
      const timer = setTimeout(() => {
        changed.delete(done);
        resolve();
      }, limitMs);
      changed.add(done);
      done();
    });
  try {
    await until(() => readyCount >= 1, 10_000);
    check(
      readyCount >= 1,
      '子进程里调用 createRedis 连接 Redis：10 秒内应该连上',
      '连上（ready）',
      exited ? `进程退出了：${firstLine(output)}` : '10 秒还没连上',
    );
    gate.disconnect();
    await until(() => readyCount >= 2, 10_000);
    check(
      !exited,
      "Redis 连接断开时整个进程退出了：客户端是 EventEmitter，error 事件没有监听器时会直接抛出。createRedis 里要 client.on('error', …)",
      '进程还在，断线后自己重新连上',
      `进程退出了：${firstLine(output)}`,
    );
    check(
      readyCount >= 2,
      'Redis 连接断开后，客户端应该在后台自己重新连上',
      '10 秒内重新连上（ready）',
      '10 秒还没重新连上',
    );
  } finally {
    child.kill('SIGKILL');
    if (!exited) await new Promise((resolve) => child.once('exit', resolve));
  }
}

/** 错误输出里没人接住的那个错误：优先找带 Error 的行，找不到就取第一行有内容的 */
function firstLine(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('at '));
  return lines.find((line) => /Error\b/.test(line)) ?? lines[0] ?? '（没有输出）';
}

test('缓存过期时，同时到达的 100 个请求只回源一次；命中缓存（包括结果是 null）时不回源', async () => {
  const client = await connected();
  const keyPrefix = randomPrefix('cache');
  const ttlMs = 60_000;
  const cache = createCache(client, { ttlMs, keyPrefix });
  let loads = 0;
  const source = deferred<{ title: string }>();
  const calls = Array.from({ length: 100 }, () =>
    cache.getOrLoad('hot', () => {
      loads += 1;
      return source.promise;
    }),
  );
  // 同一条连接上的命令按顺序执行：PING 回来时，前面查缓存的命令都已经有了回复
  await settle();
  await client.ping();
  await settle();
  source.resolve({ title: '热点会话' });
  const outcome = await within(Promise.all(calls), 5000);
  check(
    outcome.hung !== true && outcome.error === undefined,
    '100 个请求同时读一个没有缓存的键：都应该拿到回源的结果',
    '5 秒内全部返回',
    outcome.hung ? '等了 5 秒还有请求没返回' : describeError(outcome.error),
  );
  check(
    loads === 1,
    loads > 1
      ? '缓存里没有这个键时同时来了 100 个请求，每个都发现缓存没命中、各自回源（缓存击穿）。同一个键正在回源时，后来的请求要等同一个结果'
      : '回源函数一次都没被调用',
    '回源 1 次',
    `回源 ${loads} 次`,
  );
  check(
    outcome.value!.every((v) => JSON.stringify(v) === '{"title":"热点会话"}'),
    '100 个请求拿到的应该都是回源的结果',
    '{"title":"热点会话"}',
    JSON.stringify(outcome.value!.find((v) => JSON.stringify(v) !== '{"title":"热点会话"}')),
  );
  let again = 0;
  const hit = await call('getOrLoad', () =>
    cache.getOrLoad('hot', () => {
      again += 1;
      return Promise.resolve({ title: '不该被调用' });
    }),
  );
  check(
    again === 0 && JSON.stringify(hit) === '{"title":"热点会话"}',
    '回源之后再读同一个键：应该命中缓存，不再回源',
    '不回源，返回 {"title":"热点会话"}',
    `回源 ${again} 次，返回 ${JSON.stringify(hit)}`,
  );
  let nullLoads = 0;
  const missing = () =>
    cache.getOrLoad('missing', () => {
      nullLoads += 1;
      return Promise.resolve(null);
    });
  const firstNull = await call('getOrLoad', missing);
  const secondNull = await call('getOrLoad', missing);
  check(
    nullLoads === 1 && firstNull === null && secondNull === null,
    '回源结果是 null（查无此项）也要缓存：否则查不存在的数据，每次都会打到数据库上（缓存穿透）',
    '读两次，回源 1 次，两次都返回 null',
    `回源 ${nullLoads} 次，返回 ${JSON.stringify(firstNull)}、${JSON.stringify(secondNull)}`,
  );
  const problems: string[] = [];
  for (const key of await inspector.keys(`${keyPrefix}*`)) {
    const ttl = await inspector.pTTL(key);
    if (ttl === -1 || ttl > ttlMs) problems.push(`${key} 的剩余时间是 ${ttl}`);
  }
  check(
    problems.length === 0,
    '写进缓存的键要带过期时间，不超过 ttlMs',
    `剩余时间在 0～${ttlMs} 毫秒之间`,
    problems.join('；'),
  );
});

test('回源失败时不把错误写进缓存：调用方收到这个错误，下一次重新回源', async () => {
  const client = await connected();
  const cache = createCache(client, { ttlMs: 60_000, keyPrefix: randomPrefix('flaky') });
  const failing = deferred<string>();
  let loads = 0;
  const calls = Array.from({ length: 10 }, () =>
    cache.getOrLoad('title', () => {
      loads += 1;
      return failing.promise;
    }),
  );
  await settle();
  await client.ping();
  await settle();
  failing.reject(new Error('数据库超时'));
  const outcomes = await Promise.all(calls.map((c) => within(c, 5000)));
  const wrong = outcomes.filter(
    (o) => !(o.error instanceof Error && o.error.message === '数据库超时'),
  );
  check(
    wrong.length === 0,
    '回源抛出了错误：getOrLoad 应该把这个错误原样抛给调用方，不能当成一个值返回',
    '10 个请求都收到「数据库超时」这个错误',
    wrong
      .map((o) =>
        o.hung
          ? '有请求 5 秒还没返回'
          : o.error !== undefined
            ? `收到别的错误：${describeError(o.error)}`
            : `返回了 ${JSON.stringify(o.value)}`,
      )
      .join('；'),
  );
  const before = loads;
  const recovered = await within(
    cache.getOrLoad('title', () => {
      loads += 1;
      return Promise.resolve('恢复了');
    }),
    5000,
  );
  check(
    recovered.value === '恢复了' && loads === before + 1,
    '回源失败之后再读：错误没有被缓存，应该重新回源并拿到新结果',
    '回源 1 次，返回「恢复了」',
    recovered.hung
      ? '5 秒还没返回'
      : recovered.error !== undefined
        ? `抛出 ${describeError(recovered.error)}（上一次的失败还留着，没从「正在回源」里删掉？）`
        : `回源 ${loads - before} 次，返回 ${JSON.stringify(recovered.value)}`,
  );
});

test('锁同一时间只给一个人，只有持有者能释放；每次拿到锁的围栏令牌都比上一次大', async () => {
  const client = await connected();
  const name = randomPrefix('lock');
  const acquire = (ttlMs: number) =>
    call('acquireLock', () => acquireLock(client, name, { ttlMs }));

  const racing = await Promise.all(Array.from({ length: 20 }, () => acquire(10_000)));
  const winners = racing.filter((lock) => lock !== null);
  check(
    winners.length === 1,
    '20 个请求同时抢一把锁：只能有一个拿到。「先查有没有、再设置」中间会被别人插进来，要用 SET 的 NX 选项一步完成',
    '1 个拿到，19 个拿到 null',
    `${winners.length} 个拿到`,
  );
  const first = winners[0]!;
  check(
    (await call('release', () => first.release())) === true,
    '持有者释放自己的锁',
    'release() 返回 true',
    'false',
  );

  const a = await acquire(100);
  check(a !== null, '锁释放后再拿：应该能拿到', '拿到锁', 'null');
  // 等 A 的锁过期，B 拿到
  let b: LockModule.Lock | null = null;
  for (let i = 0; i < 150 && b === null; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    b = await acquire(10_000);
  }
  check(b !== null, 'A 的锁 100 毫秒后过期，B 应该能拿到', '3 秒内拿到', '一直拿不到');
  const aReleased = await call('release', () => a!.release());
  const stillHeld = await acquire(10_000);
  check(
    aReleased === false && stillHeld === null,
    'A 的锁已经过期、现在归 B，A 这时才调用 release()：不能删掉 B 的锁。删除前要确认锁的值还是自己当初写进去的随机值，判断和删除放进一个 Lua 脚本',
    'A 的 release() 返回 false，B 的锁还在（别人拿不到）',
    `A 的 release() 返回 ${aReleased}，${stillHeld === null ? 'B 的锁还在' : 'B 的锁被删了，又有人拿到了锁'}`,
  );
  const fences = [first.fence, a!.fence, b!.fence];
  check(
    fences[1]! > fences[0]! && fences[2]! > fences[1]!,
    '围栏令牌要随每次拿锁递增：共享资源靠它认出「拿着过期锁的旧持有者」',
    '三次拿锁的 fence 依次变大',
    fences.join('、'),
  );
  check(
    (await call('release', () => b!.release())) === true,
    'B 释放自己的锁',
    'release() 返回 true',
    'false',
  );
  await checkFenceWithLock(name);
});

/**
 * A 拿锁的第一条命令放过去，之后的命令拦住：拿锁要是分成「SET NX」和「INCR 围栏令牌」两条命令，
 * A 就停在这两条中间。等 A 的锁过期、B 拿到锁，再放开 A
 */
async function checkFenceWithLock(name: string): Promise<void> {
  const gate = await proxy();
  const slow = await connected(gate.url);
  const direct = await connected();
  gate.hold({ passFirst: 1 });
  const pendingA = call('acquireLock', () => acquireLock(slow, name, { ttlMs: 100 }));
  const first = await Promise.race([
    pendingA.then(() => 'done' as const),
    gate.waitHeld(1, 5000).then((held) => (held ? ('held' as const) : ('done' as const))),
  ]);
  if (first === 'done') {
    gate.release();
    const a = await pendingA;
    await a?.release();
    return;
  }
  // A 停在两条命令中间。B 一直试，直到 A 的锁过期、B 拿到
  let b: LockModule.Lock | null = null;
  for (let i = 0; i < 150 && b === null; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    b = await call('acquireLock', () => acquireLock(direct, name, { ttlMs: 10_000 }));
  }
  gate.release();
  const a = await pendingA;
  await b?.release();
  check(
    a === null || b === null || a.fence < b.fence,
    '拿锁分成了两条命令：A 设好锁、还没加围栏令牌时，锁过期被 B 拿走；A 后加令牌，拿到的反而比现在的持有者 B 大，共享资源会拒绝 B、接受 A。SET NX 和 INCR 要放进同一个 Lua 脚本',
    'A 的围栏令牌比 B 小，或者 A 拿不到锁',
    `A 拿到锁、fence=${a?.fence}；B 的 fence=${b?.fence}`,
  );
}
