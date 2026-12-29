import type { Deps } from './types.ts';

/** 读原文里的一小段（按字节算起止位置），读过的留在内存里 */
export function createSnippets(deps: Deps) {
  const cache = new Map<string, Buffer>();

  return async function readSnippet(doc: string, start: number, end: number): Promise<Buffer> {
    const key = `${doc}:${start}:${end}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const whole = await deps.readDocument(doc);
    const snippet = whole.subarray(start, end);
    cache.set(key, snippet);
    return snippet;
  };
}
