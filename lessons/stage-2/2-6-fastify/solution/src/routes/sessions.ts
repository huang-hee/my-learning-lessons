// region imports
import type { FastifyPluginCallback } from 'fastify';
import type { SessionStore } from '../sessions.ts';
// endregion imports

// region schemas
/** 响应的 Schema：只有这里列出的字段会被写进响应，其余的直接丢掉 */
const responseSchema = {
  200: {
    type: 'object',
    properties: {
      session: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          created_at: { type: 'string' },
          updated_at: { type: 'string' },
        },
      },
    },
  },
} as const;
// endregion schemas

// region route
export interface SessionRouteOptions {
  sessions: SessionStore;
}

export const sessionRoutes: FastifyPluginCallback<SessionRouteOptions> = (
  api,
  { sessions },
  done,
) => {
  api.get<{ Params: { id: string } }>(
    '/sessions/:id',
    { schema: { response: responseSchema } },
    async (request, reply) => {
      const row = await sessions.get(request.params.id);
      // 别人的会话和不存在的一样回 404：不让人试出哪些编号存在。
      // 编号格式不对的一定查不到，也走这里，不另回 400
      if (row === null || row.owner_id !== request.userId) {
        return reply.code(404).send({ error: { code: 'not_found', message: '会话不存在' } });
      }
      return { session: row };
    },
  );
  done();
};
// endregion route
