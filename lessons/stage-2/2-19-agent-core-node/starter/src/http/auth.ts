/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { IncomingMessage } from 'node:http';

/*
 * 第 8 步 鉴权与幂等：鉴权
 *
 * 校验 Authorization: Bearer <密钥>：取出密钥算 SHA-256（hash.ts 的 sha256），在 apiKeyHashes 里才算通过，
 * 返回这个哈希作为调用方身份。方案名不区分大小写（bearer 也可以）。
 * 缺少或错误时抛 401 unauthorized，并带响应头 WWW-Authenticate: Bearer。
 */
export function authenticate(request: IncomingMessage, apiKeyHashes: ReadonlySet<string>): string {
  // 第 8 步之前所有请求都当作同一个调用方
  return 'anonymous';
}
