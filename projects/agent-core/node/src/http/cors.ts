import type { IncomingMessage, ServerResponse } from 'node:http';

const ALLOWED_METHODS = 'GET, POST, OPTIONS';
const ALLOWED_HEADERS = 'Authorization, Content-Type, Idempotency-Key, Last-Event-ID';

// region 跨域
/**
 * 来源在白名单里时，回写这个来源表示放行；不在白名单里时什么都不加，由浏览器拦截。
 *
 * 白名单的目的是限制哪些网站的前端脚本能调用这个服务、读到响应。
 * 规范上并不禁止回 `Access-Control-Allow-Origin: *`：只有带凭据模式的请求
 * （fetch 的 credentials: 'include'，带 cookie 或浏览器管理的 HTTP 认证）不能用 `*`，
 * 脚本自己设置的 Authorization 请求头不算凭据。不用 `*` 是因为它等于允许任何网页调用这个服务。
 */
export function applyCors(
  request: IncomingMessage,
  response: ServerResponse,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  const origin = request.headers.origin;
  if (origin === undefined || !allowedOrigins.has(origin)) return false;
  response.setHeader('Access-Control-Allow-Origin', origin);
  // 响应内容随 Origin 变化，告诉缓存按 Origin 区分
  response.setHeader('Vary', 'Origin');
  return true;
}

/**
 * 预检请求不需要鉴权：浏览器发预检时不会带 Authorization。
 * Access-Control-Allow-Headers 里必须逐个写出 Authorization：按 Fetch 规范，通配符 `*` 不代表它。
 */
export function handlePreflight(
  request: IncomingMessage,
  response: ServerResponse,
  allowedOrigins: ReadonlySet<string>,
): void {
  if (applyCors(request, response, allowedOrigins)) {
    response.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
    response.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
    response.setHeader('Access-Control-Max-Age', '600');
  }
  response.writeHead(204);
  response.end();
}
// endregion 跨域
