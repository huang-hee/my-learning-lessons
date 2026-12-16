// 请求上下文：一次请求里的代码，不管调用了几层、await 了几次，都能拿到「当前是哪个请求」。

// region imports
import { AsyncLocalStorage } from 'node:async_hooks';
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
// 每个 run() 开出一份独立的存储；run 里面发起的异步操作（await、定时器、I/O 回调）都记得自己属于哪一份
const storage = new AsyncLocalStorage<RequestContext>();

/** 在 context 里执行 fn：fn 和它发起的所有异步操作里，currentContext() 都返回 context */
export function runWithContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

/** 当前请求的上下文；不在任何请求里（启动时、定时任务里）返回 undefined */
export function currentContext(): RequestContext | undefined {
  return storage.getStore();
}
// endregion storage

// region request-log
/** 深层代码写日志用它：在请求里返回这个请求的日志器，不在请求里返回 fallback */
export function requestLog(fallback: Log): Log {
  return currentContext()?.log ?? fallback;
}
// endregion request-log
