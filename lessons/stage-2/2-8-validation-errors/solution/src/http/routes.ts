// 来自 2.7 的参考答案，这一节在它上面改。
// region json
import type { FastifyInstance } from 'fastify';
import type { ChatMessage, ChatSession } from '../domain.ts';
import type { SessionService } from '../session-service.ts';
import { listQuery, messageBody, parse, titleBody } from '../validation.ts';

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

// region routes
/** 控制器：parse 把请求变成可信的类型，交给服务，结果转成 JSON。出错一律抛出，由统一的错误处理接住 */
export function addSessionRoutes(api: FastifyInstance, sessions: SessionService): void {
  api.post('/sessions', async (request, reply) => {
    const { title } = parse(titleBody, request.body);
    const session = await sessions.create(request.userId, title);
    return reply.code(201).send({ session: sessionJson(session) });
  });

  api.get('/sessions', async (request) => {
    const { limit, before } = parse(listQuery, request.query);
    const page = await sessions.list(request.userId, {
      limit,
      ...(before === undefined ? {} : { before }),
    });
    return { sessions: page.sessions.map(sessionJson), next_cursor: page.nextCursor };
  });
  // endregion routes

  // region item-routes
  api.get<{ Params: { id: string } }>('/sessions/:id', async (request) => {
    const session = await sessions.get(request.userId, request.params.id);
    return { session: sessionJson(session) };
  });

  api.patch<{ Params: { id: string } }>('/sessions/:id', async (request) => {
    const { title } = parse(titleBody, request.body);
    const session = await sessions.rename(request.userId, request.params.id, title);
    return { session: sessionJson(session) };
  });

  api.post<{ Params: { id: string } }>('/sessions/:id/messages', async (request, reply) => {
    const input = parse(messageBody, request.body);
    const message = await sessions.addMessage(request.userId, request.params.id, input);
    return reply.code(201).send({ message: messageJson(message) });
  });

  api.get<{ Params: { id: string } }>('/sessions/:id/messages', async (request) => {
    const messages = await sessions.listMessages(request.userId, request.params.id);
    return { messages: messages.map(messageJson) };
  });
}
// endregion item-routes
