// 票据：用密钥换一张一次性、短期有效的票据，WebSocket 握手时放进地址。规格 3.2、8.1。
// 做法和 2.14 的登录会话一样：32 字节随机数，服务端只存它的 SHA-256；用的时候原子地「取出并删除」。
/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import { randomBytes } from 'node:crypto';
import { sha256 } from './auth.ts';
import type { AppRedis } from './redis.ts';
import { todo } from './todo.ts';

// region 接口
export interface Ticket {
  ticket: string;
  expiresAt: Date;
}

/** 票据存储不可用（Redis 断开）：换票据和握手都返回 503 */
export class TicketStoreUnavailable extends Error {}

export interface TicketStore {
  /** 为这个密钥发一张新票据 */
  issue(apiKey: string): Promise<Ticket>;
  /** 用掉一张票据：有效时返回它对应的密钥的 SHA-256，并让它作废；不存在、过期、用过都返回 null */
  consume(ticket: string): Promise<string | null>;
}

export function newTicket(): string {
  return `tkt_${randomBytes(32).toString('base64url')}`;
}
// endregion 接口

// region 内存
/**
 * 第 1 步：单实例用，票据存在本进程的 Map 里。
 * - issue：newTicket() 生成票据；Map 的键是票据的 SHA-256，值里存密钥的 SHA-256 和过期时间（毫秒）
 * - consume：取出并删除；不存在、过期都返回 null。用 now() 取当前时间，不要直接用 Date.now()
 * - 发出去以后一直没人来用的票据，过期后也要删掉，Map 不能只增不减
 */
export function createMemoryTicketStore(ttlMs: number, now = () => Date.now()): TicketStore {
  return {
    issue: () => todo(1, '实现 tickets.ts 的 createMemoryTicketStore（issue）'),
    consume: () => todo(1, '实现 tickets.ts 的 createMemoryTicketStore（consume）'),
  };
}
// endregion 内存

// region Redis
/**
 * 第 7 步：多实例用，票据存进 Redis（规格 8.1）。
 * - issue：键 `${prefix}ticket:<票据的 SHA-256>`，值是密钥的 SHA-256，SET 时带 PX 过期
 * - consume：GETDEL 一条命令取出并删除
 * - Redis 命令失败时抛 TicketStoreUnavailable：换票据和握手都会返回 503
 */
export function createRedisTicketStore(
  redis: AppRedis,
  prefix: string,
  ttlMs: number,
): TicketStore {
  return todo(7, '实现 tickets.ts 的 createRedisTicketStore');
}
// endregion Redis
