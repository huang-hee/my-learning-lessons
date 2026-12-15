/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { IncomingMessage } from 'node:http';
import type { App } from '../app.ts';
import type { Run } from '../store/runs.ts';
import { todo } from '../todo.ts';

export interface CreateRunResult {
  run: Run;
  /** false 表示幂等重放，返回的是已有的任务。 */
  created: boolean;
}

/*
 * 第 2 步 发起任务
 *
 * 按规格的顺序处理（spec/README.md「发起任务」）：
 * 1. 校验请求体：input 是 1～8000 个字符（按码点计，可用 text.ts 的 characterCount），
 *    session_id 是字符串或 null；不合法时抛 http/errors.ts 的 invalidRequest([字段名])。
 * 2. 幂等键：调用 services/idempotency.ts 的 readIdempotencyKey、requestHashOf、findIdempotentReplay
 *    （它们第 8 步才实现，现在总是「没有重放」），有重放时直接返回 { run, created: false }。
 * 3. 传了 session_id 但会话不存在或不属于 owner：抛 notFound('会话')。
 * 4. 会话里已有未结束的任务：抛 409 session_busy。
 * 5. 需要时新建会话、写入任务（queued）、把 input 写成一条 user 消息。
 * 第 2～5 条的检查和写入放进同一个写事务（db/database.ts 的 transaction）：
 *    先检查、后插入之间要是有空隙，并发请求可能都通过检查。
 * 6. 先取出刚创建的任务作为响应（创建那一刻的快照，状态 queued），再调用 app.executor.start(runId)
 *    开始执行（第 4 步才实现），返回 { run: 快照, created: true }。
 */
export function createRun(
  app: App,
  owner: string,
  request: IncomingMessage,
  body: Record<string, unknown>,
): CreateRunResult {
  return todo(2, '实现 services/create-run.ts 的 createRun');
}
