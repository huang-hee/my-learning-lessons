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
  /** 起始版本：先找到一个排队中的任务，再把它改成 running。第 1 步改 */
  async function claim(): Promise<ClaimedJob | null> {
    const found = await pool.query<{ id: string }>(
      `select id from jobs
       where status = 'queued' and run_at <= $1
       order by priority desc, run_at, id
       limit 1`,
      [now()],
    );
    const id = found.rows[0]?.id;
    if (id === undefined) return null;
    const result = await pool.query<JobRow>(
      `update jobs set status = 'running', attempts = attempts + 1 where id = $1
       returning id, kind, payload, attempts, max_attempts`,
      [id],
    );
    const row = result.rows[0]!;
    return {
      id: row.id,
      kind: row.kind,
      payload: row.payload,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      leaseToken: '',
    };
  }
  // endregion claim

  // region complete
  async function complete(job: ClaimedJob): Promise<boolean> {
    const result = await pool.query(
      `update jobs set status = 'done', finished_at = $2 where id = $1`,
      [job.id, now()],
    );
    return result.rowCount === 1;
  }

  /** 起始版本：不续租。第 1 步改 */
  function extend(job: ClaimedJob): Promise<boolean> {
    void job;
    void later;
    return Promise.resolve(false);
  }
  // endregion complete

  // region fail
  /** 起始版本：失败了就马上放回队列，不等待、不限次数。第 1 步改 */
  async function fail(job: ClaimedJob, error: unknown): Promise<'retry' | 'dead' | 'lost'> {
    void random;
    void backoff;
    void visibilityMs;
    const message = error instanceof Error ? error.message : String(error);
    await pool.query(`update jobs set status = 'queued', last_error = $2 where id = $1`, [
      job.id,
      message,
    ]);
    return 'retry';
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
