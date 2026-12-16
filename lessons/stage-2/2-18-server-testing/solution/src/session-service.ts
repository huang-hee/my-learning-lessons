// 会话服务的业务规则。create、get、list 出自 2.7、2.8 的 session-service.ts，
// addMessage 加上了额度和幂等。服务只认 Store 接口，不知道背后是内存还是 PostgreSQL。
// region deps
import { encodeCursor, decodeCursor } from './cursor.ts';
import type { ChatMessage, ChatSession } from './domain.ts';
import { AppError, invalidRequest, notFound } from './errors.ts';
import type { Store } from './store.ts';

export interface SessionServiceDeps {
  store: Store;
  /** 时钟：测试里换成固定的时间 */
  now: () => Date;
  /** 编号生成器：prefix 是 ses 或 msg，返回 ses_… 这样带前缀的编号 */
  newId: (prefix: 'ses' | 'msg') => string;
  /** 每个用户能发的消息条数，默认 1000 */
  messageQuota?: number;
}
// endregion deps

const TITLE_MAX = 60;
const CONTENT_MAX = 8000;

/** 标题去掉首尾空白后要有 1～60 个字符，按码点计 */
function normalizeTitle(title: string): string {
  const trimmed = title.trim();
  const length = [...trimmed].length;
  if (length < 1 || length > TITLE_MAX) {
    throw invalidRequest(['title'], `标题去掉首尾空白后要有 1～${TITLE_MAX} 个字符`);
  }
  return trimmed;
}

function checkContent(content: string): void {
  const length = [...content].length;
  if (length < 1 || length > CONTENT_MAX) {
    throw invalidRequest(['content'], `消息内容要有 1～${CONTENT_MAX} 个字符`);
  }
}

export function createSessionService({
  store,
  now,
  newId,
  messageQuota = 1000,
}: SessionServiceDeps) {
  // region get-owned
  /** 不存在和属于别人一样处理：对调用方来说都是「没有这个会话」 */
  async function getOwned(ownerId: string, id: string): Promise<ChatSession> {
    const session = await store.get(id);
    if (session === null || session.ownerId !== ownerId) {
      throw notFound();
    }
    return session;
  }
  // endregion get-owned

  return {
    async create(ownerId: string, title: string): Promise<ChatSession> {
      const time = now().toISOString();
      const session: ChatSession = {
        id: newId('ses'),
        ownerId,
        title: normalizeTitle(title),
        createdAt: time,
        updatedAt: time,
      };
      await store.create(session);
      return session;
    },

    get: getOwned,

    // region list
    async list(
      ownerId: string,
      page: { limit: number; before?: string },
    ): Promise<{ sessions: ChatSession[]; nextCursor: string | null }> {
      if (page.before !== undefined && decodeCursor(page.before) === null) {
        throw invalidRequest(['before'], 'before 不是有效的翻页游标');
      }
      // 多取一条：取到了说明后面还有，才给出下一页的游标
      const rows = await store.listByOwner(ownerId, {
        limit: page.limit + 1,
        ...(page.before === undefined ? {} : { before: page.before }),
      });
      const sessions = rows.slice(0, page.limit);
      const last = sessions.at(-1);
      const hasMore = rows.length > page.limit && last !== undefined;
      return { sessions, nextCursor: hasMore ? encodeCursor(last) : null };
    },
    // endregion list

    // region add-message
    /** replayed 为 true：这个幂等键用过，返回的是当时写下的那条消息，这次什么也没写 */
    async addMessage(
      ownerId: string,
      sessionId: string,
      input: { role: ChatMessage['role']; content: string },
      idempotencyKey?: string,
    ): Promise<{ message: ChatMessage; replayed: boolean }> {
      checkContent(input.content);
      await getOwned(ownerId, sessionId);
      const message: ChatMessage = {
        id: newId('msg'),
        sessionId,
        role: input.role,
        content: input.content,
        createdAt: now().toISOString(),
      };
      return store.transaction(async (tx) => {
        if (idempotencyKey !== undefined) {
          const earlier = await tx.claimIdempotencyKey(ownerId, idempotencyKey, message.id);
          if (earlier !== null) return { message: sameRequest(earlier, message), replayed: true };
        }
        await tx.addMessage(message);
        // 额度最后扣：扣不到就抛错，这个事务里写下的消息和幂等记录一起撤销
        if (!(await tx.consumeQuota(ownerId, messageQuota))) {
          throw new AppError('quota_exceeded', '消息额度已经用完', 429);
        }
        return { message, replayed: false };
      });
    },
    // endregion add-message

    async listMessages(ownerId: string, sessionId: string): Promise<ChatMessage[]> {
      await getOwned(ownerId, sessionId);
      return store.listMessages(sessionId);
    },
  };
}

/** 同一个幂等键再次出现：内容一样就是重试，返回上次的结果；内容不一样是用错了键 */
function sameRequest(earlier: ChatMessage, attempt: ChatMessage): ChatMessage {
  if (
    earlier.sessionId !== attempt.sessionId ||
    earlier.role !== attempt.role ||
    earlier.content !== attempt.content
  ) {
    throw new AppError(
      'idempotency_conflict',
      '这个 Idempotency-Key 已经用在了内容不同的请求上',
      409,
    );
  }
  return earlier;
}

export type SessionService = ReturnType<typeof createSessionService>;
