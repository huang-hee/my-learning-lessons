// 请求上下文：一次请求里的代码，不管调用了几层、await 了几次，都能拿到「当前是哪个请求」。

// region imports
import type { FastifyBaseLogger } from 'fastify';
// endregion imports

// region types
/** 日志器的类型：Fastify 的 request.log 和 createLogger() 返回的 pino 日志器都符合 */
export type Log = FastifyBaseLogger;

export interface RequestContext {
  /** 请求编号，和响应头 x-request-id、日志里的 reqId 是同一个 */
  readonly reqId: string;
  /** 这个请求的日志器：Fastify 的 request.log，每行已经带着 reqId */
  readonly log: Log;
}
// endregion types

// region storage
// 第 1 步：换成 AsyncLocalStorage。现在这样写，同时处理的几个请求共用这一个变量
let current: RequestContext | undefined;

/** 在 context 里执行 fn：fn 和它发起的所有异步操作里，currentContext() 都返回 context */
export function runWithContext<T>(context: RequestContext, fn: () => T): T {
  current = context;
  return fn();
}

/** 当前请求的上下文；不在任何请求里（启动时、定时任务里）返回 undefined */
export function currentContext(): RequestContext | undefined {
  return current;
}
// endregion storage

// region request-log
/** 深层代码写日志用它：在请求里返回这个请求的日志器，不在请求里返回 fallback */
export function requestLog(fallback: Log): Log {
  return currentContext()?.log ?? fallback;
}
// endregion request-log
