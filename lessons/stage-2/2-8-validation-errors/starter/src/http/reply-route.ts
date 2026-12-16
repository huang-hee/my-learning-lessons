// 生成回复的接口：以 SSE 流式返回。流式响应的写法 2.5、2.6 讲过，这里只看出错的部分。
// region imports
import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { SessionBusyError, type ReplyService } from '../reply-service.ts';

// endregion imports

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// region events
async function* replyEvents(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  try {
    for await (const text of chunks) yield sseEvent('delta', { text });
    yield sseEvent('done', {});
  } catch (thrown) {
    yield sseEvent('error', { message: String(thrown) });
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
    let chunks: AsyncIterable<string>;
    try {
      chunks = await replies.start(request.userId, request.params.id, controller.signal);
    } catch (error) {
      if (error instanceof SessionBusyError)
        return reply.code(409).send({ message: error.message });
      throw error;
    }
    return reply
      .header('content-type', 'text/event-stream; charset=utf-8')
      .header('cache-control', 'no-cache')
      .header('x-accel-buffering', 'no')
      .send(Readable.from(replyEvents(chunks)));
  });
}
// endregion route
