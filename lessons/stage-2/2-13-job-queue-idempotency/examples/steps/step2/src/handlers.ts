import type { Pool } from 'pg';
import { consumeQuota } from './quota.ts';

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
 * 给会话生成标题，扣 1 次额度。额度不够时抛出 QuotaExceededError。
 * 起始版本：没有幂等，重复投递几次就扣几次额度。第 3 步改。
 */
export async function generateTitle(
  deps: HandlerDeps,
  payload: GenerateTitlePayload,
): Promise<'done' | 'duplicate'> {
  const { pool, model } = deps;
  const now = deps.now ?? (() => new Date());
  const messages = await pool.query<{ content: string }>(
    'select content from messages where session_id = $1 order by created_at, id limit 6',
    [payload.sessionId],
  );
  const title = (await model(messages.rows.map((row) => row.content))).trim().slice(0, 60);
  if (!(await consumeQuota(pool, payload.userId))) throw new QuotaExceededError(payload.userId);
  await pool.query('update sessions set title = $2, updated_at = $3 where id = $1', [
    payload.sessionId,
    title || '新会话',
    now(),
  ]);
  return 'done';
}
// endregion generate-title
