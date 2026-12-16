/* eslint-disable @typescript-eslint/require-await -- 接口按 Promise 定义，这个实现没有要等的事 */
// 内存版的存储：单元测试用它代替数据库。排序和翻页的写法出自 2.7 的内存仓储。
import { decodeCursor, type CursorPosition } from './cursor.ts';
import type { ChatMessage, ChatSession } from './domain.ts';
import type { Store, StoreTx } from './store.ts';

/** updatedAt 从新到旧，相同时 id 从大到小 */
function newestFirst(a: CursorPosition, b: CursorPosition): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** createdAt 从旧到新，相同时 id 从小到大 */
function oldestFirst(a: ChatMessage, b: ChatMessage): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

interface Data {
  sessions: Map<string, ChatSession>;
  messages: Map<string, ChatMessage>;
  quotas: Map<string, number>;
  /** 键是 ownerId + 换行 + 幂等键，值是消息编号 */
  idempotency: Map<string, string>;
}

export function createMemoryStore(): Store {
  let data: Data = {
    sessions: new Map(),
    messages: new Map(),
    quotas: new Map(),
    idempotency: new Map(),
  };
  /** 事务一个接一个执行：回滚时整份恢复，不能和别的事务交错 */
  let queue: Promise<unknown> = Promise.resolve();

  // 存进去和取出来都复制一份：调用方改了手上的对象，不能悄悄改掉「数据库」里的数据
  const tx: StoreTx = {
    async create(session) {
      if (data.sessions.has(session.id)) throw new Error(`会话 ${session.id} 已存在`);
      data.sessions.set(session.id, { ...session });
    },
    async get(id) {
      const session = data.sessions.get(id);
      return session === undefined ? null : { ...session };
    },
    async listByOwner(ownerId, { limit, before }) {
      const cursor = before === undefined ? null : decodeCursor(before);
      return [...data.sessions.values()]
        .filter((session) => session.ownerId === ownerId)
        .filter((session) => cursor === null || newestFirst(session, cursor) > 0)
        .sort(newestFirst)
        .slice(0, limit)
        .map((session) => ({ ...session }));
    },
    async rename(id, title, updatedAt) {
      const session = data.sessions.get(id);
      if (session === undefined) return false;
      data.sessions.set(id, { ...session, title, updatedAt });
      return true;
    },
    async addMessage(message) {
      if (!data.sessions.has(message.sessionId))
        throw new Error(`会话 ${message.sessionId} 不存在`);
      if (data.messages.has(message.id)) throw new Error(`消息 ${message.id} 已存在`);
      data.messages.set(message.id, { ...message });
    },
    async listMessages(sessionId) {
      return [...data.messages.values()]
        .filter((message) => message.sessionId === sessionId)
        .sort(oldestFirst)
        .map((message) => ({ ...message }));
    },
    async consumeQuota(userId, initial) {
      const remaining = data.quotas.get(userId) ?? initial;
      if (remaining <= 0) return false;
      data.quotas.set(userId, remaining - 1);
      return true;
    },
    async claimIdempotencyKey(ownerId, key, messageId) {
      const earlier = data.idempotency.get(`${ownerId}\n${key}`);
      if (earlier !== undefined) return { ...data.messages.get(earlier)! };
      data.idempotency.set(`${ownerId}\n${key}`, messageId);
      return null;
    },
  };

  return {
    ...tx,
    transaction<T>(work: (tx: StoreTx) => Promise<T>): Promise<T> {
      const run = queue.then(async () => {
        const snapshot = structuredClone(data);
        try {
          return await work(tx);
        } catch (error) {
          data = snapshot;
          throw error;
        }
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}
