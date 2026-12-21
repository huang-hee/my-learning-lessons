import type { IncomingMessage } from 'node:http';
import { sha256 } from '../hash.ts';
import type { Database } from '../db/database.ts';
import { ApiError, invalidRequest } from '../http/errors.ts';
import { findRunByIdempotencyKey, type Run } from '../store/runs.ts';
import { characterCount } from '../text.ts';

// region 幂等键
/** 读取 Idempotency-Key 请求头；没带时返回 undefined，带了但长度不在 1～255 时报错。 */
export function readIdempotencyKey(request: IncomingMessage): string | undefined {
  const value = request.headers['idempotency-key'];
  if (value === undefined) return undefined;
  const key = Array.isArray(value) ? value.join(',') : value;
  const length = characterCount(key);
  if (length < 1 || length > 255) throw invalidRequest(['Idempotency-Key']);
  return key;
}

/** 请求内容的指纹：同一个幂等键，用它判断两次请求是不是「同样的请求」。 */
export function requestHashOf(
  input: string,
  sessionId: string | null,
  snapshot: Run['agentSnapshot'],
): string {
  // 旧任务沿用原指纹，升级后仍可以用相同幂等键重试。
  return sha256(
    JSON.stringify(snapshot === null ? [input, sessionId] : [input, sessionId, snapshot]),
  );
}

/**
 * 同一调用方用过这个键：内容相同返回原任务（客户端超时重试时不会重复创建），
 * 内容不同说明客户端误用了键，返回 409。没用过时返回 undefined，正常创建。
 */
export function findIdempotentReplay(
  db: Database,
  owner: string,
  key: string | undefined,
  requestHash: string,
): Run | undefined {
  if (key === undefined) return undefined;
  const existing = findRunByIdempotencyKey(db, owner, key);
  if (existing === undefined) return undefined;
  if (existing.requestHash !== requestHash) {
    throw new ApiError(409, 'idempotency_conflict', '同一个 Idempotency-Key 已用于不同的请求内容');
  }
  return existing;
}
// endregion 幂等键
