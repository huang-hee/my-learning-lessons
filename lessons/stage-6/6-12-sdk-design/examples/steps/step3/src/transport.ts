import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { SdkError, type CallOptions, type SdkOptions } from './contracts.ts';
import { isRecord } from './decode.ts';
import { VERSION } from './version.ts';

// #region call
/** 一次 HTTP 请求要发什么、怎么解读响应 */
export interface Call<T> {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  /** 内容不符合约定时抛出普通的 Error */
  decode: (payload: unknown) => T;
}

export type Send = <T>(call: Call<T>, options?: CallOptions) => Promise<T>;
// #endregion call

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;

// #region stopped
/** 信号已经停下时，看是到时间了还是调用方取消的 */
function stopped(signal: AbortSignal, requestId: string): SdkError {
  const reason: unknown = signal.reason;
  return reason instanceof Error && reason.name === 'TimeoutError'
    ? new SdkError('timeout', '知识库没有在时限内回应', { requestId, cause: reason })
    : new SdkError('cancelled', '调用方取消了请求', { requestId, cause: reason });
}
// #endregion stopped

// #region token
async function readToken(source: SdkOptions['token']): Promise<string> {
  const token = typeof source === 'function' ? await source() : source;
  // 不检查的话，Headers 会抛出带着令牌原文的错误
  if (!/^[\x21-\x7e]+$/.test(token)) {
    throw new SdkError('invalid_input', '令牌是空的，或者带有空格、换行、非 ASCII 字符');
  }
  return token;
}
// #endregion token

// #region input-checks
/** 漏写 http:// 的 `localhost:4120` 也能解析，协议成了 `localhost:`，所以要看协议。说明里不带原文，里面可能有密码 */
function checkedOrigin(value: string): URL {
  const url = URL.parse(value);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new SdkError('invalid_input', 'origin 要以 http:// 或 https:// 开头，不能带账号密码');
  }
  return url;
}

/** 定时器最多数到这么多毫秒（约 24 天），再大会变成 1 毫秒，或者直接抛出 RangeError */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

function checkedTimeout(ms: number): number {
  if (!Number.isInteger(ms) || ms < 1 || ms > MAX_TIMEOUT_MS) {
    throw new SdkError('invalid_input', `timeoutMs 要是 1 到 ${MAX_TIMEOUT_MS} 之间的整数：${ms}`);
  }
  return ms;
}
// #endregion input-checks

// #region parse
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
// #endregion parse

// #region retry-delay
const RETRY_STATUS = new Set([429, 502, 503, 504]);

/** 这个错误值得再试时，返回要等多久；不值得时返回 undefined */
function retryDelay(error: SdkError, attempt: number): number | undefined {
  const temporary = error.code === 'network' || RETRY_STATUS.has(error.status ?? 0);
  if (!temporary) return undefined;
  // 没有要求时：0.25 秒、0.5 秒、1 秒……再随机减去最多一半，免得大家同时回来
  return error.retryAfterMs ?? 250 * 2 ** (attempt - 1) * (1 - Math.random() / 2);
}
// #endregion retry-delay

export function createTransport(options: SdkOptions): Send {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, maxRetries = DEFAULT_MAX_RETRIES } = options;
  const origin = checkedOrigin(options.origin);

  // #region send-once
  async function sendOnce<T>(call: Call<T>, signal: AbortSignal, requestId: string): Promise<T> {
    const headers = new Headers({
      Accept: 'application/json',
      Authorization: `Bearer ${await readToken(options.token)}`,
      'User-Agent': `workbench-sdk/${VERSION}`,
      'X-Request-Id': requestId,
    });
    if (call.body !== undefined) headers.set('Content-Type', 'application/json');

    let response: Response;
    let text: string;
    try {
      response = await fetch(new URL(call.path, origin), {
        method: call.method,
        headers,
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        redirect: 'manual',
        signal,
      });
      text = await response.text();
    } catch (error) {
      if (signal.aborted) throw stopped(signal, requestId);
      throw new SdkError('network', '连不上知识库，或者中途断开', { requestId, cause: error });
    }
    return readResponse(call, response, text, requestId);
  }
  // #endregion send-once

  // #region read-response
  function readResponse<T>(call: Call<T>, response: Response, text: string, sentId: string): T {
    const requestId = response.headers.get('x-request-id') ?? sentId;
    const payload = parseJson(text);
    if (!response.ok) {
      const serverCode = isRecord(payload) ? payload.error : undefined;
      throw new SdkError('http', `知识库返回 HTTP ${response.status}`, {
        requestId,
        status: response.status,
        serverCode: typeof serverCode === 'string' ? serverCode : undefined,
        retryAfterMs: readRetryAfter(response.headers.get('retry-after')),
      });
    }
    try {
      return call.decode(payload);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      const message = `知识库的响应不符合约定：${why}`;
      throw new SdkError('invalid_response', message, { requestId, cause: error });
    }
  }
  // #endregion read-response

  // #region attempt
  /** 发一次。请求成败、令牌格式不对都通知 onRequest；令牌函数自己抛出的错误不通知，原样交给调用方 */
  async function attemptOnce<T>(
    call: Call<T>,
    signal: AbortSignal,
    requestId: string,
    attempt: number,
  ): Promise<T> {
    const start = performance.now();
    const report = (error?: SdkError) => {
      try {
        options.onRequest?.({
          method: call.method,
          path: call.path,
          attempt,
          durationMs: Math.round(performance.now() - start),
          requestId: error?.requestId ?? requestId,
          ...(error && { error }),
        });
      } catch {
        // 记日志的代码出错，不该让请求跟着失败
      }
    };
    try {
      const result = await sendOnce(call, signal, requestId);
      report();
      return result;
    } catch (error) {
      if (error instanceof SdkError) report(error);
      throw error;
    }
  }
  // #endregion attempt

  // #region send
  return async (call, callOptions = {}) => {
    const limit = checkedTimeout(callOptions.timeoutMs ?? timeoutMs);
    const endsAt = performance.now() + limit;
    const deadline = AbortSignal.timeout(limit);
    const signal = callOptions.signal ? AbortSignal.any([callOptions.signal, deadline]) : deadline;
    const requestId = randomUUID();

    for (let attempt = 1; ; attempt += 1) {
      if (signal.aborted) throw stopped(signal, requestId);
      try {
        return await attemptOnce(call, signal, requestId, attempt);
      } catch (error) {
        // 只有读取可以自动重试
        const retryable = call.method === 'GET' && attempt <= maxRetries;
        const delay = retryable && error instanceof SdkError && retryDelay(error, attempt);
        // 等到那时已经过了时限，不如现在就告诉调用方
        if (typeof delay !== 'number' || performance.now() + delay >= endsAt) throw error;
        await sleep(delay, undefined, { signal }).catch(() => {
          throw stopped(signal, requestId);
        });
      }
    }
  };
  // #endregion send
}
