// 生成回复的接口：以 SSE 流式返回。流式响应的写法 2.5、2.6 讲过，这里只看出错的部分。
// region imports
import { Readable } from 'node:stream';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { errorBody, logUnexpected, toAppError } from '../error-handler.ts';
import type { ReplyService } from '../reply-service.ts';

// endregion imports

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// region events
/**
 * 响应头已经发出，状态码改不了了：出错时发一条 error 事件，格式和错误响应体一样，然后结束。
 * first 是发响应头之前已经拿到的第一片
 */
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
  } catch (thrown) {
    // 客户端走了，模型是被取消的：不是程序的错，不记 error，也没人收 error 事件
    if (signal.aborted) return;
    const error = toAppError(thrown);
    logUnexpected(log, error);
    yield sseEvent('error', errorBody(error));
  } finally {
    // 客户端断开时 Fastify 销毁这个流，这里接着让模型的生成器也结束
    await chunks.return?.();
  }
}
// endregion events

// region route
export function addReplyRoute(api: FastifyInstance, replies: ReplyService): void {
  api.post<{ Params: { id: string } }>('/sessions/:id/reply', async (request, reply) => {
    // 客户端提前断开时取消模型
    const controller = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableFinished) controller.abort();
    });
    // 检查（会话在不在、忙不忙）在发响应头之前做完：失败就是普通的错误响应
    const stream = await replies.start(request.userId, request.params.id, controller.signal);
    // 拿到第一片再发响应头：模型一开始就出错（连不上、限流），错误处理函数还能回对应的状态码
    const chunks = stream[Symbol.asyncIterator]();
    let first: IteratorResult<string>;
    try {
      first = await chunks.next();
    } catch (thrown) {
      // 客户端在第一片之前就走了：不当成程序的错，也没人收响应
      if (controller.signal.aborted) return reply;
      throw thrown;
    }
    return reply
      .header('content-type', 'text/event-stream; charset=utf-8')
      .header('cache-control', 'no-cache')
      .header('x-accel-buffering', 'no')
      .send(Readable.from(replyEvents(first, chunks, controller.signal, request.log)));
  });
}
// endregion route
