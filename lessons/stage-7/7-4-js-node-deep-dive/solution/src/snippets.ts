import type { Deps } from './types.ts';

const MAX_ENTRIES = 200;

// #region snippets
/** 读原文里的一小段（按字节算起止位置），读过的留在内存里，最多留 MAX_ENTRIES 条 */
export function createSnippets(deps: Deps) {
  // 存 Promise：第一个请求还在读时，后来的等同一次读取
  const cache = new Map<string, Promise<Buffer>>();

  async function load(doc: string, start: number, end: number): Promise<Buffer> {
    const whole = await deps.readDocument(doc);
    const view = whole.subarray(start, end);
    // 视图会拽着整篇原文，复制出来再留。Buffer.alloc 单独占一块内存，不和别的小 Buffer 共用
    const piece = Buffer.alloc(view.length);
    view.copy(piece);
    return piece;
  }

  return function readSnippet(doc: string, start: number, end: number): Promise<Buffer> {
    const key = `${doc}:${start}:${end}`;
    const cached = cache.get(key);
    if (cached !== undefined) {
      // 重新放到最后，Map 的第一个就是最久没用的
      cache.delete(key);
      cache.set(key, cached);
      return cached;
    }
    const loading = load(doc, start, end);
    cache.set(key, loading);
    const [oldest] = cache.keys();
    if (cache.size > MAX_ENTRIES && oldest !== undefined) cache.delete(oldest);
    // 没读成的不留下，下次重新读
    loading.catch(() => {
      if (cache.get(key) === loading) cache.delete(key);
    });
    return loading;
  };
}
// #endregion snippets
