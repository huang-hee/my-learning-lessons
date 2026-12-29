import type { CallOptions, SdkOptions } from './contracts.ts';

/** 一次 HTTP 请求要发什么、怎么解读响应 */
export interface Call<T> {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  /** 内容不符合约定时抛出普通的 Error */
  decode: (payload: unknown) => T;
}

export type Send = <T>(call: Call<T>, options?: CallOptions) => Promise<T>;

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;

/** 不是 JSON 时返回 undefined：网关的错误页常常是 HTML */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** 例如 Wed, 21 Oct 2015 07:28:00 GMT */
const HTTP_DATE = /^\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** Retry-After 可以是整数秒，也可以是一个时刻。别的写法当成没给：Date.parse 会把 -5 认成很久以前 */
function readRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const ms = HTTP_DATE.test(value) ? Date.parse(value) - Date.now() : Number.NaN;
  return Number.isNaN(ms) ? undefined : Math.max(0, ms);
}

export function createTransport(options: SdkOptions): Send {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, maxRetries = DEFAULT_MAX_RETRIES } = options;
  void [timeoutMs, maxRetries, parseJson, readRetryAfter];

  return (call) => Promise.reject(new Error(`还没有写发送 ${call.method} ${call.path} 的代码`));
}
