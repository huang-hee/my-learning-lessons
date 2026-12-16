// 来自 2.7 的参考答案，原样带过来。
/* eslint-disable @typescript-eslint/require-await -- 接口按 Promise 定义，换成真正异步的数据库时调用方不用改；这个实现没有要等的事 */
// region order
import { decodeCursor, type CursorPosition } from '../cursor.ts';
import type { ChatMessage, ChatSession } from '../domain.ts';
import type { SessionRepository } from '../session-repository.ts';

/** updatedAt 从新到旧，相同时 id 从大到小。会话和游标都有这两个字段，可以直接比较 */
function newestFirst(a: CursorPosition, b: CursorPosition): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** createdAt 从旧到新，相同时 id 从小到大 */
function oldestFirst(a: ChatMessage, b: ChatMessage): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
// endregion order

// region memory
export function createMemorySessionRepository(): SessionRepository {
  const sessions = new Map<string, ChatSession>();
  const messages = new Map<string, ChatMessage[]>();

  // 存进去和取出来都复制一份：调用方改了手上的对象，不能悄悄改掉「数据库」里的数据
  return {
    async create(session) {
      if (sessions.has(session.id)) throw new Error(`会话 ${session.id} 已存在`);
      sessions.set(session.id, { ...session });
      messages.set(session.id, []);
    },

    async get(id) {
      const session = sessions.get(id);
      return session === undefined ? null : { ...session };
    },

    async listByOwner(ownerId, { limit, before }) {
      const cursor = before === undefined ? null : decodeCursor(before);
      return [...sessions.values()]
        .filter((session) => session.ownerId === ownerId)
        .filter((session) => cursor === null || newestFirst(session, cursor) > 0)
        .sort(newestFirst)
        .slice(0, limit)
        .map((session) => ({ ...session }));
    },

    // endregion memory

    // region memory-write
    async rename(id, title, updatedAt) {
      const session = sessions.get(id);
      if (session === undefined) return false;
      sessions.set(id, { ...session, title, updatedAt });
      return true;
    },

    async addMessage(message) {
      const list = messages.get(message.sessionId);
      if (list === undefined) throw new Error(`会话 ${message.sessionId} 不存在`);
      list.push({ ...message });
    },

    async listMessages(sessionId) {
      return (messages.get(sessionId) ?? []).toSorted(oldestFirst).map((m) => ({ ...m }));
    },
  };
}
// endregion memory-write
