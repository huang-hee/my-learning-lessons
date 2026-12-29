import { randomUUID } from 'node:crypto';
import {
  SdkError,
  type AskResult,
  type CallOptions,
  type DocumentKey,
  type DocumentSummary,
  type DocumentVersion,
  type KnowledgeClient,
  type RequestEvent,
  type SdkErrorCode,
  type SdkErrorDetails,
  type SdkOptions,
} from './contracts.ts';
import { readAsk, readDocument, readPage } from './decode.ts';
import { VERSION } from './version.ts';

export { SdkError } from './contracts.ts';
export type * from './contracts.ts';

interface Context {
  signal: AbortSignal;
  endsAt: number;
  id: string;
  attempt: number;
}

/** 请求、重试、解析都写在一个类里，不分文件 */
class HttpKnowledgeClient implements KnowledgeClient {
  readonly #options: SdkOptions;
  readonly #origin: URL;

  constructor(options: SdkOptions) {
    this.#options = options;
    const origin = URL.parse(options.origin);
    const plain = origin?.username === '' && origin.password === '';
    if (!plain || !['http:', 'https:'].includes(origin.protocol)) {
      throw new SdkError('invalid_input', 'origin 不是 http 或 https 的地址，或者带着账号密码');
    }
    this.#origin = origin;
  }

  async ask(input: { kbId: string; question: string }, options?: CallOptions): Promise<AskResult> {
    const payload = await this.#call(
      'POST',
      [input.kbId, 'ask'],
      options,
      (data) => readAsk(data, input.kbId),
      JSON.stringify({ question: input.question }),
    );
    return payload;
  }

  async document(key: DocumentKey, options?: CallOptions): Promise<DocumentVersion> {
    const { kbId, docId, version } = key;
    if (!(Number.isSafeInteger(version) && version > 0)) {
      throw new SdkError('invalid_input', '版本要是正整数');
    }
    return this.#call('GET', [kbId, 'documents', docId, String(version)], options, (data) =>
      readDocument(data, { kbId, docId, version }),
    );
  }

  documents(kbId: string, options?: CallOptions): AsyncIterable<DocumentSummary> {
    const load = (cursor?: string) =>
      this.#call(
        'GET',
        [kbId, 'documents'],
        options,
        (data) => readPage(data, kbId),
        undefined,
        cursor,
      );
    return (async function* () {
      for (let page = await load(); ; page = await load(page.nextCursor)) {
        for (const item of page.items) yield item;
        if (!page.nextCursor) return;
      }
    })();
  }

  async #call<T>(
    method: string,
    segments: string[],
    options: CallOptions = {},
    decode: (data: unknown) => T,
    body?: string,
    cursor?: string,
  ): Promise<T> {
    if (segments.some((part) => !/^[a-z0-9][a-z0-9-]{0,63}$/.test(part))) {
      throw new SdkError('invalid_input', `路径里有不合法的编号：${segments.join('、')}`);
    }
    const url = new URL(`/v1/knowledge-bases/${segments.join('/')}`, this.#origin);
    if (cursor) url.searchParams.set('cursor', cursor);
    const limit = options.timeoutMs ?? this.#options.timeoutMs ?? 30_000;
    const signals = [AbortSignal.timeout(limit), ...(options.signal ? [options.signal] : [])];
    const context: Context = {
      signal: AbortSignal.any(signals),
      endsAt: Date.now() + limit,
      id: randomUUID(),
      attempt: 1,
    };
    return this.#attempt(method, url, body, decode, context);
  }

  async #attempt<T>(
    method: string,
    url: URL,
    body: string | undefined,
    decode: (data: unknown) => T,
    context: Context,
  ): Promise<T> {
    const start = Date.now();
    const { maxRetries = 2 } = this.#options;
    let failure: SdkError;
    const event = {
      method,
      path: url.pathname + url.search,
      attempt: context.attempt,
      requestId: context.id,
    };
    try {
      const result = decode(await this.#fetch(method, url, body, context));
      this.#notify({ ...event, durationMs: Date.now() - start });
      return result;
    } catch (error) {
      failure =
        error instanceof SdkError
          ? error
          : new SdkError('invalid_response', `响应不符合约定：${(error as Error).message}`, {
              requestId: context.id,
            });
    }
    this.#notify({ ...event, durationMs: Date.now() - start, error: failure });

    const again = failure.code === 'network' || [429, 503].includes(failure.status ?? 0);
    const delay = failure.retryAfterMs ?? 200 * context.attempt + Math.random() * 200;
    const late = Date.now() + delay >= context.endsAt;
    if (method === 'POST' || !again || late || context.attempt > maxRetries) throw failure;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, delay);
      context.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    return this.#attempt(method, url, body, decode, { ...context, attempt: context.attempt + 1 });
  }

  /** 记日志的函数抛错，不影响请求 */
  #notify(event: RequestEvent): void {
    try {
      this.#options.onRequest?.(event);
    } catch {
      return;
    }
  }

  async #fetch(method: string, url: URL, body: string | undefined, { signal, id }: Context) {
    const fail = (code: SdkErrorCode, message: string, details?: SdkErrorDetails) =>
      new SdkError(code, message, { requestId: id, ...details });
    const interrupted = () =>
      (signal.reason as Error | undefined)?.name === 'TimeoutError'
        ? fail('timeout', '超过时限')
        : fail('cancelled', '已取消');
    if (signal.aborted) throw interrupted();

    const { token } = this.#options;
    const secret = typeof token === 'string' ? token : await token();
    if (secret === '' || /[^\x21-\x7e]/.test(secret)) throw fail('invalid_input', '令牌格式不对');
    const headers: Record<string, string> = {
      authorization: `Bearer ${secret}`,
      'user-agent': `workbench-sdk/${VERSION}`,
      'x-request-id': id,
    };
    if (body) headers['content-type'] = 'application/json';

    const [response, text] = await fetch(url, { method, headers, body, signal, redirect: 'manual' })
      .then(async (value) => [value, await value.text()] as const)
      .catch((cause: unknown) => {
        throw signal.aborted ? interrupted() : fail('network', '网络错误', { cause });
      });
    const requestId = response.headers.get('x-request-id') ?? id;
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (cause) {
      if (response.ok) throw fail('invalid_response', '不是 JSON', { requestId, cause });
    }
    if (response.ok) return data;
    const { error } = Object(data) as { error?: unknown };
    const after = response.headers.get('retry-after') ?? '';
    throw fail('http', `HTTP ${response.status}`, {
      requestId,
      status: response.status,
      serverCode: typeof error === 'string' ? error : undefined,
      // 这个服务只给整数秒，别的写法当成没给
      retryAfterMs: /^\d+$/.test(after) ? Number(after) * 1000 : undefined,
    });
  }
}

export function createKnowledgeClient(options: SdkOptions): KnowledgeClient {
  return new HttpKnowledgeClient(options);
}
