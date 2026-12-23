/* eslint-disable @typescript-eslint/no-unused-vars, @typescript-eslint/require-await -- 起始代码保留了完整的参数，实现时会用到 */
// WebSocket 握手的检查：路径、来源、连接数、票据。顺序见规格 3.3，命中即拒绝，不升级为 WebSocket。
import type { IncomingMessage } from 'node:http';
import type { ApiKeys } from './auth.ts';
import { TicketStoreUnavailable, type TicketStore } from './tickets.ts';
import { todo } from './todo.ts';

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
/**
 * 第 1 步：按规格 3.3 的顺序检查握手请求，命中即返回拒绝的结果（状态码、错误码、说明）：
 * 1. 路径不是 /v1/ws：404 not_found。用 request-target.ts 的 splitTarget 拆出路径和查询参数，不要用 new URL
 * 2. 带 Origin 且不在 allowedOrigins 里：403 forbidden_origin（这时不能碰票据）
 * 3. closing() 或 full() 为 true：503 service_unavailable
 * 4. 地址里的 ticket 用 tickets.consume 取出；抛 TicketStoreUnavailable 时 503；
 *    取不到、或者取到的密钥哈希在 apiKeys.byHash 里找不到：401 invalid_ticket
 * 5. 通过：{ ok: true, apiKey }
 */
export async function checkHandshake(
  req: IncomingMessage,
  deps: HandshakeDeps,
): Promise<HandshakeResult> {
  return todo(1, '实现 handshake.ts 的 checkHandshake');
}
// endregion 检查
