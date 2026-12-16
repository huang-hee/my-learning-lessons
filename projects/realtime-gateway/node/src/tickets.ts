// 票据：用密钥换一张一次性、短期有效的票据，WebSocket 握手时放进地址。规格 3.2、8.1。
// 做法和 2.14 的登录会话一样：32 字节随机数，服务端只存它的 SHA-256；用的时候原子地「取出并删除」。
import { randomBytes } from 'node:crypto';
import { sha256 } from './auth.ts';
import type { AppRedis } from './redis.ts';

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
/** 单实例用：存在本进程的 Map 里。JavaScript 单线程，get 和 delete 之间没有别的代码插进来，天然是原子的 */
export function createMemoryTicketStore(ttlMs: number, now = () => Date.now()): TicketStore {
  const tickets = new Map<string, { keyHash: string; expiresAt: number }>();
  /**
   * 清掉过期的：没人来用的票据也要删，Map 才不会只增不减。有效期都一样长，Map 又按插入顺序遍历，
   * 越早发的越早过期，所以从头删到第一张没过期的就停，不用每次扫一遍全部
   */
  const sweep = () => {
    for (const [hash, entry] of tickets) {
      if (entry.expiresAt > now()) break;
      tickets.delete(hash);
    }
  };
  return {
    issue(apiKey) {
      sweep();
      const ticket = newTicket();
      const expiresAt = now() + ttlMs;
      tickets.set(sha256(ticket), { keyHash: sha256(apiKey), expiresAt });
      return Promise.resolve({ ticket, expiresAt: new Date(expiresAt) });
    },
    consume(ticket) {
      sweep();
      const hash = sha256(ticket);
      const entry = tickets.get(hash);
      tickets.delete(hash);
      return Promise.resolve(
        entry === undefined || entry.expiresAt <= now() ? null : entry.keyHash,
      );
    },
  };
}
// endregion 内存

// region Redis
/** 多实例用：任何实例发的票据在任何实例都能用。过期交给 Redis 的 PX，GETDEL 一条命令完成取出和删除 */
export function createRedisTicketStore(
  redis: AppRedis,
  prefix: string,
  ttlMs: number,
): TicketStore {
  const keyOf = (ticket: string) => `${prefix}ticket:${sha256(ticket)}`;
  const unavailable = (error: unknown) =>
    new TicketStoreUnavailable('票据存储（Redis）暂时不可用', { cause: error });
  return {
    async issue(apiKey) {
      const ticket = newTicket();
      const expiresAt = new Date(Date.now() + ttlMs);
      try {
        await redis.client.set(keyOf(ticket), sha256(apiKey), {
          expiration: { type: 'PX', value: ttlMs },
        });
      } catch (error) {
        throw unavailable(error);
      }
      return { ticket, expiresAt };
    },
    async consume(ticket) {
      try {
        return await redis.client.getDel(keyOf(ticket));
      } catch (error) {
        throw unavailable(error);
      }
    },
  };
}
// endregion Redis
