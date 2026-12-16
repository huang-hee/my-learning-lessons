import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

// region options
export interface QueueOptions {
  pool: Pool;
  /** 当前时间。默认真实时间；判题传入假时钟，拨动它来模拟租约到期、退避到点 */
  now?: () => Date;
  /** 租约（可见性超时）：领走之后多久没完成、也没续租，别人就能再领。默认 30 秒 */
  visibilityMs?: number;
  /** 退避：第 n 次失败后等 random() × min(maxMs, baseMs × 2^(n−1)) 毫秒再重试 */
  backoff?: { baseMs: number; maxMs: number };
  /** 0～1 的随机数，给退避加抖动。默认 Math.random */
  random?: () => number;
  /** 新任务默认最多处理几次（包括第一次），默认 5 */
  maxAttempts?: number;
}

export interface NewJob {
  kind: string;
  payload: unknown;
  /** 数字大的先做，默认 0 */
  priority?: number;
  /** 这个时间之后才能被领，默认现在 */
  runAt?: Date;
  maxAttempts?: number;
}

// endregion options

// region queue
/** 领到的任务。leaseToken 证明「这次租约是我的」，完成、续租、报告失败都要带着它 */
export interface ClaimedJob {
  id: string;
  kind: string;
  payload: unknown;
  /** 这是第几次被领走，从 1 开始 */
  attempts: number;
  maxAttempts: number;
  leaseToken: string;
}

export interface Queue {
  /** 入队，返回任务编号。db 传事务里的连接时，入队和同一事务里的其他写入一起提交或撤销 */
  enqueue(job: NewJob, db?: Pool | PoolClient): Promise<string>;
  /** 领一个能做的任务，没有时返回 null */
  claim(): Promise<ClaimedJob | null>;
  /** 标记完成。租约已经不是自己的了，返回 false，什么都不改 */
  complete(job: ClaimedJob): Promise<boolean>;
  /** 报告失败：还有次数就按退避重新排队（retry），用完了进死信（dead）；租约不是自己的返回 lost */
  fail(job: ClaimedJob, error: unknown): Promise<'retry' | 'dead' | 'lost'>;
  /** 续租：租约延长到「现在 + visibilityMs」。租约不是自己的返回 false */
  extend(job: ClaimedJob): Promise<boolean>;
}
// endregion queue

// region create
export function createQueue(options: QueueOptions): Queue {
  const { pool } = options;
  const now = options.now ?? (() => new Date());
  const visibilityMs = options.visibilityMs ?? 30_000;
  const backoff = options.backoff ?? { baseMs: 1000, maxMs: 60_000 };
  const random = options.random ?? Math.random;
  const defaultMaxAttempts = options.maxAttempts ?? 5;
  const later = (ms: number) => new Date(now().getTime() + ms);
  // endregion create

  // region enqueue
  async function enqueue(job: NewJob, db: Pool | PoolClient = pool): Promise<string> {
    const result = await db.query<{ id: string }>(
      `insert into jobs (kind, payload, priority, max_attempts, run_at, created_at)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [
        job.kind,
        JSON.stringify(job.payload),
        job.priority ?? 0,
        job.maxAttempts ?? defaultMaxAttempts,
        job.runAt ?? now(),
        now(),
      ],
    );
    return result.rows[0]!.id;
  }
  // endregion enqueue

  // region claim
  async function claim(): Promise<ClaimedJob | null> {
    const at = now();
    // 租约到期的任务：领走它的消费者可能已经死了。还有次数就放回队列，没有了进死信
    await pool.query(
      `update jobs
       set status = case when attempts >= max_attempts then 'dead' else 'queued' end,
           last_error = case when attempts >= max_attempts
             then '租约到期 ' || attempts || ' 次：消费者没有在期限内完成或续租' else last_error end,
           finished_at = case when attempts >= max_attempts then $1::timestamptz end,
           run_at = $1, lease_token = null, lease_until = null
       where status = 'running' and lease_until <= $1`,
      [at],
    );
    // 找第一个能做的任务并改成 running，在同一条语句里完成。
    // for update 锁住选中的行，skip locked 跳过别人正锁着的行：两个消费者不会选中同一个任务
    const token = randomUUID();
    const result = await pool.query<JobRow>(
      `update jobs
       set status = 'running', attempts = attempts + 1, lease_token = $2, lease_until = $3
       where id = (
         select id from jobs
         where status = 'queued' and run_at <= $1
         order by priority desc, run_at, id
         limit 1
         for update skip locked
       )
       returning id, kind, payload, attempts, max_attempts`,
      [at, token, later(visibilityMs)],
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    return {
      id: row.id,
      kind: row.kind,
      payload: row.payload,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      leaseToken: token,
    };
  }
  // endregion claim

  // region complete
  async function complete(job: ClaimedJob): Promise<boolean> {
    // 条件里带上令牌：租约到期、被别人领走之后，这里改到 0 行，不会把别人正在做的任务标成完成
    const result = await pool.query(
      `update jobs set status = 'done', finished_at = $3, lease_token = null, lease_until = null
       where id = $1 and status = 'running' and lease_token = $2`,
      [job.id, job.leaseToken, now()],
    );
    return result.rowCount === 1;
  }

  async function extend(job: ClaimedJob): Promise<boolean> {
    const result = await pool.query(
      `update jobs set lease_until = $3 where id = $1 and status = 'running' and lease_token = $2`,
      [job.id, job.leaseToken, later(visibilityMs)],
    );
    return result.rowCount === 1;
  }
  // endregion complete

  // region fail
  async function fail(job: ClaimedJob, error: unknown): Promise<'retry' | 'dead' | 'lost'> {
    const message = error instanceof Error ? error.message : String(error);
    const dead = job.attempts >= job.maxAttempts;
    // 指数退避加抖动：等待的上限随失败次数翻倍、不超过 maxMs，再乘一个随机数错开
    const delay = random() * Math.min(backoff.maxMs, backoff.baseMs * 2 ** (job.attempts - 1));
    const result = await pool.query(
      `update jobs
       set status = $3, last_error = $4, run_at = $5, finished_at = $6,
           lease_token = null, lease_until = null
       where id = $1 and status = 'running' and lease_token = $2`,
      [
        job.id,
        job.leaseToken,
        dead ? 'dead' : 'queued',
        message,
        dead ? now() : later(delay),
        dead ? now() : null,
      ],
    );
    if (result.rowCount !== 1) return 'lost';
    return dead ? 'dead' : 'retry';
  }
  // endregion fail

  return { enqueue, claim, complete, fail, extend };
}

interface JobRow {
  id: string;
  kind: string;
  payload: unknown;
  attempts: number;
  max_attempts: number;
}
