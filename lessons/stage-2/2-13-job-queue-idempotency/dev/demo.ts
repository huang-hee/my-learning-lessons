// pnpm lesson demo 2.13：用你的队列、消费者和处理函数跑六幕。每次运行起一个临时的 PostgreSQL，结束时清理。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { startPostgres } from '@mll/lesson-kit/services';
import type * as HandlersModule from '../solution/src/handlers.ts';
import type * as QueueModule from '../solution/src/queue.ts';
import type * as SessionsModule from '../solution/src/sessions.ts';
import type * as WorkerModule from '../solution/src/worker.ts';

const here = dirname(fileURLToPath(import.meta.url));
const target = process.env['LESSON_TARGET'] ?? join(here, '..', 'solution');
const load = <T>(file: string) => import(join(target, 'src', file)) as Promise<T>;
const { createQueue } = await load<typeof QueueModule>('queue.ts');
const { startWorker } = await load<typeof WorkerModule>('worker.ts');
const { generateTitle } = await load<typeof HandlersModule>('handlers.ts');
const { createSessionWithFirstMessage } = await load<typeof SessionsModule>('sessions.ts');

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let time = Date.parse('2026-05-01T00:00:00.000Z');
const now = () => new Date(time);

console.log('正在启动临时的 PostgreSQL……');
const service = await startPostgres();
async function fresh(name = 'demo') {
  const database = await service.createDatabase();
  const pool = new Pool({ connectionString: database.url, max: 8, application_name: name });
  pool.on('error', () => {});
  for (const file of ['schema.sql', 'indexes.sql', 'queue.sql']) {
    await pool.query(await readFile(join(target, file), 'utf8'));
  }
  return { pool, url: database.url };
}
const queueOf = (pool: Pool, maxAttempts = 5) =>
  createQueue({
    pool,
    now,
    visibilityMs: 30_000,
    backoff: { baseMs: 1000, maxMs: 8000 },
    random: () => 1,
    maxAttempts,
  });
const statusOf = async (pool: Pool) =>
  (
    await pool.query<{ name: string; status: string }>(
      "select payload ->> 'name' as name, status from jobs order by id",
    )
  ).rows
    .map((row) => `${row.name} ${row.status}`)
    .join('，');

console.log('① 一个任务，两个消费者同时领（先锁住这一行，让两个消费者都走到「领」这一步）');
{
  const db = await fresh();
  const id = await queueOf(db.pool).enqueue({ kind: 'demo', payload: { name: '任务' } });
  const holder = await db.pool.connect();
  await holder.query('begin');
  await holder.query('select * from jobs where id = $1 for update', [id]);
  const pools = [0, 1].map(() => new Pool({ connectionString: db.url, max: 1 }));
  const round = () =>
    Promise.all(
      ['消费者 A', '消费者 B'].map((name, i) =>
        queueOf(pools[i]!)
          .claim()
          .then((job) => `${name}：${job === null ? '没领到' : `领到任务 ${job.id}`}`),
      ),
    );
  const first = round();
  await sleep(300);
  await holder.query('commit');
  holder.release();
  console.log(`   锁着时发出的两次领取：${(await first).join('，')}`);
  console.log(`   放开以后再同时领一次：${(await round()).join('，')}`);
  for (const pool of pools) await pool.end();
  await db.pool.end();
}

console.log('② 消费者领到任务后被杀，另一个消费者在 29 秒、30 秒后各领一次（租约 30 秒）');
{
  const db = await fresh();
  await queueOf(db.pool).enqueue({ kind: 'demo', payload: { name: '任务' } });
  const fixture = join(here, '..', 'tests', 'fixtures', 'claim-and-hang.ts');
  const child = spawn(process.execPath, [fixture, target, db.url, String(time), '30000'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [line] = (await once(createInterface({ input: child.stdout }), 'line')) as [string];
  child.kill('SIGKILL');
  await once(child, 'exit');
  console.log(`   被杀的消费者领到了：${line}`);
  const other = queueOf(db.pool);
  for (const seconds of [29, 30]) {
    time += seconds === 29 ? 29_000 : 1000;
    const job = await other.claim();
    console.log(
      `   第 ${seconds} 秒：${job === null ? '领不到' : `领到任务 ${job.id}，这是第 ${job.attempts} 次`}`,
    );
  }
  await db.pool.end();
}

console.log('③ 一个总是失败的任务，最多处理 3 次');
{
  const db = await fresh();
  const queue = queueOf(db.pool, 3);
  await queue.enqueue({ kind: 'demo', payload: { name: '任务' } });
  for (let n = 1; n <= 4; n += 1) {
    const job = await queue.claim();
    if (job === null) {
      console.log(`   第 ${n} 次领：领不到（${await statusOf(db.pool)}）`);
      break;
    }
    const outcome = await queue.fail(job, new Error(`第 ${n} 次出错`));
    const row = await db.pool.query<{ run_at: Date }>('select run_at from jobs where id = $1', [
      job.id,
    ]);
    console.log(
      `   第 ${n} 次领到，失败：${outcome === 'dead' ? 'dead，进了死信' : `${outcome}，${row.rows[0]!.run_at.getTime() - time} 毫秒后再领`}`,
    );
    time = Math.max(time, row.rows[0]!.run_at.getTime());
  }
  await db.pool.end();
}

console.log('④ 消费者遇到毒消息（处理函数抛出字符串）和不认识的任务类型，后面还有两个正常任务');
{
  const db = await fresh();
  const queue = queueOf(db.pool, 2);
  await queue.enqueue({ kind: 'explode', payload: { name: 'explode' }, priority: 10 });
  await queue.enqueue({ kind: 'mystery', payload: { name: 'mystery' }, priority: 10 });
  await queue.enqueue({ kind: 'ok', payload: { name: 'ok1' } });
  await queue.enqueue({ kind: 'ok', payload: { name: 'ok2' } });
  const worker = startWorker({
    queue,
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    handlers: { explode: () => Promise.reject('炸了'), ok: () => Promise.resolve() },
    pollIntervalMs: 5,
    heartbeatIntervalMs: 10,
    onError: () => {},
  });
  await sleep(500);
  console.log(`   0.5 秒后：${await statusOf(db.pool)}`);
  await worker.stop();
  await db.pool.end();
}

console.log(
  '⑤ 同一个「生成标题」任务同时投递 5 次，额度 10（先锁住额度行，让 5 次都走到扣额度这一步）',
);
{
  const db = await fresh();
  await db.pool.query("insert into sessions values ('ses_1', 'user_1', '新会话', now(), now())");
  await db.pool.query("insert into quotas values ('user_1', 10)");
  const holder = await db.pool.connect();
  await holder.query("begin; select * from quotas where user_id = 'user_1' for update");
  const payload = { sessionId: 'ses_1', userId: 'user_1', idempotencyKey: 'title:ses_1' };
  const runs = Array.from({ length: 5 }, () =>
    generateTitle({ pool: db.pool, model: () => Promise.resolve('演示标题') }, payload).catch(
      (error: unknown) => `出错：${describe(error)}`,
    ),
  );
  await sleep(300);
  await holder.query('commit');
  holder.release();
  console.log(`   5 次的结果：${(await Promise.all(runs)).join('、')}`);
  const left = await db.pool.query<{ remaining: number }>(
    "select remaining from quotas where user_id = 'user_1'",
  );
  console.log(`   额度剩 ${left.rows[0]!.remaining}`);
  await db.pool.end();
}

console.log('⑥ 新建会话、写第一条消息、入队；入队那一步出错');
{
  const db = await fresh();
  const real = queueOf(db.pool);
  const queue = {
    enqueue: async (job: QueueModule.NewJob, executor?: Parameters<typeof real.enqueue>[1]) => {
      await real.enqueue(job, executor);
      throw new Error('入队之后出错了');
    },
  };
  const session = {
    id: 'ses_1',
    ownerId: 'user_1',
    title: '新会话',
    createdAt: now().toISOString(),
  };
  const message = {
    id: 'msg_1',
    role: 'user' as const,
    content: '你好',
    createdAt: now().toISOString(),
  };
  await createSessionWithFirstMessage({ pool: db.pool, queue }, session, message).catch(
    (error: unknown) => console.log(`   出错：${describe(error)}`),
  );
  const left = await db.pool.query<{ s: number; m: number; j: number }>(
    'select (select count(*)::int from sessions) as s, (select count(*)::int from messages) as m, (select count(*)::int from jobs) as j',
  );
  const row = left.rows[0]!;
  console.log(`   留下了：会话 ${row.s} 个、消息 ${row.m} 条、任务 ${row.j} 个`);
  await db.pool.end();
}

await service.stop();
