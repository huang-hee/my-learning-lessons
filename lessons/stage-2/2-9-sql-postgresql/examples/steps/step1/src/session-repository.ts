// 出自 2.7 分层与依赖注入（lessons/stage-2/2-7-layering-di/solution/src/session-repository.ts），原样带过来。
import type { ChatMessage, ChatSession } from './domain.ts';

// region repository
/**
 * 服务层需要的存储能力。接口由使用它的服务层定义，内存、SQLite、PostgreSQL 各自实现它。
 * 时间进出都是 ISO 8601 的 UTC 字符串。
 */
export interface SessionRepository {
  /** id 已存在时抛错 */
  create(session: ChatSession): Promise<void>;
  /** 不存在返回 null；不判断归属 */
  get(id: string): Promise<ChatSession | null>;
  /** updatedAt 从新到旧、相同时 id 从大到小；before 是上一页最后一条的游标，只返回排在它之后的 */
  listByOwner(ownerId: string, page: { limit: number; before?: string }): Promise<ChatSession[]>;
  /** 改标题和 updatedAt；会话不存在返回 false */
  rename(id: string, title: string, updatedAt: string): Promise<boolean>;
  /** 不改会话的 updatedAt；会话不存在时抛错 */
  addMessage(message: ChatMessage): Promise<void>;
  /** createdAt 从旧到新、相同时 id 从小到大；会话不存在返回空数组 */
  listMessages(sessionId: string): Promise<ChatMessage[]>;
}
// endregion repository
