import type { Pool } from 'pg';
import { consumeQuota } from './quota.ts';
import { withTransaction } from './with-transaction.ts';

// region types
/** 生成标题的模型：传入会话里的前几条消息，返回标题。判题传入假的，不调用真实模型 */
export type TitleModel = (messages: string[]) => Promise<string>;

export interface GenerateTitlePayload {
  sessionId: string;
  /** 扣谁的额度 */
  userId: string;
  /** 同一次「生成标题」的请求，重复投递多少次都带同一个键 */
  idempotencyKey: string;
}

export interface HandlerDeps {
  pool: Pool;
  model: TitleModel;
  now?: () => Date;
}

export class QuotaExceededError extends Error {
  constructor(userId: string) {
    super(`用户 ${userId} 的额度用完了`);
    this.name = 'QuotaExceededError';
  }
}
// endregion types

// region generate-title
/**
 * 给会话生成标题，扣 1 次额度。同一个幂等键重复投递只生效一次：第一次返回 done，之后返回 duplicate。
 * 额度不够时抛出 QuotaExceededError，什么都不留下，任务按退避重试。
 */
export async function generateTitle(
  deps: HandlerDeps,
  payload: GenerateTitlePayload,
): Promise<'done' | 'duplicate'> {
  const { pool, model } = deps;
  const now = deps.now ?? (() => new Date());
  // 已经处理过就不再调用模型：模型按次收费。这里只是省钱，真正保证只生效一次的是下面事务里的插入
  const seen = await pool.query('select 1 from idempotency_keys where key = $1', [
    payload.idempotencyKey,
  ]);
  if (seen.rowCount === 1) return 'duplicate';

  // 调用模型放在事务外：它要等网络，事务里不要等（2.10）
  const messages = await pool.query<{ content: string }>(
    'select content from messages where session_id = $1 order by created_at, id limit 6',
    [payload.sessionId],
  );
  const title = (await model(messages.rows.map((row) => row.content))).trim().slice(0, 60);

  return withTransaction(pool, async (tx) => {
    // 幂等记录和业务写入在同一个事务里：插入成功才往下做；键已经存在（或别人正插着，等它提交后）改到 0 行
    const inserted = await tx.query(
      'insert into idempotency_keys (key, created_at) values ($1, $2) on conflict (key) do nothing',
      [payload.idempotencyKey, now()],
    );
    if (inserted.rowCount === 0) return 'duplicate';
    // 下面任何一步抛错，事务回滚，上面插入的幂等记录也一起撤销，重试时能重新处理
    if (!(await consumeQuota(tx, payload.userId))) throw new QuotaExceededError(payload.userId);
    await tx.query('update sessions set title = $2, updated_at = $3 where id = $1', [
      payload.sessionId,
      title || '新会话',
      now(),
    ]);
    return 'done';
  });
}
// endregion generate-title
