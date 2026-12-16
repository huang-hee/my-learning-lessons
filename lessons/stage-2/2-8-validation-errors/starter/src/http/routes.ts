// 来自 2.7 的参考答案，这一节在它上面改。
// region json
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ChatMessage, ChatSession } from '../domain.ts';
import { SessionError, type SessionService } from '../session-service.ts';

// 对外的 JSON 用下划线命名，和 2.19 规格一致；领域对象里的 ownerId 不返回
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
// endregion json

// region input
type Body = Record<string, unknown>;

function badRequest(reply: FastifyReply, field: string, message: string) {
  return reply
    .code(400)
    .send({ error: { code: 'invalid_request', message, details: { fields: [field] } } });
}

function isObject(value: unknown): value is Body {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** limit 不写时 20，写了就要是 1～100 的整数 */
function parseLimit(value: unknown): number | null {
  if (value === undefined) return 20;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const limit = Number(value);
  return limit >= 1 && limit <= 100 ? limit : null;
}
/** Fastify 自己发现的请求错误：是 Error，带着 4xx 的 statusCode */
function isClientError(error: unknown): error is Error {
  if (!(error instanceof Error) || !('statusCode' in error)) return false;
  const { statusCode } = error;
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500;
}
// endregion input

// region routes
/** 控制器：把 HTTP 请求翻译成服务调用，再把结果翻译成 HTTP 响应，不含业务规则 */
export function addSessionRoutes(api: FastifyInstance, sessions: SessionService): void {
  // 服务层只说「哪类错」，这里翻译成状态码。2.8 会把它换成整个服务统一的错误处理
  // 抛出来的不一定是 Error，参数按 unknown 处理
  api.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof SessionError) {
      const status = error.code === 'not_found' ? 404 : 400;
      const details = error.field === undefined ? {} : { details: { fields: [error.field] } };
      return reply
        .code(status)
        .send({ error: { code: error.code, message: error.message, ...details } });
    }
    // Fastify 自己发现的请求错误（请求体不是 JSON、超过上限），按它默认的格式回
    if (isClientError(error)) return reply.send(error);
    // 其余的都是程序出错：记日志，回 500，原文不发给客户端。
    // 不再往外抛：抛出的不是 Error 时，Fastify 会用 200 把它原样发出去
    request.log.error({ err: error }, '处理请求时出错');
    return reply.code(500).send({ error: { code: 'internal_error', message: '服务内部出错了' } });
  });

  api.post('/sessions', async (request, reply) => {
    const body = request.body;
    if (!isObject(body) || typeof body['title'] !== 'string') {
      return badRequest(reply, 'title', 'title 要是字符串');
    }
    const session = await sessions.create(request.userId, body['title']);
    return reply.code(201).send({ session: sessionJson(session) });
  });
  // endregion routes

  // region list-route
  api.get('/sessions', async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    const limit = parseLimit(query['limit']);
    if (limit === null) return badRequest(reply, 'limit', 'limit 要是 1～100 的整数');
    const before = query['before'];
    if (before !== undefined && typeof before !== 'string') {
      return badRequest(reply, 'before', 'before 只能写一次');
    }
    const page = await sessions.list(request.userId, {
      limit,
      ...(before === undefined ? {} : { before }),
    });
    return { sessions: page.sessions.map(sessionJson), next_cursor: page.nextCursor };
  });
  // endregion list-route

  // region item-routes
  api.get<{ Params: { id: string } }>('/sessions/:id', async (request) => {
    const session = await sessions.get(request.userId, request.params.id);
    return { session: sessionJson(session) };
  });

  api.patch<{ Params: { id: string } }>('/sessions/:id', async (request, reply) => {
    const body = request.body;
    if (!isObject(body) || typeof body['title'] !== 'string') {
      return badRequest(reply, 'title', 'title 要是字符串');
    }
    const session = await sessions.rename(request.userId, request.params.id, body['title']);
    return { session: sessionJson(session) };
  });
  // endregion item-routes

  // region message-routes
  api.post<{ Params: { id: string } }>('/sessions/:id/messages', async (request, reply) => {
    const body = request.body;
    if (!isObject(body) || (body['role'] !== 'user' && body['role'] !== 'assistant')) {
      return badRequest(reply, 'role', 'role 只能是 user 或 assistant');
    }
    if (typeof body['content'] !== 'string') {
      return badRequest(reply, 'content', 'content 要是字符串');
    }
    const message = await sessions.addMessage(request.userId, request.params.id, {
      role: body['role'],
      content: body['content'],
    });
    return reply.code(201).send({ message: messageJson(message) });
  });

  api.get<{ Params: { id: string } }>('/sessions/:id/messages', async (request) => {
    const messages = await sessions.listMessages(request.userId, request.params.id);
    return { messages: messages.map(messageJson) };
  });
}
// endregion message-routes
