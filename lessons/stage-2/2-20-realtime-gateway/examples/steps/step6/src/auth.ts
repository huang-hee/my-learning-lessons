// 密钥：从 Authorization 请求头取出、核对，以及按哈希反查。规则与 Agent 服务相同（agent-core 规格第 3 节）。
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export interface ApiKeys {
  /** 请求带了合法的 Bearer 密钥时返回它，否则返回 null */
  fromRequest(req: IncomingMessage): string | null;
  /** 按密钥的 SHA-256 找回密钥本身；票据里只存哈希 */
  byHash(hash: string): string | null;
}

export function createApiKeys(keys: readonly string[]): ApiKeys {
  const byHash = new Map(keys.map((key) => [sha256(key), key]));
  return {
    fromRequest(req) {
      // 方案名不区分大小写，和密钥之间至少一个空格
      const match = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '');
      if (match === null) return null;
      // 比较哈希而不是原文：长度固定，timingSafeEqual 不会因为长度不同提前返回
      const hash = Buffer.from(sha256(match[1]!), 'hex');
      for (const [known, key] of byHash) {
        if (timingSafeEqual(hash, Buffer.from(known, 'hex'))) return key;
      }
      return null;
    },
    byHash: (hash) => byHash.get(hash) ?? null,
  };
}
