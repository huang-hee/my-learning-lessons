// 示例服务：接口 → 数据库 → 模型 → 工具。日志、链路、指标都从这里接进去。
// 这个文件是现成的，练习里不用改。

// region imports
import { Readable } from 'node:stream';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AgentMetrics } from './agent-metrics.ts';
import { replyEvents } from './chat.ts';
import { runWithContext, type Log } from './context.ts';
import { registerErrorHandler } from './error-handler.ts';
import { invalidRequest } from './errors.ts';
import type { ChatModel, Db, ToolClient } from './fakes.ts';
import { addAuth } from './http/auth.ts';
import { addRequestIdHeader, requestIdOptions } from './http/request-id.ts';
import type { LoopMonitor } from './loop-monitor.ts';
import type { Registry } from './metrics.ts';
import { traceRequests, type Tracing } from './tracing.ts';

export interface AppDeps {
  /** createLogger() 返回的日志器 */
  logger: Log;
  tracing: Tracing;
  registry: Registry;
  metrics: AgentMetrics;
  db: Db;
  model: ChatModel;
  tools: ToolClient;
  /** 密钥 → 用户编号 */
  apiKeys: ReadonlyMap<string, string>;
  /** 2.2 写的事件循环监控；给了就把它的快照放进 /metrics */
  loopMonitor?: LoopMonitor;
}
// endregion imports

// region build
export function buildApp(deps: AppDeps): FastifyInstance {
  const { logger, tracing, registry, apiKeys } = deps;
  const app = Fastify({ loggerInstance: logger, ...requestIdOptions });
  addRequestIdHeader(app);
  registerErrorHandler(app);

  // 先开 span，再进请求上下文：后面的钩子和处理函数里，两样都有
  traceRequests(app, tracing);
  app.addHook('onRequest', (request, _reply, done) => {
    runWithContext({ reqId: request.id, log: request.log }, done);
  });
  addHttpMetrics(app, registry);

  app.get('/healthz', () => ({ ok: true }));
  app.get('/metrics', (_request, reply) => {
    if (deps.loopMonitor !== undefined) setLoopGauges(registry, deps.loopMonitor);
    return reply.type('text/plain; version=0.0.4; charset=utf-8').send(registry.render());
  });
  app.register(
    (api, _options, done) => {
      addAuth(api, apiKeys);
      addReplyRoute(api, deps);
      done();
    },
    { prefix: '/api' },
  );
  return app;
}
// endregion build

// region http-metrics
function addHttpMetrics(app: FastifyInstance, registry: Registry): void {
  const requests = registry.counter('http_requests_total', '处理完的 HTTP 请求数');
  const durations = registry.histogram(
    'http_request_duration_seconds',
    '收到请求到响应发完的时间',
    [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  );
  app.addHook('onResponse', async (request, reply) => {
    // 标签用路由模板 /api/sessions/:id/reply，不用 request.url：地址里带着会话编号
    const route = request.routeOptions.url ?? 'unmatched';
    const status = String(reply.statusCode);
    requests.inc({ method: request.method, route, status });
    durations.observe(reply.elapsedTime / 1000, { method: request.method, route });
  });
}

/** 2.2 的快照单位是毫秒，指标一律用秒；每次读 /metrics 拿到的是上次读之后这段时间的值 */
function setLoopGauges(registry: Registry, monitor: LoopMonitor): void {
  const { p99Ms, maxMs, utilization } = monitor.snapshot();
  registry.gauge('nodejs_eventloop_delay_p99_seconds', '事件循环延迟的 P99').set(p99Ms / 1000);
  registry.gauge('nodejs_eventloop_delay_max_seconds', '事件循环延迟的最大值').set(maxMs / 1000);
  registry.gauge('nodejs_eventloop_utilization_ratio', '事件循环利用率').set(utilization);
}
// endregion http-metrics

// region reply-route
function addReplyRoute(api: FastifyInstance, deps: AppDeps): void {
  const { db, model, tracing, metrics } = deps;
  api.post<{ Params: { id: string } }>('/sessions/:id/reply', async (request, reply) => {
    const content = (request.body as { content?: unknown } | undefined)?.content;
    if (typeof content !== 'string' || content.trim() === '') {
      throw invalidRequest(['content'], 'content 必须是不为空的字符串');
    }
    const sessionId = request.params.id;
    const turn = metrics.startTurn({ model: model.name, userId: request.userId, sessionId });
    request.log.info({ sessionId, message: { role: 'user', content } }, '收到消息');

    // 读历史放在发响应头之前：失败了还能回一个普通的 500
    const history = await tracing
      .withSpan('db.loadHistory', () => db.loadHistory(sessionId))
      .catch((thrown: unknown) => {
        turn.end();
        throw thrown;
      });
    const events = replyEvents(
      { sessionId, history, content, turn },
      { ...deps, log: request.log },
    );
    return reply
      .header('content-type', 'text/event-stream; charset=utf-8')
      .header('cache-control', 'no-cache')
      .send(Readable.from(events));
  });
}
// endregion reply-route
