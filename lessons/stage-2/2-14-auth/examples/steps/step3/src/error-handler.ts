// 来自 2.8 的参考答案，原样带过来。这个文件是现成的，练习里不用改。
// region imports
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { AppError, invalidRequest } from './errors.ts';

/** 响应体和 error 事件共用的格式，与 2.19 规格一致 */
export interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}
// endregion imports

// region to-app-error
/**
 * 抛出来的任何东西都变成 AppError：自己抛的原样用；Fastify 自己报的 4xx（JSON 格式不对、请求体太大）
 * 换成对应的错误码；其余都是程序的错，对外只说「服务内部出错了」，原来的错误放进 cause 留给日志。
 */
export function toAppError(thrown: unknown): AppError {
  if (isAppError(thrown)) return thrown;
  const status = frameworkStatus(thrown);
  if (status === 400) return invalidRequest(['body'], '请求体不是合法的 JSON 对象');
  if (status === 413) return new AppError('payload_too_large', '请求体太大', 413);
  if (status === 415) return new AppError('unsupported_media_type', '不支持这种请求体格式', 415);
  return new AppError('internal_error', '服务内部出错了，请稍后再试', 500, undefined, {
    cause: thrown,
  });
}

function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/** Fastify 自己抛的错误带 FST_ 开头的 code 和 statusCode；别的库的 statusCode 不能信 */
function frameworkStatus(thrown: unknown): number | undefined {
  if (!(thrown instanceof Error)) return undefined;
  const { code, statusCode } = thrown as Error & { code?: unknown; statusCode?: unknown };
  return typeof code === 'string' && code.startsWith('FST_') && typeof statusCode === 'number'
    ? statusCode
    : undefined;
}
// endregion to-app-error

// region body
export function errorBody(error: AppError): ErrorBody {
  const { code, message, details } = error;
  return { error: details === undefined ? { code, message } : { code, message, details } };
}

/** 程序的错对内留全：原来的错误连同它的 cause 链、堆栈一起进日志，日志里带着 reqId */
export function logUnexpected(log: FastifyBaseLogger, error: AppError): void {
  if (error.status < 500) return;
  const cause = error.cause;
  try {
    log.error(
      cause instanceof Error ? { err: cause } : { err: error, thrown: describeThrown(cause) },
      '未处理的异常',
    );
  } catch {
    // 序列化原来的错误时又出错（比如读它的属性会抛错）。错误处理函数自己不能再抛错，
    // 否则 Fastify 退回默认的处理，把 message 原样返回
    log.error('未处理的异常（原来的错误没法写进日志）');
  }
}

/** 抛出的不是 Error（字符串、undefined、普通对象）时，也在日志里留下它是什么 */
function describeThrown(value: unknown): string {
  try {
    return `${typeof value}：${JSON.stringify(value) ?? String(value)}`;
  } catch {
    return typeof value;
  }
}
// endregion body

// region register
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((thrown, request, reply) => {
    const error = toAppError(thrown);
    logUnexpected(request.log, error);
    // 暂时的错：告诉调用方多少秒后可以重试
    const retryAfter = error.details?.['retry_after'];
    if (typeof retryAfter === 'number') void reply.header('Retry-After', String(retryAfter));
    return reply.code(error.status).send(errorBody(error));
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send(errorBody(new AppError('not_found', '没有这个接口', 404))),
  );
}
// endregion register
