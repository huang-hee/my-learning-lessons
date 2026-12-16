import { fetchSuggestions } from '../suggestions.ts';

// 示例页对比用的两种写法共用这份缓存，和 suggestions.ts 里你写的缓存互不影响
const cache = new Map<string, Promise<string[]>>();

export function demoSuggestions(query: string): Promise<string[]> {
  let promise = cache.get(query);
  if (promise === undefined) {
    promise = fetchSuggestions(query);
    cache.set(query, promise);
  }
  return promise;
}

export function clearDemoSuggestions(): void {
  cache.clear();
}
