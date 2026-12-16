// 出自 2.8 校验与错误模型（lessons/stage-2/2-8-validation-errors/solution/src/error-handler.ts），
// 去掉了 Retry-After，鉴权失败也走这里的 errorBody。
import type { FastifyInstance } from 'fastify';
import { AppError, invalidRequest } from './errors.ts';

/** 所有 4xx、5xx 的响应体，与 2.19 规格一致 */
export interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

/**
 * 抛出来的任何东西都变成 AppError：自己抛的原样用；Fastify 自己报的 4xx 换成对应的错误码；
 * 其余都是程序的错，对外只说「服务内部出错了」，原来的错误放进 cause 留给日志。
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

// region body
export function errorBody(error: AppError): ErrorBody {
  const { code, message, details } = error;
  return { error: details === undefined ? { code, message } : { code, message, details } };
}
// endregion body

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((thrown, request, reply) => {
    const error = toAppError(thrown);
    // 程序的错对内留全：原来的错误连同堆栈进日志
    if (error.status >= 500) {
      try {
        request.log.error({ err: error.cause ?? error }, '未处理的异常');
      } catch {
        // 序列化原来的错误时又出错。错误处理函数自己不能再抛错，否则 Fastify 退回默认的处理，把 message 原样返回
        request.log.error('未处理的异常（原来的错误没法写进日志）');
      }
    }
    return reply.code(error.status).send(errorBody(error));
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send(errorBody(new AppError('not_found', '没有这个接口', 404))),
  );
}
