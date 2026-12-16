// 链路追踪：一次请求经过的每一步记成一个 span，按父子关系连成一棵树；跨服务时用 traceparent 请求头接上。

// region imports
import {
  context,
  propagation,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { SimpleSpanProcessor, TracerProvider, type SpanExporter } from '@opentelemetry/sdk-trace';
import type { FastifyInstance, FastifyRequest } from 'fastify';
// endregion imports

// region types
export interface Tracing {
  readonly tracer: Tracer;
  /** 把 fn 记成一个 span：fn 里再开的 span 都是它的子 span；fn 抛错时标记错误并原样抛出 */
  withSpan<T>(name: string, fn: (span: Span) => Promise<T>, attributes?: Attributes): Promise<T>;
  /** 把一个流记成一个 span：从开始读到读完（或出错、被提前结束）才结束 */
  traceStream<T>(name: string, source: AsyncIterable<T>, attributes?: Attributes): AsyncIterable<T>;
  /** 返回一份加上了 traceparent 的请求头，调用下游服务时用 */
  injectHeaders(headers: Record<string, string>): Record<string, string>;
  shutdown(): Promise<void>;
}

export interface TracingOptions {
  /** 结束的 span 交给谁：判题和示例收进内存，线上发给追踪系统 */
  exporter: SpanExporter;
  serviceName?: string;
}
// endregion types

// region globals
/**
 * 两样全局的东西，整个进程只注册一次：
 * 上下文管理器让「当前 span」跟着 await 走（内部就是 AsyncLocalStorage）；
 * 传播器负责把当前 span 写进 traceparent、从 traceparent 读出上游的 span。
 */
function registerGlobals(): void {
  const manager = new AsyncLocalStorageContextManager().enable();
  if (!context.setGlobalContextManager(manager)) manager.disable(); // 已经注册过了
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
}

function markError(span: Span, thrown: unknown): void {
  const error = thrown instanceof Error ? thrown : new Error(String(thrown));
  span.recordException(error);
  span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
}
// endregion globals

// region with-span
function runInSpan<T>(
  tracer: Tracer,
  name: string,
  fn: (span: Span) => Promise<T>,
  attributes?: Attributes,
): Promise<T> {
  // startActiveSpan：新 span 的父亲是当前的 span；fn 执行期间（包括它 await 的一切）新 span 是「当前」
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn(span);
    } catch (thrown) {
      markError(span, thrown);
      throw thrown;
    } finally {
      span.end();
    }
  });
}
// endregion with-span

// region trace-stream
async function* streamInSpan<T>(
  tracer: Tracer,
  name: string,
  source: AsyncIterable<T>,
  attributes?: Attributes,
): AsyncGenerator<T> {
  const span = tracer.startSpan(name, { attributes });
  try {
    for await (const item of source) yield item;
  } catch (thrown) {
    markError(span, thrown);
    throw thrown;
  } finally {
    span.end(); // 读完、出错、读的一方提前结束（break、断开）都会走到这里
  }
}
// endregion trace-stream

// region create
export function createTracing({ exporter, serviceName = 'chat-service' }: TracingOptions): Tracing {
  registerGlobals();
  // 结束的 span 交给处理器，处理器交给 exporter；SimpleSpanProcessor 每结束一个就交一个
  const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
  const tracer = provider.getTracer(serviceName);
  return {
    tracer,
    withSpan: (name, fn, attributes) => runInSpan(tracer, name, fn, attributes),
    traceStream: (name, source, attributes) => streamInSpan(tracer, name, source, attributes),
    injectHeaders(headers) {
      const result = { ...headers };
      propagation.inject(context.active(), result); // 把当前 span 写成 traceparent
      return result;
    },
    shutdown: () => provider.shutdown(),
  };
}
// endregion create

// region trace-requests
/** 给每个请求开一个 SERVER span：接上上游的 traceparent，响应真正结束时才结束 */
export function traceRequests(app: FastifyInstance, { tracer }: Tracing): void {
  const spans = new WeakMap<FastifyRequest, Span>();

  app.addHook('onRequest', (request, reply, done) => {
    // 请求头里有合法的 traceparent 就接在它下面，没有就从头开一条新的 trace
    const parent = propagation.extract(ROOT_CONTEXT, request.headers);
    const route = request.routeOptions.url; // 路由模板 /api/sessions/:id/reply，不是带编号的地址
    const span = tracer.startSpan(
      route === undefined ? request.method : `${request.method} ${route}`,
      {
        kind: SpanKind.SERVER,
        attributes: { 'http.request.method': request.method, 'http.route': route ?? '' },
      },
      parent,
    );
    spans.set(request, span);
    // close：响应发完或者连接提前断开时触发。流式响应要等最后一段发完，不能在处理函数返回时结束
    reply.raw.once('close', () => {
      span.setAttribute('http.response.status_code', reply.statusCode);
      if (reply.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      if (!reply.raw.writableFinished) span.addEvent('客户端在响应发完之前断开');
      span.end();
    });
    // 后面的钩子、处理函数和它们 await 的一切，都以这个 span 为「当前」
    context.with(trace.setSpan(parent, span), done);
  });

  app.addHook('onError', (request, _reply, error, done) => {
    spans.get(request)?.recordException(error);
    done();
  });
}
// endregion trace-requests
