/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { IncomingMessage } from 'node:http';
import type { Database } from '../db/database.ts';
import type { Run } from '../store/runs.ts';

/*
 * 第 8 步 鉴权与幂等：幂等键
 *
 * readIdempotencyKey：读 Idempotency-Key 请求头；没带返回 undefined；不是 1～255 个可见 ASCII 字符时抛 invalidRequest(['Idempotency-Key'])。
 * requestHashOf：请求内容（input 和 session_id）的指纹，用来判断同一个键是不是同样的请求。
 * findIdempotentReplay：同一 owner 用过这个键时，内容相同返回原任务，内容不同抛 409 idempotency_conflict；没用过返回 undefined。
 */
export function readIdempotencyKey(request: IncomingMessage): string | undefined {
  // 第 8 步之前忽略这个请求头
  return undefined;
}

export function requestHashOf(input: string, sessionId: string | null): string {
  return '';
}

export function findIdempotentReplay(
  db: Database,
  owner: string,
  key: string | undefined,
  requestHash: string,
): Run | undefined {
  return undefined;
}
