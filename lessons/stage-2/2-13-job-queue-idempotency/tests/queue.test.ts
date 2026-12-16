import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import { SERVICE_HOOK_TIMEOUT_MS } from '@mll/lesson-kit/services';
import type * as QueueModule from '../solution/src/queue.ts';
import type { ClaimedJob, Queue, QueueOptions } from '../solution/src/queue.ts';
import {
  call,
  check,
  FakeClock,
  lessonDir,
  startDatabases,
  target,
  targetFile,
  waitUntil,
  within,
  type Databases,
  type TestDatabase,
} from './support.ts';

const { createQueue } = (await import(targetFile('src/queue.ts'))) as typeof QueueModule;

let databases: Databases;
beforeAll(async () => {
  databases = await startDatabases();
}, SERVICE_HOOK_TIMEOUT_MS);
afterAll(async () => {
  await databases?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

const VISIBILITY = 30_000;

/** 判题用的队列：假时钟、固定的随机数，没写的选项都给定值，不依赖默认值 */
function makeQueue(pool: Pool, clock: FakeClock, options: Partial<QueueOptions> = {}): Queue {
  return createQueue({
    pool,
    now: clock.now,
    visibilityMs: VISIBILITY,
    backoff: { baseMs: 1000, maxMs: 8000 },
    random: () => 1,
    maxAttempts: 5,
    ...options,
  });
}

async function withDb(run: (db: TestDatabase, clock: FakeClock) => Promise<void>): Promise<void> {
  const db = await databases.fresh();
  try {
    await run(db, new FakeClock());
  } finally {
    await db.close();
  }
}

interface JobState {
  status: string;
  attempts: number;
  runAt: number;
  lastError: string | null;
}

async function stateOf(pool: Pool, id: string): Promise<JobState> {
  const result = await pool.query<{
    status: string;
    attempts: number;
    run_at: Date;
    last_error: string | null;
  }>('select status, attempts, run_at, last_error from jobs where id = $1', [id]);
  const row = result.rows[0]!;
  return {
    status: row.status,
    attempts: row.attempts,
    runAt: row.run_at.getTime(),
    lastError: row.last_error,
  };
}

const describeJob = (job: ClaimedJob | null) =>
  job === null ? '领不到（null）' : `领到任务 ${job.id}（第 ${job.attempts} 次）`;

test('同一个任务不会被两个消费者同时领到', async () => {
  await withDb(async (db, clock) => {
    const id = await call('enqueue', () =>
      makeQueue(db.pool, clock).enqueue({ kind: 'generate_title', payload: {} }),
    );
    // 两个消费者，各用自己的连接池，在 pg_stat_activity 里用 application_name 认出来
    const pools = ['consumer_a', 'consumer_b'].map((name) => {
      const pool = new Pool({ connectionString: db.url, max: 1, application_name: name });
      pool.on('error', () => {});
      return pool;
    });
    const holder = await db.connect();
    const watcher = await db.connect();
    try {
      // 判题先锁住这一行：「先查再改」的写法两个都会查到它，然后都卡在改这一步；
      // 用 skip locked 的写法会直接跳过它，返回 null
      await holder.query('begin');
      await holder.query('select * from jobs where id = $1 for update', [id]);
      const settled = [false, false];
      const claims = pools.map((pool, i) =>
        makeQueue(pool, clock)
          .claim()
          .finally(() => {
            settled[i] = true;
          }),
      );
      const waiting = async (name: string) =>
        Number(
          (
            await watcher.query<{ n: number }>(
              "select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'",
              [name],
            )
          ).rows[0]!.n,
        ) > 0;
      const ready = await waitUntil(
        async () =>
          (settled[0] || (await waiting('consumer_a'))) &&
          (settled[1] || (await waiting('consumer_b'))),
        10_000,
      );
      check(
        ready,
        '两个消费者同时调用 claim，10 秒内应各自返回或者卡在锁上',
        '都返回或在等锁',
        '还没有',
      );
      await holder.query('commit');
      const first = await within(Promise.all(claims), 10_000);
      check(!first.hung, '放开锁之后，两次 claim 应在 10 秒内返回', '都返回', '还有没返回的');
      if ('error' in first)
        throw new Error(`调用 claim 时抛出了错误\n期望：正常返回\n实际：${String(first.error)}`);
      let got = first.value!.filter((job) => job?.id === id).length;
      // 刚才都跳过了的话，再同时领一次
      if (got === 0) {
        const second = await Promise.all(pools.map((pool) => makeQueue(pool, clock).claim()));
        got = second.filter((job) => job?.id === id).length;
      }
      check(
        got === 1,
        '只有一个任务，两个消费者同时领：只能有一个领到。「先 select 找到任务、再 update 改成 running」分成两条语句时，两个消费者会查到同一个任务；用一条 update … where id = (select … for update skip locked) 完成',
        '恰好 1 个消费者领到',
        `${got} 个消费者领到了`,
      );
    } finally {
      await holder.query('rollback').catch(() => {});
      for (const pool of pools) await pool.end().catch(() => {});
    }
  });
});

test('先来先做：优先级高的先领，同优先级按到点时间、再按入队顺序；没到点的不领', async () => {
  await withDb(async (db, clock) => {
    const queue = makeQueue(db.pool, clock);
    const at = (s: number) => new Date(clock.time + s * 1000);
    const ids: Record<string, string> = {};
    for (const [name, priority, runAt] of [
      ['A', 0, 10],
      ['B', 0, 5],
      ['C', 0, 0],
      ['D', 5, 1],
      ['E', 0, 60],
      ['F', 0, 0],
    ] as const) {
      ids[name] = await call('enqueue', () =>
        queue.enqueue({ kind: 'k', payload: { name }, priority, runAt: at(runAt) }),
      );
    }
    clock.advance(20_000);
    const names = Object.fromEntries(Object.entries(ids).map(([name, id]) => [id, name]));
    const order: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const job = await call('claim', () => queue.claim());
      order.push(job === null ? '（null）' : (names[job.id] ?? job.id));
    }
    check(
      order.join(' ') === 'D C F B A （null）',
      '六个任务：D 优先级 5；A、B、C、F 优先级 0，分别在第 10、5、0、0 秒到点（C 比 F 先入队）；E 第 60 秒才到点。在第 20 秒连续领 6 次',
      'D C F B A （null）',
      order.join(' '),
    );
  });
});

test('消费者中途被杀：租约到期前别人领不到，到期后重新可领', async () => {
  await withDb(async (db, clock) => {
    const id = await call('enqueue', () =>
      makeQueue(db.pool, clock).enqueue({ kind: 'k', payload: {} }),
    );
    const child = spawn(
      process.execPath,
      [
        join(lessonDir, 'tests', 'fixtures', 'claim-and-hang.ts'),
        target,
        db.url,
        String(clock.time),
        String(VISIBILITY),
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let errors = '';
    child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString('utf8')));
    const exited = once(child, 'exit');
    try {
      const line = await within(once(createInterface({ input: child.stdout }), 'line'), 20_000);
      check(
        !line.hung && !('error' in line),
        '子进程应在 20 秒内领到任务',
        '领到任务',
        errors.trim() || '没有输出',
      );
      const claimed = JSON.parse(String((line.value as string[])[0])) as { id: string | null };
      check(claimed.id === id, '子进程应领到这个任务', `任务 ${id}`, String(claimed.id));
    } finally {
      // 真的杀掉：进程来不及做任何收尾，它的数据库连接由操作系统断开
      child.kill('SIGKILL');
      await exited;
    }
    const other = makeQueue(db.pool, clock);
    clock.advance(VISIBILITY - 1);
    const early = await call('claim', () => other.claim());
    check(
      early === null,
      '租约 30 秒，领走后第 29.999 秒：消费者可能还在处理，别人不能领',
      '领不到（null）',
      describeJob(early),
    );
    clock.advance(1);
    const late = await call('claim', () => other.claim());
    check(
      late?.id === id && late.attempts === 2,
      '租约到期（第 30 秒）：领走它的消费者已经被杀，任务应能重新领到，这是它第 2 次被领。claim 要先把 lease_until 已过的 running 任务放回队列',
      `领到任务 ${id}（第 2 次）`,
      describeJob(late),
    );
  });
});

test('租约过期被别人领走后，原来的消费者 complete、extend、fail 都不生效', async () => {
  await withDb(async (db, clock) => {
    const a = makeQueue(db.pool, clock);
    const b = makeQueue(db.pool, clock);
    await call('enqueue', () => a.enqueue({ kind: 'k', payload: {} }));
    const mine = await call('claim', () => a.claim());
    check(mine !== null, '消费者 A 应领到任务', '领到', '领不到');
    clock.advance(VISIBILITY + 1);
    const theirs = await call('claim', () => b.claim());
    check(
      theirs?.id === mine!.id,
      'A 的租约过期后，B 应能领到这个任务。这条要求建立在「消费者中途被杀：租约到期前别人领不到，到期后重新可领」上，先满足它',
      `领到任务 ${mine!.id}`,
      describeJob(theirs),
    );
    const results = [
      `complete 返回 ${String(await call('complete', () => a.complete(mine!)))}`,
      `extend 返回 ${String(await call('extend', () => a.extend(mine!)))}`,
      `fail 返回 ${String(await call('fail', () => a.fail(mine!, new Error('A 迟到的失败'))))}`,
    ];
    const state = await stateOf(db.pool, mine!.id);
    check(
      results.join('，') === 'complete 返回 false，extend 返回 false，fail 返回 lost' &&
        state.status === 'running',
      'A 拿着过期的租约：完成、续租、报告失败都要带上领取时的令牌（leaseToken）去匹配，匹配不上改 0 行，B 正在做的任务不受影响',
      'complete 返回 false，extend 返回 false，fail 返回 lost；任务仍是 running',
      `${results.join('，')}；任务是 ${state.status}`,
    );
    check(
      await call('complete', () => b.complete(theirs!)),
      'B 完成自己领到的任务应返回 true',
      'true',
      'false',
    );
  });
});

test('处理失败后按指数退避重试：第 n 次失败后等 random() × min(maxMs, baseMs × 2^(n−1))，没到时间领不到', async () => {
  await withDb(async (db, clock) => {
    const queue = makeQueue(db.pool, clock, { maxAttempts: 6 });
    const id = await call('enqueue', () => queue.enqueue({ kind: 'k', payload: {} }));
    const waits: number[] = [];
    for (let n = 1; n <= 5; n += 1) {
      const job = await call('claim', () => queue.claim());
      check(job?.id === id, `第 ${n} 次领取应领到任务`, `领到任务 ${id}`, describeJob(job));
      const failedAt = clock.time;
      const outcome = await call('fail', () => queue.fail(job!, new Error(`第 ${n} 次出错`)));
      check(
        outcome === 'retry',
        `第 ${n} 次失败，还有次数（最多 6 次），fail 应返回 retry`,
        'retry',
        String(outcome),
      );
      const state = await stateOf(db.pool, id);
      waits.push(state.runAt - failedAt);
      clock.time = state.runAt - 1;
      const early = await call('claim', () => queue.claim());
      check(
        early === null,
        `第 ${n} 次失败后，退避时间到之前不能再领`,
        '领不到（null）',
        describeJob(early),
      );
      clock.time = Math.max(state.runAt, failedAt);
    }
    check(
      waits.join('、') === '1000、2000、4000、8000、8000',
      'baseMs 1000、maxMs 8000、random() 固定返回 1：每次失败后的等待应是 1000、2000、4000、8000，之后不超过 8000',
      '1000、2000、4000、8000、8000',
      waits.join('、'),
    );
    const jittered = makeQueue(db.pool, clock, { random: () => 0.25, maxAttempts: 6 });
    const other = await call('enqueue', () => jittered.enqueue({ kind: 'k', payload: {} }));
    let job = await call('claim', () => jittered.claim());
    while (job !== null && job.id !== other) job = await call('claim', () => jittered.claim());
    const failedAt = clock.time;
    await call('fail', () => jittered.fail(job!, new Error('出错')));
    const wait = (await stateOf(db.pool, other)).runAt - failedAt;
    check(
      wait === 250,
      'random() 返回 0.25 时，第 1 次失败后应等 0.25 × 1000 毫秒：抖动把同时失败的任务错开',
      '250',
      String(wait),
    );
  });
});

test('失败次数到上限进死信：状态是 dead，保留最后一次的错误，不再被领；租约反复过期也算', async () => {
  await withDb(async (db, clock) => {
    const queue = makeQueue(db.pool, clock, { maxAttempts: 2 });
    const id = await call('enqueue', () => queue.enqueue({ kind: 'k', payload: {} }));
    const first = await call('claim', () => queue.claim());
    await call('fail', () => queue.fail(first!, new Error('第一次出错')));
    clock.advance(60_000);
    const second = await call('claim', () => queue.claim());
    check(
      second?.id === id,
      '第 1 次失败后到了重试时间，应能再领到',
      `领到任务 ${id}`,
      describeJob(second),
    );
    const outcome = await call('fail', () => queue.fail(second!, new Error('第二次出错')));
    const state = await stateOf(db.pool, id);
    check(
      outcome === 'dead' &&
        state.status === 'dead' &&
        (state.lastError ?? '').includes('第二次出错'),
      '最多处理 2 次，第 2 次也失败：fail 返回 dead，任务状态改成 dead，last_error 记下这次的错误',
      'fail 返回 dead，状态 dead，last_error 含「第二次出错」',
      `fail 返回 ${String(outcome)}，状态 ${state.status}，last_error：${String(state.lastError)}`,
    );
    clock.advance(3_600_000);
    const after = await call('claim', () => queue.claim());
    check(after === null, '进了死信的任务不再被领', '领不到（null）', describeJob(after));

    const once1 = makeQueue(db.pool, clock, { maxAttempts: 1 });
    const crashed = await call('enqueue', () => once1.enqueue({ kind: 'k', payload: {} }));
    const taken = await call('claim', () => once1.claim());
    check(taken?.id === crashed, '应领到第二个任务', `领到任务 ${crashed}`, describeJob(taken));
    clock.advance(VISIBILITY + 1);
    const again = await call('claim', () => once1.claim());
    const crashedState = await stateOf(db.pool, crashed);
    check(
      again === null && crashedState.status === 'dead' && (crashedState.lastError ?? '') !== '',
      '最多处理 1 次的任务，领走后租约到期（消费者没完成也没报告失败）：不再放回队列，进死信并写明原因，否则一个让消费者崩溃的任务会被无限次重新领走',
      '领不到；状态 dead，last_error 不为空',
      `${describeJob(again)}；状态 ${crashedState.status}，last_error：${String(crashedState.lastError)}`,
    );
  });
});
