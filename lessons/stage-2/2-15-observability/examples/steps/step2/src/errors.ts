// 来自 2.8 的参考答案，原样带过来。这个文件是现成的，练习里不用改。
// region codes
/**
 * 全部错误码和它们的状态码，只在这里登记一次。错误码是给程序看的契约，前端按它分支；
 * 新增错误码就在这里加一行，ErrorCode 跟着变，不可能漏写状态码。
 */
export const ERROR_STATUS = {
  invalid_request: 400,
  unauthorized: 401,
  not_found: 404,
  session_busy: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  rate_limited: 429,
  internal_error: 500,
  service_unavailable: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;
export type StatusOf<C extends ErrorCode> = (typeof ERROR_STATUS)[C];
// endregion codes

// region app-error
/** 有意抛出的错误。C 从 code 推出来，status 必须是这个错误码登记的那个状态码 */
export class AppError<C extends ErrorCode = ErrorCode> extends Error {
  readonly code: C;
  readonly status: StatusOf<C>;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: C,
    message: string,
    status: StatusOf<C>,
    details?: Record<string, unknown>,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
// endregion app-error

// region helpers
export function invalidRequest(fields: string[], message: string): AppError<'invalid_request'> {
  return new AppError('invalid_request', message, 400, { fields });
}

export function notFound(message = '会话不存在'): AppError<'not_found'> {
  return new AppError('not_found', message, 404);
}
// endregion helpers
