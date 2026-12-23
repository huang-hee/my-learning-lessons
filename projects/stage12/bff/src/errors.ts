import type { Stage12ErrorCode, Stage12ErrorResponse } from '@mll/contracts';
import type { ServerResponse } from 'node:http';

export class BffError extends Error {
  readonly status: number;
  readonly code: Stage12ErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    status: number,
    code: Stage12ErrorCode,
    message: string,
    retryable = false,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
}

export function invalid(field: string): BffError {
  return new BffError(400, 'invalid_request', `参数 ${field} 无效`, false, { field });
}

export function notFound(): BffError {
  return new BffError(404, 'not_found', '资源不存在');
}

export function quotaExceeded(resource: string, limit: number, message: string): BffError {
  return new BffError(409, 'invalid_request', message, false, {
    reason: 'quota_exceeded',
    resource,
    limit,
  });
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response
    .writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      'cache-control': 'no-store',
    })
    .end(text);
}

export function sendError(response: ServerResponse, requestId: string, error: BffError): void {
  const body: Stage12ErrorResponse = {
    error: {
      code: error.code,
      message: error.message,
      requestId,
      retryable: error.retryable,
      ...(error.details === undefined ? {} : { details: error.details }),
    },
  };
  sendJson(response, error.status, body);
}
