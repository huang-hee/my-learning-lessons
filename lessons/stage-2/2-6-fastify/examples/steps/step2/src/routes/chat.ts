// region imports
import { Readable } from 'node:stream';
import type { FastifyBaseLogger, FastifyPluginCallback } from 'fastify';
import type { ChatModel, ChatTurn } from '../model.ts';
import { sseEvent } from '../sse.ts';
// endregion imports

// region body-schema
/** 请求体的 JSON Schema：Fastify 在调用处理函数之前校验，不符合就回 400 */
const bodySchema = {
  type: 'object',
  required: ['messages'],
  properties: {
    messages: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['role', 'content'],
        properties: {
          role: { enum: ['user', 'assistant'] },
          content: { type: 'string' },
        },
      },
    },
  },
} as const;
// endregion body-schema

// region events
/** 服务关闭时取消模型用的原因，和客户端断开区分开 */
const SHUTDOWN = new Error('服务正在关闭');

/** 把模型的输出变成 SSE 事件。first 是发响应头之前已经拿到的第一片 */
async function* replyEvents(
  first: IteratorResult<string>,
  chunks: AsyncIterator<string>,
  signal: AbortSignal,
  log: FastifyBaseLogger,
): AsyncGenerator<string> {
  try {
    for (let item = first; item.done !== true; item = await chunks.next()) {
      yield sseEvent('delta', { text: item.value });
    }
    yield sseEvent('done', {});
  } catch (error) {
    if (signal.aborted && signal.reason !== SHUTDOWN) return; // 客户端走了
    const shutdown = signal.reason === SHUTDOWN;
    if (!shutdown) log.error({ err: error }, '生成回复时出错');
    const body = shutdown
      ? { error: { code: 'service_unavailable', message: '服务正在重启，请稍后重试' } }
      : { error: { code: 'internal_error', message: '生成回复时出错，回复不完整' } };
    yield sseEvent('error', body);
  } finally {
    // 客户端断开时 Fastify 销毁这个流，这里接着让模型的生成器也结束
    await chunks.return?.();
  }
}
// endregion events

// region route
export interface ChatRouteOptions {
  model: ChatModel;
}

export const chatRoute: FastifyPluginCallback<ChatRouteOptions> = (api, { model }, done) => {
  /** 正在进行的流：关闭时逐个结束，并等它们的连接关掉 */
  const active = new Map<AbortController, Promise<void>>();

  api.post<{ Body: { messages: ChatTurn[] } }>(
    '/chat',
    { schema: { body: bodySchema } },
    async (request, reply) => {
      const controller = new AbortController();
      const closed = new Promise<void>((resolve) => {
        reply.raw.on('close', () => {
          // 客户端提前断开时取消模型
          if (!reply.raw.writableFinished) controller.abort();
          active.delete(controller);
          resolve();
        });
      });
      active.set(controller, closed);

      // endregion route
      // region handler
      const chunks = model(request.body.messages, controller.signal)[Symbol.asyncIterator]();
      let first: IteratorResult<string>;
      try {
        first = await chunks.next(); // 拿到第一片再发响应头：在这之前出错还能回 500
      } catch (error) {
        // 客户端在第一片之前就走了：模型是被取消的，不是程序的错，也没人收响应
        if (controller.signal.aborted && controller.signal.reason !== SHUTDOWN) return reply;
        request.log.error({ err: error }, '生成回复时出错');
        return reply
          .code(500)
          .send({ error: { code: 'internal_error', message: '生成回复时出错' } });
      }
      return reply
        .header('content-type', 'text/event-stream; charset=utf-8')
        .header('cache-control', 'no-cache')
        .header('x-accel-buffering', 'no')
        .send(Readable.from(replyEvents(first, chunks, controller.signal, request.log)));
    },
  );
  // endregion handler

  // region pre-close
  // app.close() 时先结束在途的流，等它们的连接关掉；之后 Fastify 关空闲连接时就能一并关掉
  api.addHook('preClose', async () => {
    const closing = [...active.values()];
    for (const controller of active.keys()) controller.abort(SHUTDOWN);
    await Promise.all(closing);
  });

  done();
};
// endregion pre-close
