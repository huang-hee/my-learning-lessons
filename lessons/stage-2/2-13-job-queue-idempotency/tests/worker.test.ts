import type { Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import { SERVICE_HOOK_TIMEOUT_MS } from '@mll/lesson-kit/services';
import type * as QueueModule from '../solution/src/queue.ts';
import type { Queue } from '../solution/src/queue.ts';
import type * as WorkerModule from '../solution/src/worker.ts';
import type { Handler, Worker } from '../solution/src/worker.ts';
import {
  call,
  check,
  describeError,
  FakeClock,
  startDatabases,
  targetFile,
  waitUntil,
  within,
  type Databases,
  type TestDatabase,
} from './support.ts';

const { createQueue } = (await import(targetFile('src/queue.ts'))) as typeof QueueModule;
const { startWorker } = (await import(targetFile('src/worker.ts'))) as typeof WorkerModule;

let databases: Databases;
beforeAll(async () => {
  databases = await startDatabases();
}, SERVICE_HOOK_TIMEOUT_MS);
afterAll(async () => {
  await databases?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

const VISIBILITY = 1000;

function makeQueue(pool: Pool, clock: FakeClock, maxAttempts = 5): Queue {
  return createQueue({
    pool,
    now: clock.now,
    visibilityMs: VISIBILITY,
    backoff: { baseMs: 1000, maxMs: 8000 },
    random: () => 1,
    maxAttempts,
  });
}

/** 一个可以从外面放行的「门」：处理函数卡在这里，判题决定什么时候让它做完 */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

async function statuses(pool: Pool): Promise<Record<string, string>> {
  const result = await pool.query<{ name: string; status: string }>(
    "select payload ->> 'name' as name, status from jobs order by id",
  );
  return Object.fromEntries(result.rows.map((row) => [row.name, row.status]));
}

const show = (map: Record<string, string>) =>
  Object.entries(map)
    .map(([name, status]) => `${name} ${status}`)
    .join('，');

/** 启动消费者；轮询和续租用很短的真实间隔，租约和退避用假时钟 */
function start(queue: Queue, handlers: Record<string, Handler>): Worker {
  return startWorker({
    queue,
    handlers,
    pollIntervalMs: 5,
    heartbeatIntervalMs: 10,
    onError: () => {},
  });
}

/**
 * 消费循环里没人接住的 Promise 拒绝。测试运行器只在没有别的监听者时才把它当成独立的错误报出来，
 * 这里接过来，归到当前这条要求下，用中文说明
 */
const unhandled: unknown[] = [];
process.on('unhandledRejection', (reason) => {
  unhandled.push(reason);
});
const describeUnhandled = () => unhandled.map((reason) => describeError(reason)).join('；');

async function withDb(run: (db: TestDatabase, clock: FakeClock) => Promise<void>): Promise<void> {
  const db = await databases.fresh();
  unhandled.length = 0;
  try {
    await run(db, new FakeClock());
  } finally {
    await db.close();
  }
  check(
    unhandled.length === 0,
    '消费循环抛出了没人接住的错误，循环已经退出：run 里要接住处理函数抛出的任何东西，调用 fail',
    '没有没人接住的错误',
    describeUnhandled(),
  );
}

/** stop 最多等 10 秒，免得实现有问题时卡住整个判题 */
async function stopWithin(worker: Worker): Promise<void> {
  const stopped = await within(worker.stop(), 5_000);
  check(!stopped.hung, 'worker.stop() 应在手上的任务做完后返回', '10 秒内返回', '一直没有返回');
}

test('处理时间长时，消费者定时续租，别的消费者领不到', async () => {
  await withDb(async (db, clock) => {
    const queue = makeQueue(db.pool, clock);
    const id = await call('enqueue', () =>
      queue.enqueue({ kind: 'slow', payload: { name: 'slow' } }),
    );
    const door = gate();
    let started = false;
    const worker = start(queue, {
      slow: async () => {
        started = true;
        await door.opened;
      },
    });
    try {
      check(
        await waitUntil(() => Promise.resolve(started), 5_000),
        '消费者启动后应领到任务并开始处理',
        '开始处理',
        '10 秒内没有开始',
      );
      const claimedAt = clock.time;
      // 时间过去 0.9 个租约：任务还没做完，消费者应该在续租
      clock.advance(900);
      const leaseUntil = async () =>
        (
          await db.pool.query<{ lease_until: Date | null }>(
            'select lease_until from jobs where id = $1',
            [id],
          )
        ).rows[0]!.lease_until?.getTime() ?? 0;
      const renewed = await waitUntil(
        async () => (await leaseUntil()) >= claimedAt + 900 + VISIBILITY,
        5_000,
      );
      check(
        renewed,
        '处理期间，消费者要每隔 heartbeatIntervalMs（这里是 10 毫秒）调用一次 queue.extend(job)，把租约延长到「现在 + visibilityMs」',
        `租约延长到领取后第 ${(900 + VISIBILITY) / 1000} 秒或更晚`,
        (await leaseUntil()) === 0
          ? '租约没有设置（lease_until 为空），先满足队列的几条要求'
          : `租约到领取后第 ${((await leaseUntil()) - claimedAt) / 1000} 秒`,
      );
      clock.advance(600);
      const other = await call('另一个消费者的 claim', () => makeQueue(db.pool, clock).claim());
      check(
        other === null,
        '领取后第 1.5 秒，原来的租约（1 秒）早就过了，但续过租，别的消费者不应领到它',
        '领不到（null）',
        `领到了任务 ${other?.id ?? ''}`,
      );
    } finally {
      door.open();
      await stopWithin(worker);
    }
    const final = await statuses(db.pool);
    check(final['slow'] === 'done', '放行之后，任务应正常完成', 'slow done', show(final));
  });
});

test('关闭时等手上的任务做完，不再领新的', async () => {
  await withDb(async (db, clock) => {
    const queue = makeQueue(db.pool, clock);
    for (const name of ['first', 'second', 'third']) {
      await call('enqueue', () => queue.enqueue({ kind: 'work', payload: { name } }));
    }
    const door = gate();
    const handled: string[] = [];
    let finished = false;
    const worker = start(queue, {
      work: async (job) => {
        handled.push((job.payload as { name: string }).name);
        await door.opened;
        finished = true;
      },
    });
    check(
      await waitUntil(() => Promise.resolve(handled.length > 0), 5_000),
      '消费者启动后应领到第一个任务',
      '开始处理',
      '10 秒内没有开始',
    );
    let stopped = false;
    const stopping = worker.stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    check(
      !stopped,
      '调用 stop() 时手上的任务还没做完：stop() 要等它做完再返回',
      'stop() 还没返回',
      '已经返回了',
    );
    door.open();
    const result = await within(stopping, 5_000);
    check(!result.hung, '手上的任务做完后，stop() 应返回', '返回', '10 秒内没有返回');
    const final = await statuses(db.pool);
    check(
      finished && show(final) === 'first done，second queued，third queued' && handled.length === 1,
      'stop() 之后不再领新任务；手上的任务做完并标记为 done，再返回',
      'first done，second queued，third queued，只处理了 1 个',
      `${show(final)}，处理了 ${handled.length} 个（${handled.join('、')}）`,
    );
  });
});

test('毒消息不会拖住整个队列：处理函数抛出任何东西、遇到不认识的任务类型，消费循环都继续，别的任务照常完成', async () => {
  await withDb(async (db, clock) => {
    const queue = makeQueue(db.pool, clock, 2);
    await call('enqueue', () =>
      queue.enqueue({ kind: 'explode', payload: { name: 'explode' }, priority: 10 }),
    );
    await call('enqueue', () =>
      queue.enqueue({ kind: 'mystery', payload: { name: 'mystery' }, priority: 10 }),
    );
    for (const name of ['ok1', 'ok2', 'ok3']) {
      await call('enqueue', () => queue.enqueue({ kind: 'ok', payload: { name } }));
    }
    const worker = start(queue, {
      // 抛出的不是 Error，是一个字符串
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      explode: () => Promise.reject('炸了：不是 Error 的值'),
      ok: () => Promise.resolve(),
    });
    try {
      const doneOk = async () =>
        Object.values(await statuses(db.pool)).filter((s) => s === 'done').length === 3;
      const allDone = await waitUntil(doneOk, 5_000);
      check(
        allDone || unhandled.length === 0,
        `消费循环抛出了没人接住的错误（${describeUnhandled()}），循环已经退出，后面的任务没人做：run 里要接住处理函数抛出的任何东西，调用 fail，循环继续`,
        'ok1、ok2、ok3 都是 done',
        show(await statuses(db.pool)),
      );
      check(
        allDone,
        '两个出错的任务排在前面（优先级高），后面三个正常任务应照常完成：处理函数出错时接住它、调用 fail，循环继续',
        'ok1、ok2、ok3 都是 done',
        show(await statuses(db.pool)),
      );
      // 拨到重试时间之后：两个出错的任务再失败一次，用完 2 次进死信
      clock.advance(60_000);
      const dead = async () => {
        const s = await statuses(db.pool);
        return s['explode'] === 'dead' && s['mystery'] === 'dead';
      };
      const wentDead = await waitUntil(dead, 5_000);
      const stuck = Object.entries(await statuses(db.pool)).filter(
        ([name, status]) => (name === 'explode' || name === 'mystery') && status === 'running',
      );
      check(
        wentDead || stuck.length === 0,
        '处理函数出错后任务一直是 running：catch 里要调用 queue.fail，任务才会按退避重排或进死信',
        'explode dead，mystery dead',
        show(await statuses(db.pool)),
      );
      check(
        wentDead,
        '重试时间到了以后再失败一次，用完次数应进死信',
        'explode dead，mystery dead',
        show(await statuses(db.pool)),
      );
      const errors = await db.pool.query<{ name: string; last_error: string | null }>(
        "select payload ->> 'name' as name, last_error from jobs where status = 'dead' order by id",
      );
      const text = errors.rows.map((r) => `${r.name}：${String(r.last_error)}`).join('；');
      check(
        (errors.rows[0]?.last_error ?? '').includes('炸了') &&
          (errors.rows[1]?.last_error ?? '').includes('mystery'),
        '死信里要留下原因：抛出的不是 Error 时用 String(值)；找不到处理函数时写明是哪个 kind',
        'explode 的错误含「炸了」，mystery 的错误含「mystery」',
        text,
      );
      await call('enqueue', () => queue.enqueue({ kind: 'ok', payload: { name: 'later' } }));
      check(
        await waitUntil(async () => (await statuses(db.pool))['later'] === 'done', 5_000),
        '处理过毒消息之后，消费循环应还在运行，新入队的任务照常完成',
        'later done',
        show(await statuses(db.pool)),
      );
    } finally {
      await stopWithin(worker);
    }
  });
});
