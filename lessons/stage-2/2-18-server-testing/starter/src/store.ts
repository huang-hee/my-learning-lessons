// 存储的接口：服务层只认它，内存版（单元测试用）和 PostgreSQL 版（上线用）各实现一份。
import type { ChatMessage } from './domain.ts';
import type { SessionRepository } from './session-repository.ts';

// region store
/** 一个事务里能做的事：会话和消息的读写，加上额度和幂等记录 */
export interface StoreTx extends SessionRepository {
  /** 扣 1 条消息额度，用户没有额度记录时先按 initial 建一条。已经用完返回 false */
  consumeQuota(userId: string, initial: number): Promise<boolean>;
  /**
   * 占住幂等键：这个用户没用过这个键时，记下它对应 messageId，返回 null；
   * 用过时返回当时写下的那条消息。
   */
  claimIdempotencyKey(ownerId: string, key: string, messageId: string): Promise<ChatMessage | null>;
}

export interface Store extends SessionRepository {
  /** 在一个事务里执行 work：work 抛错时，它做过的写入全部撤销 */
  transaction<T>(work: (tx: StoreTx) => Promise<T>): Promise<T>;
}
// endregion store
