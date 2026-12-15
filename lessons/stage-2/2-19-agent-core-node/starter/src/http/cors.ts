/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { IncomingMessage, ServerResponse } from 'node:http';

/*
 * 第 8 步 鉴权与幂等：跨域
 *
 * applyCors：请求的 Origin 在白名单里时，设置 Access-Control-Allow-Origin 为该来源和 Vary: Origin，返回 true；
 * 否则什么都不设置，返回 false。
 * handlePreflight：预检请求不需要鉴权，来源在白名单里时再加 Access-Control-Allow-Methods（GET, POST, OPTIONS）
 * 和 Access-Control-Allow-Headers（至少 Authorization、Content-Type、Idempotency-Key、Last-Event-ID），返回 204。
 */
export function applyCors(
  request: IncomingMessage,
  response: ServerResponse,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  // 第 8 步之前不放行任何跨域来源
  return false;
}

export function handlePreflight(
  request: IncomingMessage,
  response: ServerResponse,
  allowedOrigins: ReadonlySet<string>,
): void {
  response.writeHead(204);
  response.end();
}
