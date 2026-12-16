// 链路追踪：一次请求经过的每一步记成一个 span，按父子关系连成一棵树；跨服务时用 traceparent 请求头接上。

// region imports
import {
  INVALID_SPAN_CONTEXT,
  trace,
  type Attributes,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import type { SpanExporter } from '@opentelemetry/sdk-trace';
import type { FastifyInstance } from 'fastify';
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

// region create
// 第 2 步：现在什么也不记录。注册上下文管理器和传播器，用 exporter 建一个 TracerProvider，再实现下面几个方法
export function createTracing({ serviceName = 'chat-service' }: TracingOptions): Tracing {
  const tracer = trace.getTracer(serviceName);
  const nothing = trace.wrapSpanContext(INVALID_SPAN_CONTEXT); // 一个什么也不记录的 span
  return {
    tracer,
    withSpan: (_name, fn) => fn(nothing),
    traceStream: (_name, source) => source,
    injectHeaders: (headers) => ({ ...headers }),
    shutdown: () => Promise.resolve(),
  };
}
// endregion create

// region trace-requests
/** 给每个请求开一个 SERVER span：接上上游的 traceparent，响应真正结束时才结束 */
export function traceRequests(app: FastifyInstance, tracing: Tracing): void {
  // 第 2 步：在 onRequest 钩子里开 span，响应结束时结束它
  void app;
  void tracing;
}
// endregion trace-requests
