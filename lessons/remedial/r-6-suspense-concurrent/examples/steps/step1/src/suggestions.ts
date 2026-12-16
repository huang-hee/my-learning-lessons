// region fetch
/** 请求一个关键词的搜索建议。开发服务器提供 /api/suggestions，判题时换成假的 fetch。 */
export async function fetchSuggestions(query: string): Promise<string[]> {
  const response = await fetch(`/api/suggestions?q=${encodeURIComponent(query)}`);
  if (!response.ok) throw new Error(`加载建议失败：服务端返回 ${response.status}`);
  return (await response.json()) as string[];
}
// endregion fetch

// region cache
const cache = new Map<string, Promise<string[]>>();

/**
 * 交给 use() 读取的 Promise：同一个关键词每次都返回同一个 Promise 对象。
 * 渲染可能执行很多次，每次都新建 Promise 的话，React 每次都会等一个新的请求。
 */
export function getSuggestions(query: string): Promise<string[]> {
  let promise = cache.get(query);
  if (promise === undefined) {
    promise = fetchSuggestions(query);
    cache.set(query, promise);
  }
  return promise;
}

/**
 * 让这个关键词下次重新请求，用在「重试」按钮上。失败的 Promise 也留在缓存里：
 * 一失败就移出的话，React 重新渲染时又会发出新请求，错误永远显示不出来。
 */
export function forgetSuggestions(query: string): void {
  cache.delete(query);
}
// endregion cache
