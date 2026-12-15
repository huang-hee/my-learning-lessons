export type ApiErrorCode =
  | 'invalid_request'
  | 'invalid_cursor'
  | 'unauthorized'
  | 'not_found'
  | 'idempotency_conflict'
  | 'session_busy'
  | 'approval_conflict'
  | 'run_not_waiting_approval'
  | 'invalid_tool_arguments'
  | 'internal_error';

// region 接口错误
/** 业务代码抛出它，由服务器统一转换成 `{ error: { code, message, details } }` 响应。 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly headers: Record<string, string>;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    options: { details?: Record<string, unknown>; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.headers = options.headers ?? {};
  }
}

export function invalidRequest(fields: string[], message = '请求不合法'): ApiError {
  return new ApiError(400, 'invalid_request', `${message}：${fields.join('、')}`, {
    details: { fields },
  });
}

export function notFound(what: string): ApiError {
  return new ApiError(404, 'not_found', `${what}不存在`);
}
// endregion 接口错误
