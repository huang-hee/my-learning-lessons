import type { Deps } from './types.ts';

/** 读完的留文字，正在读的另外记。满了就丢掉最早放进来的 */
export function createSnippets(deps: Deps) {
  const texts = new Map<string, string>();
  const loading = new Map<string, Promise<string>>();

  return async function readSnippet(doc: string, start: number, end: number): Promise<string> {
    const key = JSON.stringify([doc, start, end]);
    const text = texts.get(key);
    if (text !== undefined) return text;
    const running = loading.get(key);
    if (running !== undefined) return running;
    const work = deps.readDocument(doc).then((whole) => whole.toString('utf8', start, end));
    loading.set(key, work);
    try {
      const loaded = await work;
      texts.set(key, loaded);
      if (texts.size > 200) texts.delete(texts.keys().next().value!);
      return loaded;
    } finally {
      loading.delete(key);
    }
  };
}
