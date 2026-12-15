import { randomBytes } from 'node:crypto';

export type IdPrefix = 'run' | 'ses' | 'msg' | 'call' | 'note';

/** 带前缀的随机 id：看到 id 就知道是什么东西，排查日志时很有用。 */
export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomBytes(12).toString('base64url')}`;
}
