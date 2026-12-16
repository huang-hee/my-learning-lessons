// 把一大批计算切成小段执行，每段之间让出主线程，让浏览器有机会渲染和响应输入。

// region options
export interface ChunkOptions {
  /** 每段最多连续执行多少毫秒，到了就让出主线程 */
  budgetMs: number;
  /** 取消：不再处理剩下的项，返回的 Promise 以 signal.reason 拒绝 */
  signal?: AbortSignal;
}
// endregion options

// region yield
/**
 * 让出主线程：排一个定时器（宏任务），等它执行时再继续。
 * 两次执行之间，浏览器可以处理输入、渲染一帧；Node 可以执行别的定时器和 I/O 回调。
 */
export function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
// endregion yield

// region run-in-chunks
/** 对每一项调用 work，按原顺序返回结果；连续执行满 budgetMs 就让出一次主线程。 */
export async function runInChunks<T, R>(
  items: readonly T[],
  work: (item: T, index: number) => R,
  { budgetMs, signal }: ChunkOptions,
): Promise<R[]> {
  signal?.throwIfAborted(); // 已经取消了就一项都不做
  const results: R[] = [];
  let sliceStart = performance.now();

  for (const [index, item] of items.entries()) {
    results.push(work(item, index)); // 先处理一项再看时间：单项超出预算也能往下走
    const isLast = index === items.length - 1;
    if (!isLast && performance.now() - sliceStart >= budgetMs) {
      await yieldToMain();
      signal?.throwIfAborted(); // 让出期间可能被取消了：以 signal.reason 拒绝
      sliceStart = performance.now();
    }
  }
  return results;
}
// endregion run-in-chunks
