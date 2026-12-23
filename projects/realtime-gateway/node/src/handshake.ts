// WebSocket 握手的检查：路径、来源、连接数、票据。顺序见规格 3.3，命中即拒绝，不升级为 WebSocket。
import type { IncomingMessage } from 'node:http';
import type { ApiKeys } from './auth.ts';
import { splitTarget } from './request-target.ts';
import { TicketStoreUnavailable, type TicketStore } from './tickets.ts';

// region 类型
export type HandshakeResult =
  { ok: true; apiKey: string } | { ok: false; status: number; code: string; message: string };

export interface HandshakeDeps {
  allowedOrigins: readonly string[];
  tickets: TicketStore;
  apiKeys: ApiKeys;
  /** 网关正在退出 */
  closing: () => boolean;
  /** 连接数到了 MAX_CONNECTIONS */
  full: () => boolean;
}
// endregion 类型

// region 检查
export async function checkHandshake(
  req: IncomingMessage,
  deps: HandshakeDeps,
): Promise<HandshakeResult> {
  const { path, query } = splitTarget(req);
  if (path !== '/v1/ws') {
    return { ok: false, status: 404, code: 'not_found', message: '接口不存在' };
  }
  // 浏览器发起的握手一定带 Origin；不带的是桌面端、命令行这类非浏览器客户端，由票据把关。
  // 先查来源再查票据：被拒绝的握手不能消耗票据
  const origin = req.headers.origin;
  if (origin !== undefined && !deps.allowedOrigins.includes(origin)) {
    return {
      ok: false,
      status: 403,
      code: 'forbidden_origin',
      message: '这个来源的页面不能连接网关',
    };
  }
  if (deps.closing()) {
    return { ok: false, status: 503, code: 'service_unavailable', message: '网关正在退出' };
  }
  if (deps.full()) {
    return { ok: false, status: 503, code: 'service_unavailable', message: '网关的连接数已满' };
  }
  const ticket = query.get('ticket');
  let keyHash: string | null = null;
  if (ticket !== null && ticket !== '') {
    try {
      keyHash = await deps.tickets.consume(ticket);
    } catch (error) {
      if (!(error instanceof TicketStoreUnavailable)) throw error;
      return { ok: false, status: 503, code: 'service_unavailable', message: error.message };
    }
  }
  // 票据有效，但对应的密钥已经从配置里去掉了（换票据之后网关重启过）：同样按无效处理
  const apiKey = keyHash === null ? null : deps.apiKeys.byHash(keyHash);
  if (apiKey === null) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_ticket',
      message: '票据缺失、无效、已过期或已经用过',
    };
  }
  return { ok: true, apiKey };
}
// endregion 检查
