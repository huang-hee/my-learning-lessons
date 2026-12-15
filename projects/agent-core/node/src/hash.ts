import { createHash } from 'node:crypto';

/** 十六进制的 SHA-256：保存 API Key、比较请求内容时都只用哈希，不保留原文。 */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
