// 路由出自 2.8 的 routes.ts，去掉了改名，发消息加上了 Idempotency-Key。
// region json
import type { FastifyInstance } from 'fastify';
import type { ChatMessage, ChatSession } from '../domain.ts';
import type { SessionService } from '../session-service.ts';
import { idempotencyKey, listQuery, messageBody, parse, titleBody } from '../validation.ts';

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

  api.get<{ Params: { id: string } }>('/sessions/:id', async (request) => {
    const session = await sessions.get(request.userId, request.params.id);
    return { session: sessionJson(session) };
  });
  // endregion routes

  // region message-routes
  api.post<{ Params: { id: string } }>('/sessions/:id/messages', async (request, reply) => {
    const input = parse(messageBody, request.body);
    // Node 把请求头名统一转成小写，这里只能用小写去读
    const key = idempotencyKey(request.headers['idempotency-key']);
    const { message, replayed } = await sessions.addMessage(
      request.userId,
      request.params.id,
      input,
      key,
    );
    // 第一次写入返回 201；同一个幂等键的重试返回 200 和同一条消息
    return reply.code(replayed ? 200 : 201).send({ message: messageJson(message) });
  });

  api.get<{ Params: { id: string } }>('/sessions/:id/messages', async (request) => {
    const messages = await sessions.listMessages(request.userId, request.params.id);
    return { messages: messages.map(messageJson) };
  });
}
// endregion message-routes
