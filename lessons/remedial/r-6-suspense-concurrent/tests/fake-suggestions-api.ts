import { vi } from 'vitest';

/** 假接口给每个关键词的建议：内容里带着关键词，看列表文字就知道显示的是哪个关键词的结果 */
export function itemsFor(query: string): string[] {
  const label = query === '' ? '热门' : query;
  return [1, 2, 3].map((n) => `${label} 建议 ${n}`);
}

/** 一次被拦截的 /api/suggestions 请求，由测试决定什么时候、按什么顺序回响应。 */
export interface FakeSuggestionsRequest {
  readonly query: string;
  readonly settled: boolean;
  /** 回 200 和这个关键词的建议 */
  resolve(): void;
  /** 回一个错误状态码 */
  fail(status?: number): void;
}

export interface FakeSuggestionsApi {
  readonly requests: readonly FakeSuggestionsRequest[];
  /** 这个关键词一共请求了几次 */
  count(query: string): number;
  /** 这个关键词最近一个还没回响应的请求 */
  pending(query: string): FakeSuggestionsRequest | undefined;
}

function urlOf(input: RequestInfo | URL): URL {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return new URL(href, 'http://localhost');
}

/** 把全局 fetch 换成假的建议接口；vitest 配置了 unstubGlobals，每条用例结束后自动换回来。 */
export function installFakeSuggestionsApi(): FakeSuggestionsApi {
  const requests: FakeSuggestionsRequest[] = [];

  vi.stubGlobal('fetch', (input: RequestInfo | URL): Promise<Response> => {
    const url = urlOf(input);
    if (url.pathname !== '/api/suggestions') {
      return Promise.reject(
        new TypeError(`判题的假接口只提供 /api/suggestions，收到了 ${url.pathname}`),
      );
    }
    const query = url.searchParams.get('q') ?? '';
    let respond!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => {
      respond = resolve;
    });
    let settled = false;
    requests.push({
      query,
      get settled() {
        return settled;
      },
      resolve() {
        settled = true;
        respond(
          new Response(JSON.stringify(itemsFor(query)), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      },
      fail(status = 500) {
        settled = true;
        respond(new Response('模拟的服务端错误', { status }));
      },
    });
    return response;
  });

  return {
    requests,
    count: (query) => requests.filter((request) => request.query === query).length,
    pending: (query) => requests.findLast((request) => request.query === query && !request.settled),
  };
}
