import { Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import { SERVICE_HOOK_TIMEOUT_MS } from '@mll/lesson-kit/services';
import type * as HandlersModule from '../solution/src/handlers.ts';
import type * as QueueModule from '../solution/src/queue.ts';
import type { NewJob } from '../solution/src/queue.ts';
import type * as SessionsModule from '../solution/src/sessions.ts';
import {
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

const { generateTitle } = (await import(targetFile('src/handlers.ts'))) as typeof HandlersModule;
const { createSessionWithFirstMessage } = (await import(
  targetFile('src/sessions.ts')
)) as typeof SessionsModule;
const { createQueue } = (await import(targetFile('src/queue.ts'))) as typeof QueueModule;

let databases: Databases;
beforeAll(async () => {
  databases = await startDatabases();
}, SERVICE_HOOK_TIMEOUT_MS);
afterAll(async () => {
  await databases?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

async function withDb(run: (db: TestDatabase) => Promise<void>): Promise<void> {
  const db = await databases.fresh();
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

/** 一个会话、两条消息、一个用户的额度 */
async function seed(pool: Pool, quota: number): Promise<void> {
  await pool.query("insert into sessions values ('ses_1', 'user_1', '新会话', now(), now())");
  await pool.query(
    "insert into messages values ('msg_1', 'ses_1', 'user', '怎么给 PostgreSQL 加索引', now()), ('msg_2', 'ses_1', 'assistant', '先看执行计划……', now())",
  );
  await pool.query("insert into quotas values ('user_1', $1)", [quota]);
}

const payload = { sessionId: 'ses_1', userId: 'user_1', idempotencyKey: 'title:ses_1' };

async function quotaAndTitle(pool: Pool): Promise<string> {
  const q = await pool.query<{ remaining: number }>(
    "select remaining from quotas where user_id = 'user_1'",
  );
  const s = await pool.query<{ title: string }>("select title from sessions where id = 'ses_1'");
  return `额度剩 ${q.rows[0]?.remaining}，标题「${s.rows[0]?.title}」`;
}

test('同一个幂等键同时投递 5 次：只扣一次额度，5 次处理都正常返回', async () => {
  await withDb(async (db) => {
    await seed(db.pool, 3);
    const model = () => Promise.resolve('PostgreSQL 索引入门');
    // 处理函数用自己的连接池，在 pg_stat_activity 里用 application_name 认出来
    const pool = new Pool({ connectionString: db.url, max: 6, application_name: 'title_handler' });
    pool.on('error', () => {});
    const holder = await db.connect();
    const watcher = await db.connect();
    try {
      // 判题先锁住这个用户的额度行：5 次投递都会走到扣额度这一步（或者卡在幂等记录上），一起等着
      await holder.query('begin');
      await holder.query("select * from quotas where user_id = 'user_1' for update");
      const settled: boolean[] = [];
      const runs = Array.from({ length: 5 }, (_, i) =>
        generateTitle({ pool, model }, payload).finally(() => {
          settled[i] = true;
        }),
      );
      // 投递后立即接住拒绝。数据库释放锁时，处理函数可能比 commit 的回执更早返回。
      const deliveries = Promise.allSettled(runs);
      const ready = await waitUntil(async () => {
        const waiting = Number(
          (
            await watcher.query<{ n: number }>(
              "select count(*)::int as n from pg_stat_activity where application_name = 'title_handler' and wait_event_type = 'Lock'",
            )
          ).rows[0]!.n,
        );
        return waiting + settled.filter(Boolean).length >= 5;
      }, 10_000);
      check(ready, '5 次投递同时开始，10 秒内应各自返回或者卡在锁上', '都返回或在等锁', '还没有');
      await holder.query('commit');
      const outcomes = await within(deliveries, 10_000);
      check(!outcomes.hung, '放开锁之后，5 次处理应在 10 秒内结束', '都结束', '还有没结束的');
      const rejected = outcomes.value!.filter((r) => r.status === 'rejected');
      const state = await quotaAndTitle(db.pool);
      check(
        state === '额度剩 2，标题「PostgreSQL 索引入门」',
        '额度从 3 开始，同一个幂等键只能生效一次，期望剩 2：先在事务里插入幂等记录（主键冲突就说明处理过了），再扣额度、写标题，三件事在同一个事务里。只在事务外查一下「有没有处理过」，5 次会同时查到「没有」',
        '额度剩 2，标题「PostgreSQL 索引入门」',
        state,
      );
      check(
        rejected.length === 0,
        '重复投递不是错误：处理函数应正常返回。抛错会让任务按失败处理、反复重试',
        '5 次都正常返回',
        `${rejected.length} 次抛错：${rejected.map((r) => describeError(r.reason)).join('；')}`,
      );
    } finally {
      await holder.query('rollback').catch(() => {});
      await pool.end().catch(() => {});
    }
  });
});

/** 幂等记录还在不在 */
async function keyLeft(pool: Pool): Promise<boolean> {
  const result = await pool.query('select 1 from idempotency_keys where key = $1', [
    payload.idempotencyKey,
  ]);
  return result.rowCount === 1;
}

test('扣额度或写标题失败时，额度和幂等记录都撤销：重新投递能正常处理', async () => {
  const model = () => Promise.resolve('PostgreSQL 索引入门');
  // 扣额度失败：额度是 0
  await withDb(async (db) => {
    await seed(db.pool, 0);
    const first = await within(generateTitle({ pool: db.pool, model }, payload), 10_000);
    check(
      'error' in first,
      '额度是 0：扣额度失败，处理函数应抛错（任务会按退避重试），不能当成处理完了',
      '抛出错误',
      first.hung ? '一直没有返回' : `正常返回 ${String(first.value)}`,
    );
    await db.pool.query("update quotas set remaining = 1 where user_id = 'user_1'");
    const second = await within(generateTitle({ pool: db.pool, model }, payload), 10_000);
    check(
      !second.hung && !('error' in second),
      '补上额度后重新投递，应正常返回',
      '正常返回',
      second.hung ? '一直没有返回' : describeError(second.error),
    );
    const state = await quotaAndTitle(db.pool);
    check(
      state === '额度剩 0，标题「PostgreSQL 索引入门」',
      '第一次扣额度失败时，事务回滚，幂等记录也跟着撤销；第二次投递时键还没被用过，正常处理。幂等记录在另一个事务里先提交的话，第二次会被当成「处理过了」直接跳过',
      '额度剩 0，标题「PostgreSQL 索引入门」',
      state,
    );
  });
  // 写标题失败：判题在 sessions 上建一个触发器，让这次 update 报错；额度够用
  await withDb(async (db) => {
    await seed(db.pool, 1);
    await db.pool.query(`
      create function reject_title() returns trigger language plpgsql as $$
      begin raise exception '判题让写标题失败'; end $$;
      create trigger reject_title before update on sessions
        for each row execute function reject_title();`);
    const failed = await within(generateTitle({ pool: db.pool, model }, payload), 10_000);
    check(
      'error' in failed,
      '写标题时数据库报错，处理函数应抛错，不能当成处理完了',
      '抛出错误',
      failed.hung ? '一直没有返回' : `正常返回 ${String(failed.value)}`,
    );
    const afterFailure = await quotaAndTitle(db.pool);
    check(
      afterFailure === '额度剩 1，标题「新会话」',
      '写标题失败时，前面扣的额度要一起撤销：扣额度要用事务给的 tx，用 pool 会在另一条连接上先提交，回滚管不到它',
      '额度剩 1，标题「新会话」',
      afterFailure,
    );
    check(
      !(await keyLeft(db.pool)),
      '写标题失败时，幂等记录也要撤销：插入幂等键、扣额度、写标题都用同一个事务的 tx',
      '幂等记录不在',
      '幂等记录还在：重新投递会被当成「处理过了」，标题再也生成不出来',
    );
    await db.pool.query('drop trigger reject_title on sessions');
    const retried = await within(generateTitle({ pool: db.pool, model }, payload), 10_000);
    check(
      !retried.hung && !('error' in retried),
      '写标题恢复正常后重新投递，应正常返回',
      '正常返回',
      retried.hung ? '一直没有返回' : describeError(retried.error),
    );
    const state = await quotaAndTitle(db.pool);
    check(
      state === '额度剩 0，标题「PostgreSQL 索引入门」',
      '重新投递时只扣这一次额度，写上标题',
      '额度剩 0，标题「PostgreSQL 索引入门」',
      state,
    );
  });
});

test('新建会话、写第一条消息、入队生成标题在同一个事务里：任何一步失败，三样都不留下', async () => {
  await withDb(async (db) => {
    const clock = new FakeClock();
    const queue = createQueue({ pool: db.pool, now: clock.now });
    const session = (id: string) => ({
      id,
      ownerId: 'user_1',
      title: '新会话',
      createdAt: '2026-05-01T00:00:00.000Z',
    });
    const message = (role: string) => ({
      id: `msg_${Math.random().toString(36).slice(2)}`,
      role: role as 'user',
      content: '你好',
      createdAt: '2026-05-01T00:00:01.000Z',
    });
    const counts = async (id: string) => {
      const result = await db.pool.query<{ s: number; m: number; j: number }>(
        `select (select count(*)::int from sessions where id = $1) as s,
                (select count(*)::int from messages where session_id = $1) as m,
                (select count(*)::int from jobs where payload ->> 'sessionId' = $1) as j`,
        [id],
      );
      const row = result.rows[0]!;
      return `会话 ${row.s} 个、消息 ${row.m} 条、任务 ${row.j} 个`;
    };

    const ok = await within(
      createSessionWithFirstMessage({ pool: db.pool, queue }, session('ses_ok'), message('user')),
      10_000,
    );
    check(
      !ok.hung && !('error' in ok),
      '正常情况下应成功返回',
      '正常返回',
      ok.hung ? '一直没有返回' : describeError(ok.error),
    );
    const job = await db.pool.query<{
      kind: string;
      payload: { sessionId: string; idempotencyKey?: string };
    }>("select kind, payload from jobs where payload ->> 'sessionId' = 'ses_ok'");
    check(
      (await counts('ses_ok')) === '会话 1 个、消息 1 条、任务 1 个' &&
        job.rows[0]?.kind === 'generate_title',
      '成功时：会话、消息各写入一条，并入队一个 kind 为 generate_title、payload 带 sessionId 的任务',
      '会话 1 个、消息 1 条、任务 1 个（generate_title）',
      `${await counts('ses_ok')}（${job.rows.map((r) => r.kind).join('、') || '没有任务'}）`,
    );

    // 消息违反约束（角色不对），写不进去
    const badMessage = await within(
      createSessionWithFirstMessage({ pool: db.pool, queue }, session('ses_bad'), message('robot')),
      10_000,
    );
    check(
      'error' in badMessage,
      '消息的 role 是 robot，违反表上的约束，应抛错',
      '抛出错误',
      badMessage.hung ? '一直没有返回' : '正常返回了',
    );
    check(
      (await counts('ses_bad')) === '会话 0 个、消息 0 条、任务 0 个',
      '写消息失败时，前面写入的会话也要撤销：三件事放在同一个 withTransaction 里，都用它给的 tx',
      '会话 0 个、消息 0 条、任务 0 个',
      await counts('ses_bad'),
    );

    // 入队时出错：任务行插进去之后抛错（比如进程在这一刻崩溃）
    const failingQueue = {
      enqueue: async (newJob: NewJob, executor?: Parameters<typeof queue.enqueue>[1]) => {
        await queue.enqueue(newJob, executor);
        throw new Error('入队之后出错了');
      },
    };
    const badQueue = await within(
      createSessionWithFirstMessage(
        { pool: db.pool, queue: failingQueue },
        session('ses_crash'),
        message('user'),
      ),
      10_000,
    );
    check(
      'error' in badQueue,
      '入队出错时应抛错',
      '抛出错误',
      badQueue.hung ? '一直没有返回' : '正常返回了',
    );
    check(
      (await counts('ses_crash')) === '会话 0 个、消息 0 条、任务 0 个',
      '入队出错时，会话、消息、任务都要撤销：queue.enqueue 的第二个参数传事务里的 tx，任务才和前面两行在同一个事务里；不传就用连接池另开连接，任务自己先提交了',
      '会话 0 个、消息 0 条、任务 0 个',
      await counts('ses_crash'),
    );
  });
});
