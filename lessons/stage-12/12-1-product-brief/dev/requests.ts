import { readFileSync } from 'node:fs';
import type { RequestRecord } from '../solution/src/index.ts';

/** 请求记录样本：一行一个 JSON，和 2.15 的结构化日志是同一种格式 */
export function readRequests(): RequestRecord[] {
  return readFileSync(new URL('./requests.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as RequestRecord);
}
