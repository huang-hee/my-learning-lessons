// 来自 2.7 的参考答案，这一节在它上面改。
// region deps
import { decodeCursor, encodeCursor } from './cursor.ts';
import type { ChatMessage, ChatSession } from './domain.ts';
import { invalidRequest, notFound } from './errors.ts';
import type { SessionRepository } from './session-repository.ts';

/** 服务的全部依赖：都从参数传进来，服务自己不创建任何一个 */
export interface SessionServiceDeps {
  repository: SessionRepository;
  /** 时钟：测试里换成固定的时间 */
  now: () => Date;
  /** 编号生成器：prefix 是 ses 或 msg，返回 ses_… 这样带前缀的编号 */
  newId: (prefix: 'ses' | 'msg') => string;
}
// endregion deps

// region rules
const TITLE_MAX = 60;
const CONTENT_MAX = 8000;

/** 标题去掉首尾空白后要有 1～60 个字符，按码点计（一个汉字、一个表情都算 1） */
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
// endregion rules

// region service
export function createSessionService({ repository, now, newId }: SessionServiceDeps) {
  /** 不存在和属于别人一样处理：对调用方来说都是「没有这个会话」 */
  async function getOwned(ownerId: string, id: string): Promise<ChatSession> {
    const session = await repository.get(id);
    if (session === null || session.ownerId !== ownerId) {
      throw notFound();
    }
    return session;
  }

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
      await repository.create(session);
      return session;
    },

    get: getOwned,

    async rename(ownerId: string, id: string, title: string): Promise<ChatSession> {
      const normalized = normalizeTitle(title);
      const session = await getOwned(ownerId, id);
      const updatedAt = now().toISOString();
      if (!(await repository.rename(id, normalized, updatedAt))) {
        throw notFound();
      }
      return { ...session, title: normalized, updatedAt };
    },
    // endregion service

    // region list
    async list(
      ownerId: string,
      page: { limit: number; before?: string },
    ): Promise<{ sessions: ChatSession[]; nextCursor: string | null }> {
      if (page.before !== undefined && decodeCursor(page.before) === null) {
        throw invalidRequest(['before'], 'before 不是有效的翻页游标');
      }
      // 多取一条：取到了说明后面还有，才给出下一页的游标
      const rows = await repository.listByOwner(ownerId, {
        limit: page.limit + 1,
        ...(page.before === undefined ? {} : { before: page.before }),
      });
      const sessions = rows.slice(0, page.limit);
      const last = sessions.at(-1);
      const hasMore = rows.length > page.limit && last !== undefined;
      return { sessions, nextCursor: hasMore ? encodeCursor(last) : null };
    },
    // endregion list

    // region messages
    async addMessage(
      ownerId: string,
      sessionId: string,
      input: { role: ChatMessage['role']; content: string },
    ): Promise<ChatMessage> {
      checkContent(input.content);
      await getOwned(ownerId, sessionId);
      const message: ChatMessage = {
        id: newId('msg'),
        sessionId,
        role: input.role,
        content: input.content,
        createdAt: now().toISOString(),
      };
      await repository.addMessage(message);
      return message;
    },

    async listMessages(ownerId: string, sessionId: string): Promise<ChatMessage[]> {
      await getOwned(ownerId, sessionId);
      return repository.listMessages(sessionId);
    },
  };
}

export type SessionService = ReturnType<typeof createSessionService>;
// endregion messages
