import type { IncomingMessage } from 'node:http';
import { sha256 } from '../hash.ts';
import { ApiError } from './errors.ts';

// region 鉴权
/**
 * 校验 `Authorization: Bearer <密钥>`，返回调用方身份（密钥的 SHA-256）。
 * 只比较哈希：服务里不保留明文密钥，数据库里的 owner 字段也只是哈希。
 */
export function authenticate(request: IncomingMessage, apiKeyHashes: ReadonlySet<string>): string {
  // 认证方案名按 HTTP 规范不区分大小写（bearer、BEARER 都可以），和密钥之间至少一个空格
  const match = /^Bearer +(\S+)$/i.exec(request.headers.authorization ?? '');
  const owner = match?.[1] === undefined ? undefined : sha256(match[1]);
  if (owner === undefined || !apiKeyHashes.has(owner)) {
    throw new ApiError(401, 'unauthorized', '缺少或错误的 API Key', {
      headers: { 'WWW-Authenticate': 'Bearer' },
    });
  }
  return owner;
}
// endregion 鉴权
