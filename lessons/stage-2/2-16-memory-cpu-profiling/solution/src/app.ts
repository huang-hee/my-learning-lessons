// 示例服务：打开消息、流式回复、截断上下文三个接口，外加看内存的调试接口。
// 这个文件是现成的，练习里不用改。

// region imports
import { Readable } from 'node:stream';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ChatModel } from './fake-model.ts';
import { getHistory } from './messages.ts';
import { renderMessage } from './render.ts';
import { streamReply } from './reply.ts';
import { countTokens, fitToContext } from './tokens.ts';
// endregion imports

export interface AppOptions {
  model: ChatModel;
  /** 截断上下文时，一个会话有多少条历史 */
  historySize?: number;
}

// region routes
export function buildApp({ model, historySize = 2000 }: AppOptions): FastifyInstance {
  const app = Fastify();

  app.get<{ Params: { id: string } }>('/api/messages/:id/html', (request, reply) => {
    const rendered = renderMessage(request.params.id);
    if (rendered === null) return reply.code(404).send({ error: { code: 'not_found' } });
    return reply.type('text/html; charset=utf-8').send(rendered.html);
  });

  app.post<{ Params: { id: string } }>('/api/sessions/:id/reply', (request, reply) => {
    const chunks = streamReply(request.params.id, '今天的天气怎么样', model);
    return reply.type('text/plain; charset=utf-8').send(Readable.from(chunks));
  });

  app.post<{ Params: { id: string } }>('/api/sessions/:id/context', (_request, reply) => {
    const history = getHistory(historySize);
    const kept = fitToContext(history, 20_000);
    const tokens = kept.reduce((sum, m) => sum + countTokens(m.content), 0);
    return reply.send({ total: history.length, kept: kept.length, tokens });
  });

  // 调试用：看进程的内存，单位 MB
  app.get('/debug/memory', (_request, reply) => {
    const mb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;
    const { rss, heapTotal, heapUsed, external, arrayBuffers } = process.memoryUsage();
    return reply.send({
      rss: mb(rss),
      heapTotal: mb(heapTotal),
      heapUsed: mb(heapUsed),
      external: mb(external),
      arrayBuffers: mb(arrayBuffers),
    });
  });
  return app;
}
// endregion routes
