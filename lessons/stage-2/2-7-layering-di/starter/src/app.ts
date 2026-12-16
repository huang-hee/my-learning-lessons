/* eslint-disable @typescript-eslint/require-await -- 起始代码的路由直接读写 Map，没有要等的事；拆成三层后改为 await 服务 */
import { randomBytes } from 'node:crypto';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyServerOptions,
} from 'fastify';
import { decodeCursor, encodeCursor } from './cursor.ts';
import type { ChatMessage, ChatSession } from './domain.ts';
import { addAuth } from './http/auth.ts';
import { addRequestIdHeader, requestIdOptions } from './http/request-id.ts';

// 起始代码：路由、业务规则、存储、时钟和编号全写在一起。这一节把它拆成控制器、服务、仓储三层。

export interface AppOptions {
  apiKeys: ReadonlyMap<string, string>;
  logger?: FastifyServerOptions['logger'];
}

function sessionJson(session: ChatSession) {
  return {
    id: session.id,
    title: session.title,
    created_at: session.createdAt,
    updated_at: session.updatedAt,
  };
}

function messageJson(message: ChatMessage) {
  return {
    id: message.id,
    session_id: message.sessionId,
    role: message.role,
    content: message.content,
    created_at: message.createdAt,
  };
}

function badRequest(reply: FastifyReply, field: string, message: string) {
  return reply
    .code(400)
    .send({ error: { code: 'invalid_request', message, details: { fields: [field] } } });
}

function notFound(reply: FastifyReply) {
  return reply.code(404).send({ error: { code: 'not_found', message: '会话不存在' } });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 标题去掉首尾空白后要有 1～60 个字符，按码点计；不合格返回 null */
function normalizeTitle(title: string): string | null {
  const trimmed = title.trim();
  const length = [...trimmed].length;
  return length >= 1 && length <= 60 ? trimmed : null;
}

export function buildApp({ apiKeys, logger = false }: AppOptions): FastifyInstance {
  // region store
  // 数据就放在这两个 Map 里，进程一退出就没了
  const sessions = new Map<string, ChatSession>();
  const messages = new Map<string, ChatMessage[]>();
  // endregion store

  const app = Fastify({ logger, ...requestIdOptions });
  addRequestIdHeader(app);
  app.get('/healthz', () => ({ ok: true }));

  app.register(
    async (api) => {
      addAuth(api, apiKeys);

      // 别人的会话和不存在的一样处理
      function findOwned(userId: string, id: string): ChatSession | undefined {
        const session = sessions.get(id);
        return session?.ownerId === userId ? session : undefined;
      }

      // region create-route
      api.post('/sessions', async (request, reply) => {
        const body = request.body;
        if (!isObject(body) || typeof body['title'] !== 'string') {
          return badRequest(reply, 'title', 'title 要是字符串');
        }
        const title = normalizeTitle(body['title']);
        if (title === null) {
          return badRequest(reply, 'title', '标题去掉首尾空白后要有 1～60 个字符');
        }
        const now = new Date().toISOString();
        const session: ChatSession = {
          id: `ses_${randomBytes(12).toString('base64url')}`,
          ownerId: request.userId,
          title,
          createdAt: now,
          updatedAt: now,
        };
        sessions.set(session.id, session);
        messages.set(session.id, []);
        return reply.code(201).send({ session: sessionJson(session) });
      });
      // endregion create-route

      api.get('/sessions', async (request, reply) => {
        const query = request.query as Record<string, unknown>;
        const rawLimit = query['limit'];
        const limit = rawLimit === undefined ? 20 : Number(rawLimit);
        if (
          typeof rawLimit !== 'undefined' &&
          (typeof rawLimit !== 'string' || !/^\d+$/.test(rawLimit))
        ) {
          return badRequest(reply, 'limit', 'limit 要是 1～100 的整数');
        }
        if (limit < 1 || limit > 100) return badRequest(reply, 'limit', 'limit 要是 1～100 的整数');
        const before = query['before'];
        if (before !== undefined && typeof before !== 'string') {
          return badRequest(reply, 'before', 'before 只能写一次');
        }
        const cursor = before === undefined ? null : decodeCursor(before);
        if (before !== undefined && cursor === null) {
          return badRequest(reply, 'before', 'before 不是有效的翻页游标');
        }
        const mine = [...sessions.values()]
          .filter((session) => session.ownerId === request.userId)
          .sort((a, b) =>
            a.updatedAt !== b.updatedAt
              ? a.updatedAt < b.updatedAt
                ? 1
                : -1
              : a.id < b.id
                ? 1
                : a.id > b.id
                  ? -1
                  : 0,
          )
          .filter(
            (session) =>
              cursor === null ||
              session.updatedAt < cursor.updatedAt ||
              (session.updatedAt === cursor.updatedAt && session.id < cursor.id),
          );
        const page = mine.slice(0, limit);
        const last = page.at(-1);
        return {
          sessions: page.map(sessionJson),
          next_cursor: mine.length > limit && last !== undefined ? encodeCursor(last) : null,
        };
      });

      api.get<{ Params: { id: string } }>('/sessions/:id', async (request, reply) => {
        const session = findOwned(request.userId, request.params.id);
        if (session === undefined) return notFound(reply);
        return { session: sessionJson(session) };
      });

      api.patch<{ Params: { id: string } }>('/sessions/:id', async (request, reply) => {
        const body = request.body;
        if (!isObject(body) || typeof body['title'] !== 'string') {
          return badRequest(reply, 'title', 'title 要是字符串');
        }
        const title = normalizeTitle(body['title']);
        if (title === null) {
          return badRequest(reply, 'title', '标题去掉首尾空白后要有 1～60 个字符');
        }
        const session = findOwned(request.userId, request.params.id);
        if (session === undefined) return notFound(reply);
        const renamed = { ...session, title, updatedAt: new Date().toISOString() };
        sessions.set(renamed.id, renamed);
        return { session: sessionJson(renamed) };
      });

      api.post<{ Params: { id: string } }>('/sessions/:id/messages', async (request, reply) => {
        const body = request.body;
        if (!isObject(body) || (body['role'] !== 'user' && body['role'] !== 'assistant')) {
          return badRequest(reply, 'role', 'role 只能是 user 或 assistant');
        }
        const content = body['content'];
        if (typeof content !== 'string') return badRequest(reply, 'content', 'content 要是字符串');
        const length = [...content].length;
        if (length < 1 || length > 8000) {
          return badRequest(reply, 'content', '消息内容要有 1～8000 个字符');
        }
        const session = findOwned(request.userId, request.params.id);
        if (session === undefined) return notFound(reply);
        const message: ChatMessage = {
          id: `msg_${randomBytes(12).toString('base64url')}`,
          sessionId: session.id,
          role: body['role'],
          content,
          createdAt: new Date().toISOString(),
        };
        messages.get(session.id)?.push(message);
        return reply.code(201).send({ message: messageJson(message) });
      });

      api.get<{ Params: { id: string } }>('/sessions/:id/messages', async (request, reply) => {
        const session = findOwned(request.userId, request.params.id);
        if (session === undefined) return notFound(reply);
        return { messages: (messages.get(session.id) ?? []).map(messageJson) };
      });
    },
    { prefix: '/api' },
  );
  return app;
}
